import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomSnapshot } from "./protocol";
import { loadYouTubeApi, type YouTubePlayer } from "./youtube-api";
import { enableOutputEstimate, outputDelayMs } from "./roomAudio";
import { YouTubeTiming, OutputEstimate } from "./youtube-timing";
import { YouTubeResync } from "./youtube-resync";
import { ScheduledSeek } from "./youtube-rendezvous";
import { YouTubeAutoSync } from "./youtube-auto-sync";

export interface YouTubeTelemetry {
  rate?: number;
  resyncCount?: number;
  position: number | null;
  state: string;
}

interface PanelProps {
  armed: boolean;
  onArm: () => void;
  group: import('./useRoom').YoutubeGroup | null;
  startShift: ReturnType<typeof import('./useRoom').useRoom>['startShift'];
  reportYoutube: ReturnType<typeof import('./useRoom').useRoom>['reportYoutube'];
  room: RoomSnapshot;
  serverNow: () => number | null;
  role: "host" | "guest";
  connected: boolean;
  onTelemetry: (value: YouTubeTelemetry) => void;
}

const labels: Record<number, string> = {
  [-1]: "UNSTARTED", 0: "ENDED", 1: "PLAYING", 2: "PAUSED", 3: "BUFFERING", 5: "CUED",
};
const errorHints: Record<number, string> = {
  2: "ვიდეოს ბმული არასწორია. მასპინძელმა სხვა ბმული უნდა აირჩიოს.",
  5: "ამ ბრაუზერში ვიდეო ვერ ჩაირთო. სცადე პლეერის ხელახლა გახსნა.",
  100: "ვიდეო წაშლილია ან დახურულია. მასპინძელმა სხვა ბმული უნდა აირჩიოს.",
  101: "YouTube ამ ვიდეოს აქ ვერ უკრავს. მასპინძელმა ძიებაში სხვა ვერსია აირჩიოს.",
  150: "YouTube ამ ვიდეოს აქ ვერ უკრავს. მასპინძელმა ძიებაში სხვა ვერსია აირჩიოს.",
  153: "YouTube ამ საიტს ვერ ცნობს. გადაამოწმე, რომ გვერდი საჯარო HTTPS ბმულითაა გახსნილი და Referer იგზავნება.",
};

function sufficientlyVisible(element: HTMLElement | null) {
  if (!element || document.hidden) return false;
  const r = element.getBoundingClientRect();
  const w = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
  const h = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
  return w * h > r.width * r.height / 2;
}

const trimKey = "beatroom.yt.trim.v1";
function readTrim() {
  try {
    const value = Number(localStorage.getItem(trimKey));
    if (Number.isInteger(value) && Math.abs(value) <= 1000) return value;
  } catch { /* Storage may be disabled. */ }
  return 0;
}

function ActivePlayer(props: PanelProps & {
  videoId: string;
  optedIn: boolean;
  optIn: () => void;
}) {
  const latest = useRef(props);
  latest.current = props;
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const ready = useRef(false);
  const lastState = useRef("LOADING");
  const sequence = props.room.videoSequence ?? props.videoId;
  const cued = useRef(sequence);
  const applied = useRef(-1);
  const prepared = useRef(-1);
  const prime = useRef<{version:number; restore:boolean; phase:"loading"|"pausing"|"rewinding"|"ready"; since:number} | null>(null);
  const endPrime = useCallback((pause=false) => {
    const run = prime.current;
    prime.current = null;
    if (!run || !player.current) return;
    if (pause && run.phase !== "ready") player.current.pauseVideo();
    if (run.restore) player.current.unMute();
  }, []);
  const joinedCue = useRef<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const playRequestedAt = useRef<number | null>(null);
  const held = useRef(false);
  const awaitingNativePlay = useRef(false);
  const pending = useRef<number | undefined>(undefined);
  const [useOutput, setUseOutput] = useState(true);
  const currentDelay = useRef<number | null>(null);
  const estimate = useRef(new OutputEstimate());
  const outputEnabled = useRef(true);
  const [outputMs, setOutputMs] = useState<number | null>(null);
  const [trimMs, setTrimMs] = useState(readTrim);
  const trim = useRef(trimMs);
  const quietUntil = useRef(0);
  const manual = useRef<YouTubeResync | null>(null);
  const [timing] = useState(() => new YouTubeTiming());
  const scheduled = useRef<ScheduledSeek | null>(null);
  const scheduledTimer = useRef<number | undefined>(undefined);
  const scheduledCount = useRef(0);
  const cancelScheduled = useCallback(() => {
    window.clearTimeout(scheduledTimer.current);
    scheduled.current = null;
  }, []);
  const corrections = useRef(0);
  const stableSince = useRef<number | null>(null);
  const launch = useRef({version:-1, lead:0, shift:0, last:0, firstSecond:null as number|null, consecutive:0, alignedMs:null as number | null});
  const lastPrepare = useRef(-Infinity);
  const seekSettles = useRef(0);
  const lastSent = useRef(-Infinity);
  const automatic = useRef(new YouTubeAutoSync());
  const [autoSync, setAutoSync] = useState(true);
  const autoSyncEnabled = useRef(autoSync);
  autoSyncEnabled.current = autoSync;
  const resyncCount = useRef(0);
  const [needsSound, setNeedsSound] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("YouTube პლეერი იტვირთება.");
  const [fault, setFault] = useState("");
  const [generation, setGeneration] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const cancel = useCallback(() => window.clearTimeout(pending.current), []);
  const finishManual = useCallback((message?: string) => {
    if (!manual.current) return;
    manual.current = null;
    automatic.current.interrupted(performance.now());
    quietUntil.current = performance.now() + 4000;
    automatic.current.restart();
    setChecking(false);
    if (message) setNotice(message);
  }, []);

  const scheduleSeek = useCallback((p: YouTubePlayer, now:number, destination:number, fine = false) => {
    const {room, reportYoutube, videoId} = latest.current;
    const local = performance.now();
    const bufferedUntil = p.getDuration() * p.getVideoLoadedFraction();
    const wait = bufferedUntil > destination + 1 ? (fine ? 145 : 190) : 300;
    const job = new ScheduledSeek(room.version, now, local, destination, wait);
    scheduled.current = job;
    scheduledCount.current++;
    timing.cancel();
    reportYoutube(room.version, videoId, now, p.getCurrentTime(), corrections.current, trim.current, true, currentDelay.current);
    const advance = () => {
      const current = latest.current;
      if (scheduled.current !== job) return;
      if (!current.room.playing || current.room.version !== job.version || document.hidden ||
          player.current !== p || !ready.current) {
        cancelScheduled();
        return;
      }
      const time = performance.now();
      const step = job.step(current.serverNow(), time, p.getPlayerState(), p.getCurrentTime());
      if (step.kind === "wait" || step.kind === "seek") {
        if (step.kind === "seek") p.seekTo(step.position, true);
        scheduledTimer.current = window.setTimeout(advance, step.kind === "wait" ? step.ms : 12);
        return;
      }
      cancelScheduled();
      playRequestedAt.current = time;
      seekSettles.current = time + 550;
      if (step.kind === "play") timing.begin("scheduled",job.version,time,step.position);
      else p.seekTo(destination + (time-local)/1000, true);
      p.playVideo();
    };
    setNotice("ეს პლეერი მცირე პაუზის შემდეგ ჯგუფს შეუერთდება.");
    p.pauseVideo();
    advance();
  }, [cancelScheduled,timing]);

  const tickManual = useCallback(() => {
    const run = manual.current;
    const p = player.current;
    if (!run || !p || scheduled.current) return;
    const { room, connected, serverNow } = latest.current;
    const now = serverNow();
    if (!connected || !room.playing || room.version !== run.roomVersion || now === null ||
        document.hidden || held.current || awaitingNativePlay.current) {
      finishManual("ადგილობრივი კორექცია შეწყდა. დასაბრუნებლად გამოაჩინე ვიდეო და ხელახლა სცადე.");
      return;
    }
    const state = p.getPlayerState();
    if (state !== 1 && state !== 3) {
      finishManual("სინქრონიზაციისთვის ჩართე ძირითადი სიმღერა ჩვეულებრივ სიჩქარეზე (1×) და ხელახლა სცადე.");
      return;
    }
    const target = room.anchorMediaSec + (now - room.anchorServerMs) / 1000;
    const g = latest.current.group;
    const local = performance.now();
    const peer = g?.version === room.version && g.peerAt != null && now - g.peerAt <= 1600
      ? g.peerReference : null;
    if (peer == null && run.expired(local)) {
      finishManual("სხვა პლეერის ახალი მონაცემები ვერ მივიღეთ. დარწმუნდი, რომ მეორე მოწყობილობაზეც უკრავს.");
      return;
    }
    const result = run.sample(local, target + (peer ?? 0) + trim.current / 1000, p.getCurrentTime(),
      peer != null && state === 1 && p.getPlaybackRate() === 1, p.getDuration());
    if (result.kind === "finish") finishManual(result.message);
    if (result.kind === "seek") {
      scheduleSeek(p,now,result.position);
    }
  }, [finishManual, scheduleSeek]);

  const report = useCallback((state: string) => {
    lastState.current = state;
    const seconds = ready.current ? player.current?.getCurrentTime() : null;
    latest.current.onTelemetry({
      rate: ready.current ? player.current?.getPlaybackRate?.() : undefined,
      resyncCount: resyncCount.current,
      state,
      position: typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null,
    });
  }, []);

  // Apply a room revision only once. The clock is sampled again at the deadline
  // because both the offset estimate and browser timer delivery can change.
  const reconcile = useCallback(function apply(localAction: "join" | null = null) {
    cancel();
    const { room, connected, optedIn, role, videoId, serverNow } = latest.current;
    const p = player.current;
    if (!connected || !ready.current || !p) return;
    if (localAction) {
      setBlocked(false);
      awaitingNativePlay.current = false;
      held.current = false;
      applied.current = -1;
    }
    if (applied.current === room.version && !localAction) return;

    if (!room.playing) {
      if (localAction && room.anchorMediaSec === 0) {
        // Invoke the actual iframe from the tap. Re-cueing here discards
        // the activated video; pause before audio starts and retain it.
        joinedCue.current = room.version;
        applied.current = room.version;
        p.playVideo();
        p.pauseVideo();
        setNotice("ველოდებით საერთო სტარტს.");
        return;
      }
      const state = p.getPlayerState();
      if (state === 1 || state === 3) p.pauseVideo();
      // Cueing also prepares a paused room for a newcomer, without starting sound.
      p.cueVideoById({ videoId, startSeconds: room.anchorMediaSec });
      applied.current = room.version;
      if (optedIn || role === "host" || localAction) setNotice("მზადაა. დაკვრა მასპინძლის საერთო ღილაკით დაიწყება.");
      else setNotice("ამ ტელეფონით მონაწილეობის მისაღებად ჩართე ხმა ქვემოთ.");
      return;
    }
    if ((!optedIn && role !== "host" && !localAction) || held.current) return;
    if (!sufficientlyVisible(stage.current) && (!localAction || document.hidden)) {
      endPrime(true);
      setNotice("დასაწყებად ეკრანზე გამოაჩინე YouTube პლეერი.");
      return;
    }
    const now = serverNow();
    if (now === null) {
      endPrime(true);
      setNotice("ტელეფონი ოთახის საათს ამოწმებს.");
      pending.current = window.setTimeout(() => apply(), 150);
      return;
    }
    const remaining = room.anchorServerMs - now;
    if (localAction && remaining <= 0) {
      automatic.current.restart();
      playRequestedAt.current = performance.now();
      applied.current = room.version;
      const offset = Math.max(0, room.anchorMediaSec + (trim.current - remaining)/1000);
      p.playVideo();
      p.seekTo(offset + timing.lead("seek") / 1000, true);
      setNotice("უერთდები მიმდინარე სიმღერას…");
      return;
    }
    // Only prepare visible, explicitly joined players at a fresh track start.
    // Queue changes may still be CUED asynchronously when the revision arrives.
    const activated = joinedCue.current === room.version - 1 && room.anchorMediaSec === 0 &&
      [-1, 2].includes(p.getPlayerState()) && (p.getCurrentTime() || 0) < 0.05;
    if (!activated && !prime.current && remaining > 1700 && room.anchorMediaSec === 0 &&
        sufficientlyVisible(stage.current) && p.getPlayerState() === 5 && autoSyncEnabled.current) {
      prime.current = {version:room.version, restore:!p.isMuted(), phase:"loading", since:now};
      prepared.current = room.version;
      setNotice("ვიდეო უხმოდ ემზადება. სიმღერა დასაწყისიდან ჩაირთვება.");
      p.mute();
      p.playVideo();
    }
    const run = prime.current;
    if (run && run.phase !== "ready") {
      if (run.phase === "rewinding" && now - run.since >= 250 &&
          p.getPlayerState() === 2 && p.getCurrentTime() < 0.05) {
        run.phase = "ready";
        if (run.restore) { p.unMute(); run.restore = false; }
        setNotice("პლეერი მზადაა საერთო სტარტისთვის.");
      } else if (remaining > 200) {
        pending.current = window.setTimeout(() => apply(), 65);
        return;
      } else {
        endPrime();
      }
    }
    const kind = activated ? "tap" : prime.current?.phase === "ready" ? "warm" :
      room.anchorMediaSec > 0 ? "resume" : "start";
    const pre = latest.current.startShift.current;
    const shift = pre?.version === room.version && pre.outputMs === currentDelay.current &&
      outputEnabled.current && autoSyncEnabled.current ? pre.shiftMs : 0;
    const lead = timing.lead(kind) + trim.current + shift;
    if (remaining > lead) {
      if (prepared.current !== room.version) {
        // A resumed room has a non-zero anchor. A cue never starts playback.
        if (room.anchorMediaSec > 0) p.cueVideoById({ videoId, startSeconds: room.anchorMediaSec });
        prepared.current = room.version;
        setNotice("საერთო სტარტი დანიშნულია.");
      }
      pending.current = window.setTimeout(() => apply(), Math.ceil(Math.min(remaining - lead, 100)));
      return;
    }

    endPrime();
    playRequestedAt.current = performance.now();
    applied.current = room.version;
    const target = room.anchorMediaSec + Math.max(0, trim.current - remaining) / 1000;
    const state = p.getPlayerState();
    setNotice("დაკვრა მოთხოვნილია. თუ ხმა არ ისმის, ვიდეოში დააჭირე ▶.");
    if (remaining > 0 || (prepared.current === room.version && lead - remaining < 200)) {
      launch.current = {version:room.version, lead, shift, last:0, firstSecond:null, consecutive:0, alignedMs:null};
      timing.begin(kind, room.version, performance.now(), room.anchorMediaSec);
      p.playVideo();
    } else if (state === 1 || state === 2 || state === 3) {
      const destination = target + timing.lead("seek") / 1000;
      timing.begin("seek", room.version, performance.now(), destination);
      p.seekTo(destination, true);
      if (state === 2) p.playVideo();
    } else {
      p.loadVideoById({ videoId, startSeconds: target + timing.lead("start") / 1000 });
    }
  }, [cancel, endPrime]);

  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    // Bring the next visible player into view for opted-in participants.
    if (!document.hidden && (latest.current.role === "host" || latest.current.optedIn))
      node.scrollIntoView({block:"center", behavior:"instant"});
    let disposed = false;
    let instance: YouTubePlayer | null = null;
    const { videoId } = latest.current;
    cued.current = latest.current.room.videoSequence ?? videoId;
    automatic.current.reset();
    ready.current = false;
    held.current = false;
    awaitingNativePlay.current = false;
    applied.current = -1;
    prepared.current = -1;
    setIsReady(false);
    setFault("");
    setNotice("YouTube პლეერი იტვირთება.");
    report("LOADING");

    const iframe = document.createElement("iframe");
    const url = new URL("https://www.youtube.com/embed/" + videoId);
    url.search = new URLSearchParams({
      enablejsapi: "1", playsinline: "1", controls: "1", origin: location.origin,
    }).toString();
    iframe.src = url.href;
    iframe.className = "player-frame";
    iframe.title = "ოთახის YouTube ვიდეო";
    iframe.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    node.replaceChildren(iframe);

    let lastPlaying = "";
    function fail(message: string) {
      timing.cancel();
      if (disposed) return;
      finishManual();
      ready.current = false;
      cancel();
      setIsReady(false);
      setFault(message);
      report("ERROR");
    }
    // A failed play/pause sequence can leave an UNSTARTED iframe with no
    // visible native Play control. Cue it once, without retrying autoplay.
    function showNativePlay() {
      const p = player.current;
      const { room, videoId, serverNow } = latest.current;
      if (!p || p.getPlayerState() !== -1) return;
      const elapsed = room.playing ? Math.max(0, (serverNow() ?? room.anchorServerMs) - room.anchorServerMs) : 0;
      p.cueVideoById({videoId, startSeconds:room.anchorMediaSec + elapsed / 1000});
    }
    const watchdog = window.setTimeout(() => {
      if (!ready.current) fail("პლეერი ჯერ არ პასუხობს. შეამოწმე ინტერნეტკავშირი და კვლავ სცადე.");
    }, 20000);
    loadYouTubeApi().then(api => {
      if (disposed) return;
      instance = new api.Player(iframe, { events: {
        onReady({ target }) {
          if (disposed) return;
          player.current = target;
          ready.current = true;
          window.clearTimeout(watchdog);
          setFault("");
          setIsReady(true);
          report(labels[target.getPlayerState()] ?? "UNSTARTED");
          setNotice("ამ ტელეფონით მონაწილეობის მისაღებად ჩართე ხმა ქვემოთ.");
          reconcile();
        },
        onStateChange({ data }) {
          if (disposed || !ready.current) return;
          if (scheduled.current && (data === 2 || data === 3 || data === -1)) return;
          if (data === 0) cancelScheduled();
          const run = prime.current;
          if (run && run.version === latest.current.room.version && run.phase !== "ready") {
            if (data === 1 && run.phase === "loading") {
              run.phase = "pausing";
              player.current?.pauseVideo();
            } else if (data === 2 && run.phase === "pausing") {
              run.phase = "rewinding";
              run.since = latest.current.serverNow() ?? run.since;
              player.current?.seekTo(0,true);
            }
            return;
          }
          const current = latest.current;
          // A tap on the native iframe is also a Join. Remember the gesture
          // even if the room is still waiting for the host.
          if (!current.room.playing && data === 1 && current.role === "guest") {
            joinedCue.current = current.room.version;
            current.optIn();
            applied.current = current.room.version;
            held.current = awaitingNativePlay.current = false;
            setBlocked(false);
            player.current?.pauseVideo();
            setNotice("მზადაა. ველოდებით საერთო სტარტს.");
            return;
          }
          if (!current.room.playing && data === 2 && joinedCue.current === current.room.version &&
              (player.current?.getCurrentTime() ?? 0) > current.room.anchorMediaSec + 0.05) {
            player.current?.seekTo(current.room.anchorMediaSec, true);
          }
          const previous = lastState.current;
          const state = labels[data] ?? "UNKNOWN";
          if (state !== "PLAYING") { stableSince.current = null; }
          report(state);
          if (state === "BUFFERING") setNotice("ეს ტელეფონი ვიდეოს ტვირთავს.");
          if (state === "ENDED") { finishManual(); setNotice("ვიდეო დასრულდა."); }
          if (state === "PAUSED" || state === "CUED" || state === "UNSTARTED") {
            finishManual("პლეერი შეჩერდა. როცა სიმღერა გაისმება, ხელახლა სცადე.");
          }
          if (state === "PLAYING") {
            playRequestedAt.current = null;
            setBlocked(false);
            const afterBlock = awaitingNativePlay.current;
            awaitingNativePlay.current = false;
            if (held.current || applied.current !== current.room.version || (current.role === "guest" && !current.optedIn)) {
              // Native Play is a user gesture. Respect it; manual resync is
              // available once the main content is audible, including after ads.
              latest.current.optIn();
              applied.current = latest.current.room.version;
              held.current = false;
            }
            if (afterBlock && current.room.playing) {
              const time = current.serverNow();
              const p = player.current;
              if (time !== null && p && time >= current.room.anchorServerMs) {
                const destination = current.room.anchorMediaSec +
                  (time - current.room.anchorServerMs + trim.current + timing.lead("seek")) / 1000;
                if (destination >= 0 && Math.abs(destination - p.getCurrentTime()) > 0.5) {
                  seekSettles.current = performance.now() + 850;
                  p.seekTo(destination, true);
                }
              }
              automatic.current.restart();
            }
            if (!manual.current) setNotice(afterBlock
              ? "დაკვრა დაიწყო. პოზიცია ჯგუფთან ავტომატურად მოწმდება."
              : "დაკვრა დაიწყო. ჯგუფთან აცდენა პლეერების პოზიციებით იზომება.");
          }
          if (state === "PAUSED" && previous === "PLAYING" && latest.current.room.playing &&
              applied.current === latest.current.room.version) {
            held.current = true;
            setNotice("ამ ტელეფონზე დაკვრა შეჩერდა. დაბრუნებისთვის გამოიყენე ხელახლა სინქრონიზაცია.");
          }
        },
        onAutoplayBlocked() {
          cancelScheduled();
          if (disposed) return;
          endPrime(true);
          playRequestedAt.current = null;
          held.current = true;
          awaitingNativePlay.current = true;
          setBlocked(true);
          finishManual();
          cancel();
          showNativePlay();
          report("AUTOPLAY_BLOCKED");
          setNotice("ვიდეოს ჩართვის შემდეგ პოზიცია ავტომატურად შემოწმდება.");
        },
        onError({ data }) {
          cancelScheduled();
          window.clearTimeout(watchdog);
          if (disposed) return;
          endPrime();
          const context = lastPlaying;
          fail((errorHints[data] ?? "YouTube ვიდეოს ვერ უკრავს. გადაამოწმე პლეერში ნაჩვენები შეტყობინება.") + " (" + data + ")" + context);
        },
      } });
    }).catch(() => fail("YouTube პლეერის ჩატვირთვა ვერ მოხერხდა. შეამოწმე კავშირი და კვლავ სცადე."));

    // Short high-frequency window for launch. Keep UI and manual sampling
    // on their normal cadence and fall back to steady-state after six seconds.
    let poll: number;
    let lastUI = -Infinity;
    let lastManual = -Infinity;
    function check() {
      const { room, connected, serverNow } = latest.current;
      const p = player.current;
      const now = serverNow();
      const local = performance.now();
      const startup = connected && room.playing && now !== null &&
        (now - room.anchorServerMs < 6000 || local < seekSettles.current + 1400) && !document.hidden;
      const fast = startup && now >= room.anchorServerMs - 500 && now - room.anchorServerMs < 1500;
      const recent = latest.current.group;
      const catchUp = startup && recent?.version === room.version && recent.follow &&
        recent.deltaMs != null && Math.abs(recent.deltaMs) >= 75 && now - recent.at < 600;
      poll = window.setTimeout(check, fast || catchUp ? 50 : startup ? 100 : 150);
      if (scheduled.current) return;
      if (manual.current && local - lastManual >= 140) {
        lastManual = local;
        tickManual();
      }
      if (local - lastUI >= 340) {
        lastUI = local;
        if (ready.current) report(lastState.current);
        setNeedsSound(!!p && ready.current && !prime.current && room.playing && p.getPlayerState() === 1 && p.isMuted());
        // Some browsers leave play pending without onAutoplayBlocked.
        if (p && ready.current && room.playing && applied.current === room.version && !document.hidden &&
            playRequestedAt.current != null && local - playRequestedAt.current > 1800 &&
            [-1,2,5].includes(p.getPlayerState())) {
          playRequestedAt.current = null;
          awaitingNativePlay.current = true;
          setBlocked(true);
          showNativePlay();
          setNotice("ვიდეო ჯერ არ დაწყებულა. თავად პლეერში დააჭირე ▶.");
        }
      }
      if (p && ready.current && p.getPlayerState() === 1 && p.getPlaybackRate() === 1 &&
          !document.hidden && room.playing) timing.observe(room.version, local, p.getCurrentTime());
      if (p && ready.current && p.getPlayerState() === 1) {
        lastPlaying = " · ბოლო დაკვრა " + p.getCurrentTime().toFixed(1) + " s · ჩატვირთული " +
          Math.round(p.getVideoLoadedFraction() * 100) + "%";
      }
      const delay = estimate.current.read(!document.hidden && outputEnabled.current ? outputDelayMs() : null);
      currentDelay.current = delay;
      setOutputMs(delay);
      if (startup && now < room.anchorServerMs && ready.current && !held.current &&
          (latest.current.optedIn || latest.current.role === "host") && local - lastPrepare.current >= 190) {
        lastPrepare.current = local;
        latest.current.reportYoutube(room.version, latest.current.videoId, now, null, 0, 0, false, delay);
      }
      if (!p || !ready.current || !connected || !room.playing ||
          applied.current !== room.version || held.current || awaitingNativePlay.current ||
          document.hidden || now === null || now < room.anchorServerMs ||
          p.getPlayerState() !== 1 || p.getPlaybackRate() !== 1) {
        automatic.current.reset();
        return;
      }
      const target = room.anchorMediaSec + (now - room.anchorServerMs) / 1000;
      const position = p.getCurrentTime();
      if (local - lastSent.current >= (fast ? 95 : startup ? 190 : 285)) {
        lastSent.current = local;
        latest.current.reportYoutube(room.version, latest.current.videoId, now, position, corrections.current, trim.current, !!manual.current || local < seekSettles.current, delay);
      }
      const g = latest.current.group;
      const start = launch.current;
      if (start.version === room.version && g?.version === room.version && g.deltaMs != null &&
          g.at >= room.anchorServerMs && g.at <= room.anchorServerMs + 1000) start.firstSecond = g.deltaMs;
      if (start.version === room.version && start.alignedMs == null && g?.version === room.version &&
          g.at > start.last && g.at >= room.anchorServerMs) {
        if (g.at - start.last > 1200) start.consecutive = 0;
        start.last = g.at;
        start.consecutive = g.deltaMs != null && Math.abs(g.deltaMs) <= 15 ? start.consecutive + 1 : 0;
        if (start.consecutive >= 3) start.alignedMs = g.at - room.anchorServerMs;
      }
      if (local < seekSettles.current) return;
      if (manual.current || local < quietUntil.current || !autoSyncEnabled.current || !g?.follow ||
          g.version !== room.version || g.peerAt == null || now - g.peerAt > 1600) {
        stableSince.current = null;
        automatic.current.reset();
        return;
      }
      // Keep sending timing while the host scrolls through search results.
      // Only issue player commands in view, after playback has settled.
      stableSince.current ??= local;
      if (!sufficientlyVisible(stage.current) || local - stableSince.current < (fast || catchUp ? 35 : startup ? 90 : 200)) {
        automatic.current.reset();
        return;
      }
      const desired = target + g.reference + trim.current / 1000;
      const duration = p.getDuration();
      const seek = automatic.current.sample(local, desired, position, duration, room.version,
        g.peerAt, timing.precisionSeek() ? 0.018 : 0.025, startup, timing.lead("seek") / 1000, timing.lead("scheduled") / 1000,
        cued.current, duration * p.getVideoLoadedFraction() > desired + 2, g.count === 2 ? g.deltaMs ?? undefined : undefined);
      if (seek !== null) {
        stableSince.current = null;
        seekSettles.current = local + 850;
        corrections.current++;
        if (automatic.current.usePause) {
          scheduleSeek(p,now,seek,automatic.current.usedFinePause);
          return;
        }
        const destination = seek;
        timing.begin("seek", room.version, local, destination);
        p.seekTo(destination, true);
        setNotice('ჯგუფთან გასასწორებლად პლეერს გადახვევა მოვთხოვეთ. YouTube-ის სინქრონიზაცია მიახლოებითია.');
      }
    }
    check();
    const visible = new IntersectionObserver(() => reconcile(), { threshold: [0, 0.5, 0.51, 1] });
    visible.observe(node);
    function onVisibility() {
      estimate.current.read(null);
      if (!document.hidden) { reconcile(); return; }
      cancelScheduled();
      timing.cancel();
      endPrime(true);
      cancel();
      finishManual();
      if (ready.current && latest.current.room.playing && player.current) {
        held.current = true;
        player.current.pauseVideo();
        setNotice("გვერდზე დაბრუნების შემდეგ ოთახს ხელახლა შეუერთდი სინქრონიზაციის ღილაკით.");
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      timing.cancel();
      cancelScheduled();
      disposed = true;
      prime.current = null;
      finishManual();
      ready.current = false;
      cancel();
      window.clearTimeout(watchdog);
      window.clearTimeout(poll);
      visible.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      instance?.destroy();
      player.current = null;
      node.replaceChildren();
    };
  }, [generation, cancel, finishManual, reconcile, report, tickManual]);

  useEffect(() => {
    if (scheduled.current?.version !== props.room.version) cancelScheduled();
    seekSettles.current = quietUntil.current = 0;
    lastPrepare.current = lastSent.current = -Infinity;
    stableSince.current = null;
    automatic.current.restart();
    if (prime.current?.version !== props.room.version || !props.connected) endPrime(true);
    if (!props.room.playing) {
      playRequestedAt.current = null;
      held.current = false;
      awaitingNativePlay.current = false;
      setBlocked(false);
    }
    // Keep the participant's activated iframe for consecutive YouTube items.
    // A sequence change also handles two copies of the same video in the queue.
    if (cued.current !== sequence) {
      cued.current = sequence;
      joinedCue.current = null;
      setBlocked(false);
      held.current = false;
      awaitingNativePlay.current = false;
      applied.current = prepared.current = -1;
      timing.cancel();
      corrections.current = scheduledCount.current = 0;
      if (!document.hidden && (props.role === "host" || props.optedIn))
        stage.current?.scrollIntoView({block:"center",behavior:"instant"});
      if (!ready.current || !player.current) {
        setGeneration(n => n + 1);
        return;
      }
      report("LOADING");
      if (props.room.playing) {
        player.current.cueVideoById({videoId:props.videoId, startSeconds:props.room.anchorMediaSec});
      }
    }
    if (!props.connected || manual.current?.roomVersion !== props.room.version) finishManual();
    reconcile();
    return cancel;
  }, [sequence, props.room.version, props.connected, props.optedIn, props.role, reconcile, cancel, finishManual]);

  function enable() {
    enableOutputEstimate();
    stage.current?.scrollIntoView({ block: "center", behavior: "instant" });
    props.optIn();
    player.current?.unMute();
    reconcile("join");
  }

  function resync() {
    if (outputEnabled.current) enableOutputEstimate();
    const { room, serverNow } = latest.current;
    const p = player.current;
    const now = serverNow();
    if (!p || manual.current || scheduled.current || now === null || now < room.anchorServerMs) {
      setNotice("დაელოდე ოთახის საათს და საერთო სტარტს.");
      return;
    }
    if (!sufficientlyVisible(stage.current)) stage.current?.scrollIntoView({block:"center",behavior:"instant"});
    if (awaitingNativePlay.current) {
      setNotice("თავად ვიდეოში დააჭირე ▶. როცა რეკლამა დასრულდება და სიმღერას გაიგონებ, ხელახლა დააჭირე სინქრონიზაციას.");
      return;
    }
    const state = p.getPlayerState();
    if (state !== 1) {
      setNotice("როცა ძირითადი სიმღერა გაისმება, ხელახლა დააჭირე სინქრონიზაციას. საჭიროებისას ვიდეოში დააჭირე ▶.");
      if (state === 2 || state === 5 || state === -1) {
        held.current = false;
        awaitingNativePlay.current = true;
        p.playVideo();
      }
      return;
    }
    held.current = false;
    applied.current = room.version;
    timing.cancel();
    lastSent.current = -Infinity;
    manual.current = new YouTubeResync(room.version, performance.now(), timing.lead("scheduled") / 1000);
    resyncCount.current++;
    setChecking(true);
    setNotice("ამ ტელეფონის პლეერის პოზიცია მოწმდება…");
    tickManual();
  }

  function adjust(step: number) {
    trim.current = step === 0 ? 0 : Math.max(-1000, Math.min(1000, trim.current + step));
    setTrimMs(trim.current);
    try { localStorage.setItem(trimKey, String(trim.current)); } catch { /* Keep in memory. */ }
    resync();
  }

  const g = props.group;
  const now = props.serverNow();
  const fresh = props.connected && props.room.playing && g && g.version === props.room.version &&
    now !== null && now - g.at <= 2000;
  return <>
    {blocked && <p className="status-note" role="alert">ვიდეო არ ჩაირთო. დააჭირე ▶ პირდაპირ YouTube-ის პლეერში.</p>}
    <div className="player-stage" ref={stage} />
    <div className="player-controls">
      <label><input type="checkbox" checked={autoSync} onChange={e => { setAutoSync(e.target.checked); automatic.current.restart(); }} /> პოზიციის ავტომატური გასწორება · 1×</label>
      {!blocked && needsSound && <button className="btn btn-primary" onClick={()=>player.current?.unMute()}>ვიდეო უხმოა · ჩართე ხმა</button>}
      {props.role !== "host" && !props.optedIn &&
        <button className="btn btn-primary" disabled={!isReady || !props.connected} onClick={enable}>ხმის ჩართვა ამ ტელეფონზე</button>}
      <button className="btn btn-secondary" disabled={checking || !isReady || !props.connected || !props.room.playing ||
        (!props.optedIn && props.role !== "host")} onClick={resync}>{checking ? "პოზიცია მოწმდება…" : "ხელახლა სინქრონიზაცია"}</button>
      {fault && <button className="btn btn-secondary" onClick={() => setGeneration(n => n + 1)}>პლეერის თავიდან ჩატვირთვა</button>}
    </div>
    <p className={fault ? "error" : "status-note"} role="status">{fault || notice}</p>
    {fresh && autoSync && automatic.current.holding && g.follow && !checking &&
      <p className="status-note">ორი მცდელობის შემდეგ განმეორებითი გადახვევა შეჩერდა. თუ ექო გესმის, დააჭირე „ხელახლა სინქრონიზაციას“.</p>}
    {fresh && g.peerAt != null && now - g.peerAt <= 1600 && g.deltaMs != null && lastState.current === "PLAYING" &&
      <p className="status-note peer-error">სხვა პლეერებთან შეფასებული აცდენა {g.deltaMs > 0 ? "+" : ""}{g.deltaMs} ms · ხმის მორგების გათვალისწინებით</p>}
    <details className="sync-details output-proxy">
      <summary>გამოსვლის კომპენსაცია · {!useOutput ? "გამორთულია" : outputMs == null ? "მონაცემები არ არის" : outputMs + " ms"}</summary>
      <label><input type="checkbox" checked={useOutput} disabled={checking} onChange={e => {
        const enabled = e.target.checked;
        outputEnabled.current = enabled;
        setUseOutput(enabled);
        estimate.current.read(null);
        setOutputMs(null);
        if (enabled) enableOutputEstimate();
        automatic.current.restart();
        quietUntil.current = performance.now() + 2200;
      }} /> გამოსვლის დაყოვნების კომპენსაცია · საცდელი</label>
      {useOutput && <p>{outputMs == null ? "სტაბილური შეფასება ჯერ არ გვაქვს. მოქმედებს პლეერის სინქრონიზაცია."
        : "Web Audio-ს შეფასება ამ მოწყობილობაზე " + outputMs + " ms" +
          (fresh && g.outputShiftMs != null && g.peerAt != null && now - g.peerAt <= 1600
            ? " · სხვებთან სხვაობა " + (g.outputShiftMs > 0 ? "+" : "") + g.outputShiftMs + " ms"
            : " · სხვა შეფასებას ველოდებით.")}</p>}
      <p>Web Audio-ს და YouTube-ის დაყოვნება შეიძლება განსხვავდებოდეს. თუ ექო გაძლიერდა, გამორთე და შეადარე.</p>
    </details>
    <details className="sync-details">
      <summary>ხმის მორგება ამ მოწყობილობაზე · {trimMs > 0 ? "+" : ""}{trimMs} ms</summary>
      <p>თუ ხმა აქ აგვიანებს, დააჭირე +. თუ ასწრებს, დააჭირე −. პარამეტრი ამ ბრაუზერში ინახება.</p>
      <div className="trim-buttons">
        {[-100,-25,0,25,100].map(step => <button key={step} className="btn btn-secondary"
          disabled={checking || !isReady || !fresh || g.peerAt == null || now - g.peerAt > 1600 ||
            lastState.current !== "PLAYING" || (step === 0 && !trimMs)}
          onClick={() => adjust(step)}>{step > 0 ? "+" : ""}{step}</button>)}
      </div>
      <p>ერთეულია ms. ნული აუქმებს მორგებას. მონაცემები პლეერის პოზიციას ასახავს, დინამიკის ხმა არ იზომება.</p>
    </details>
    <details className="sync-details"><summary>სინქრონიზაციის დეტალები</summary>
    {fresh && g.rawDeltaMs != null && g.peerAt != null && now - g.peerAt <= 1600 &&
      <p>პლეერების პოზიციების სხვაობა მორგებამდე {g.rawDeltaMs} ms</p>}
    {launch.current.version === props.room.version && <p>პირველი წამის ბოლო შეფასება {launch.current.firstSecond == null ? "—" : launch.current.firstSecond + " ms"} · მიზანი ±10 ms</p>}
    {launch.current.version === props.room.version && <p>სტარტის წინსწრება {Math.round(launch.current.lead)} ms · გამოსვლის შესწორება {launch.current.shift} ms · ზედიზედ 3 შეფასება ±15 ms-ში {launch.current.alignedMs == null ? "ჯერ არ დაფიქსირებულა" : (launch.current.alignedMs/1000).toFixed(2) + " წამში"}</p>}
    <p>15–20 ms · {automatic.current.attemptedFor(sequence) ? "ზუსტი კორექცია უკვე ვცადეთ" : "მაქსიმუმ ერთი მოკლე პაუზა ამ ტრეკზე"}</p>
    <p>პაუზით გასწორება {scheduledCount.current} · გაშვების წინსწრება {timing.lead("scheduled")} ms</p>
    <p className="status-note">შემდეგი სტარტის საბაზისო წინსწრება {timing.lead("start")} ms · გადახვევის კომპენსაცია {timing.lead("seek")} ms · სინქრონიზაცია 1× სიჩქარეზე</p>
    {fresh && autoSync && <p className="status-note" role="status">{g.count < 2
      ? "ველოდებით მეორე პლეერის მონაცემებს."
      : !g.follow ? "ეს პლეერი ჯგუფის დროის საყრდენია."
      : "ავტომატური სინქრონიზაცია ჩართულია."}</p>}
    {fresh && <p className="status-note">აქტიური პლეერები {g.count} · ჯგუფის მედიანა ოთახის საათთან {Math.round(g.median * 1000)} ms · ავტომატური გადახვევები {corrections.current}</p>}
    <p className="status-note">YouTube-ის სინქრონიზაცია მიახლოებითია.</p>
    </details>
  </>;
}

export function YouTubePanel(props: PanelProps) {
  const {armed, onArm} = props;
  const { room } = props;
  const emit = useRef(props.onTelemetry);
  emit.current = props.onTelemetry;
  useEffect(() => {
    if (!room.videoId) emit.current({ position: null, state: "EMPTY" });
  }, [room.id, room.videoId]);

  return <section className="panel player-panel" aria-label="YouTube პლეერი">
    <div className="panel-heading video-title"><span>YouTube</span><h2 className="panel-title">{room.videoTitle?.replace(/^YouTube · /,"") || "ოთახის პლეერი"}</h2></div>
    {room.videoId
      ? <ActivePlayer key={room.id} {...props} videoId={room.videoId}
          optedIn={armed} optIn={onArm} />
      : <><div className="player-stage player-empty"><p>{props.role === "host"
          ? "ვიდეოს დასამატებლად ჩასვი YouTube ბმული."
          : "მასპინძელი ჯერ ვიდეოს არჩევს."}</p></div>
          {props.role === "guest" && <div className="player-controls">
            <button className="btn btn-primary" disabled={armed || !props.connected}
              onClick={onArm}>{armed
                ? "დაკვრისთვის მზადაა" : "ხმის ჩართვა ამ ტელეფონზე"}</button></div>}</>}
  </section>;
}

export default YouTubePanel;
