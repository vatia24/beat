import { tr, noticeText } from './locale'
import { Minimize2, Maximize2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomSnapshot } from "./protocol";
import { loadYouTubeApi, type YouTubePlayer } from "./youtube-api";
import { enableOutputEstimate, outputDelayMs, latencySource, watchOutput } from "./roomAudio";
import { YouTubeTiming, OutputEstimate, SyncWindow } from "./youtube-timing";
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
  joinHint: ReturnType<typeof import('./useRoom').useRoom>['joinHint'];
  startShift: ReturnType<typeof import('./useRoom').useRoom>['startShift'];
  suspendYoutube: ReturnType<typeof import('./useRoom').useRoom>['suspendYoutube'];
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
  2: tr("ვიდეოს ბმული არასწორია. მასპინძელმა სხვა ბმული უნდა აირჩიოს."),
  5: tr("ამ ბრაუზერში ვიდეო ვერ ჩაირთო. სცადე პლეერის ხელახლა გახსნა."),
  100: tr("ვიდეო წაშლილია ან დახურულია. მასპინძელმა სხვა ბმული უნდა აირჩიოს."),
  101: tr("YouTube ამ ვიდეოს აქ ვერ უკრავს. მასპინძელმა ძიებაში სხვა ვერსია აირჩიოს."),
  150: tr("YouTube ამ ვიდეოს აქ ვერ უკრავს. მასპინძელმა ძიებაში სხვა ვერსია აირჩიოს."),
  153: tr("YouTube ამ საიტს ვერ ცნობს. გადაამოწმე, რომ გვერდი საჯარო HTTPS ბმულითაა გახსნილი და Referer იგზავნება."),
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
  heading: React.ReactNode;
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
  const joinUntil = useRef(0);
  const routeSettles = useRef(0);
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
  const stats = useRef(new SyncWindow());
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
  const [notice, setNotice] = useState(tr("YouTube პლეერი იტვირთება."));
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
    latest.current.suspendYoutube(room.version,videoId);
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
    setNotice(tr("ეს პლეერი მცირე პაუზის შემდეგ ჯგუფს შეუერთდება."));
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
      finishManual(tr("ადგილობრივი კორექცია შეწყდა. დასაბრუნებლად გამოაჩინე ვიდეო და ხელახლა სცადე."));
      return;
    }
    const state = p.getPlayerState();
    if (state !== 1 && state !== 3) {
      finishManual(tr("სინქრონიზაციისთვის ჩართე ძირითადი სიმღერა ჩვეულებრივ სიჩქარეზე (1×) და ხელახლა სცადე."));
      return;
    }
    const target = room.anchorMediaSec + (now - room.anchorServerMs) / 1000;
    const g = latest.current.group;
    const local = performance.now();
    const peer = g?.version === room.version && g.peerAt != null && now - g.peerAt <= 1600
      ? g.peerReference : null;
    if (peer == null && run.expired(local)) {
      finishManual(tr("სხვა პლეერის ახალი მონაცემები ვერ მივიღეთ. დარწმუნდი, რომ მეორე მოწყობილობაზეც უკრავს."));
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
        setNotice(tr("ველოდებით საერთო სტარტს."));
        return;
      }
      const state = p.getPlayerState();
      if (state === 1 || state === 3) p.pauseVideo();
      // Cueing also prepares a paused room for a newcomer, without starting sound.
      p.cueVideoById({ videoId, startSeconds: room.anchorMediaSec });
      applied.current = room.version;
      if (optedIn || role === "host" || localAction) setNotice(tr("მზადაა. დაკვრა მასპინძლის საერთო ღილაკით დაიწყება."));
      else setNotice(tr("ამ ტელეფონით მონაწილეობის მისაღებად ჩართე ხმა ქვემოთ."));
      return;
    }
    if ((!optedIn && role !== "host" && !localAction) || held.current) return;
    if (!sufficientlyVisible(stage.current) && (!localAction || document.hidden)) {
      endPrime(true);
      setNotice(tr("დასაწყებად ეკრანზე გამოაჩინე YouTube პლეერი."));
      return;
    }
    const now = serverNow();
    if (now === null) {
      endPrime(true);
      setNotice(tr("ტელეფონი ოთახის საათს ამოწმებს."));
      pending.current = window.setTimeout(() => apply(), 150);
      return;
    }
    const remaining = room.anchorServerMs - now;
    if (localAction && remaining <= 0) {
      automatic.current.restart();
      playRequestedAt.current = performance.now();
      applied.current = room.version;
      joinUntil.current = performance.now() + 3000;
      const hint = latest.current.joinHint.current;
      const reference = autoSyncEnabled.current && hint?.version === room.version && now - hint.at <= 850
        ? (hint.outputMs === currentDelay.current ? hint.reference : hint.unadjusted) : 0;
      const offset = Math.max(0, room.anchorMediaSec + (trim.current - remaining)/1000 + reference);
      const path = [-1,5].includes(p.getPlayerState()) ? "join" : "seek";
      const destination = offset + timing.lead(path) / 1000;
      timing.begin(path,room.version,performance.now(),destination);
      p.playVideo();
      p.seekTo(destination, true);
      setNotice(tr("უერთდები მიმდინარე სიმღერას…"));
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
      setNotice(tr("ვიდეო უხმოდ ემზადება. სიმღერა დასაწყისიდან ჩაირთვება."));
      p.mute();
      p.playVideo();
    }
    const run = prime.current;
    if (run && run.phase !== "ready") {
      if (run.phase === "rewinding" && now - run.since >= 250 &&
          p.getPlayerState() === 2 && p.getCurrentTime() < 0.05) {
        run.phase = "ready";
        if (run.restore) { p.unMute(); run.restore = false; }
        setNotice(tr("პლეერი მზადაა საერთო სტარტისთვის."));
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
    const shift = pre?.version === room.version && now - pre.at <= 1200 && pre.outputMs === currentDelay.current &&
      outputEnabled.current && autoSyncEnabled.current ? pre.shiftMs : 0;
    const lead = timing.lead(kind) + trim.current + shift;
    if (remaining > lead || (room.anchorMediaSec === 0 && remaining > 1400)) {
      if (prepared.current !== room.version) {
        // A resumed room has a non-zero anchor. A cue never starts playback.
        if (room.anchorMediaSec > 0) p.cueVideoById({ videoId, startSeconds: room.anchorMediaSec });
        prepared.current = room.version;
        setNotice(tr("საერთო სტარტი დანიშნულია."));
      }
      pending.current = window.setTimeout(() => apply(), Math.ceil(Math.min(remaining - Math.min(lead,1400), 100)));
      return;
    }

    endPrime();
    playRequestedAt.current = performance.now();
    applied.current = room.version;
    const target = room.anchorMediaSec + Math.max(0, trim.current + shift - remaining) / 1000;
    const state = p.getPlayerState();
    setNotice(tr("დაკვრა მოთხოვნილია. თუ ხმა არ ისმის, ვიდეოში დააჭირე ▶."));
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
    setNotice(tr("YouTube პლეერი იტვირთება."));
    report("LOADING");

    const iframe = document.createElement("iframe");
    const url = new URL("https://www.youtube.com/embed/" + videoId);
    url.search = new URLSearchParams({
      enablejsapi: "1", playsinline: "1", controls: "1", origin: location.origin,
    }).toString();
    iframe.src = url.href;
    iframe.className = "player-frame";
    iframe.title = tr("ოთახის YouTube ვიდეო");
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
      if (!ready.current) fail(tr("პლეერი ჯერ არ პასუხობს. შეამოწმე ინტერნეტკავშირი და კვლავ სცადე."));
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
          setNotice(tr("ამ ტელეფონით მონაწილეობის მისაღებად ჩართე ხმა ქვემოთ."));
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
            setNotice(tr("მზადაა. ველოდებით საერთო სტარტს."));
            return;
          }
          if (!current.room.playing && data === 2 && joinedCue.current === current.room.version &&
              (player.current?.getCurrentTime() ?? 0) > current.room.anchorMediaSec + 0.05) {
            player.current?.seekTo(current.room.anchorMediaSec, true);
          }
          const previous = lastState.current;
          const state = labels[data] ?? "UNKNOWN";
          if (state !== "PLAYING") {
            stableSince.current = null;
            if (previous === "PLAYING" && current.room.playing)
              current.suspendYoutube(current.room.version,current.videoId);
          }
          report(state);
          if (state === "BUFFERING") setNotice(tr("ეს ტელეფონი ვიდეოს ტვირთავს."));
          if (state === "ENDED") { finishManual(); setNotice(tr("ვიდეო დასრულდა.")); }
          if (state === "PAUSED" || state === "CUED" || state === "UNSTARTED") {
            finishManual(tr("პლეერი შეჩერდა. როცა სიმღერა გაისმება, ხელახლა სცადე."));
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
              ? tr("დაკვრა დაიწყო. პოზიცია ჯგუფთან ავტომატურად მოწმდება.")
              : tr("დაკვრა დაიწყო. ჯგუფთან აცდენა პლეერების პოზიციებით იზომება."));
          }
          if (state === "PAUSED" && previous === "PLAYING" && latest.current.room.playing &&
              applied.current === latest.current.room.version) {
            held.current = true;
            setNotice(tr("ამ ტელეფონზე დაკვრა შეჩერდა. დაბრუნებისთვის გამოიყენე ხელახლა სინქრონიზაცია."));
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
          setNotice(tr("ვიდეოს ჩართვის შემდეგ პოზიცია ავტომატურად შემოწმდება."));
        },
        onError({ data }) {
          cancelScheduled();
          window.clearTimeout(watchdog);
          if (disposed) return;
          endPrime();
          const context = lastPlaying;
          fail((errorHints[data] ?? tr("YouTube ვიდეოს ვერ უკრავს. გადაამოწმე პლეერში ნაჩვენები შეტყობინება.")) + " (" + data + ")" + context);
        },
      } });
    }).catch(() => fail(tr("YouTube პლეერის ჩატვირთვა ვერ მოხერხდა. შეამოწმე კავშირი და კვლავ სცადე.")));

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
        (local < joinUntil.current || now - room.anchorServerMs < 6000 || local < seekSettles.current + 1400) && !document.hidden;
      const fast = startup && (local < joinUntil.current - 1500 ||
        (now >= room.anchorServerMs - 500 && now - room.anchorServerMs < 1500));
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
          setNotice(tr("ვიდეო ჯერ არ დაწყებულა. თავად პლეერში დააჭირე ▶."));
        }
      }
      if (p && ready.current && p.getPlayerState() === 1 && p.getPlaybackRate() === 1 &&
          !document.hidden && room.playing) timing.observe(room.version, local, p.getCurrentTime());
      if (p && ready.current && p.getPlayerState() === 1) {
        lastPlaying = tr(" · ბოლო დაკვრა ") + p.getCurrentTime().toFixed(1) + tr(" s · ჩატვირთული ") +
          Math.round(p.getVideoLoadedFraction() * 100) + "%";
      }
      const delay = estimate.current.read(!document.hidden && outputEnabled.current ? outputDelayMs() : null);
      if (delay !== currentDelay.current) {
        // During a route change do not issue a seek toward zero and then back.
        routeSettles.current = local + (delay == null ? 1550 : 300);
        automatic.current.restart();
        stableSince.current = null;
        currentDelay.current = delay;
        setOutputMs(delay);
      }
      const reacquiring = delay == null && local < routeSettles.current;
      if (reacquiring) return;
      if (connected && room.playing && now != null && now >= room.anchorServerMs &&
          latest.current.role === "guest" && !latest.current.optedIn && ready.current &&
          !document.hidden && local - lastPrepare.current >= 500 && autoSyncEnabled.current) {
        lastPrepare.current = local;
        latest.current.reportYoutube(room.version, latest.current.videoId, now, null, 0, 0, false, delay);
      }
      if (startup && now < room.anchorServerMs && ready.current && !held.current &&
          (latest.current.optedIn || latest.current.role === "host") && local - lastPrepare.current >= 190) {
        lastPrepare.current = local;
        const primed = prime.current?.phase === 'ready' ||
          (!prime.current && !!p && [2,5].includes(p.getPlayerState()))
        latest.current.reportYoutube(room.version, latest.current.videoId, now, null, 0, 0, false, delay, primed);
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
      const trackingError = g?.version === room.version && g.count >= 2 && g.peerAt != null &&
        now - g.peerAt <= 1600 && now - g.at <= 1600 ? g.pairGapMs ?? g.deltaMs : null;
      if (g && trackingError != null) stats.current.record(room.version, g.at-room.anchorServerMs, trackingError);
      if (start.version === room.version && g?.version === room.version && trackingError != null && start.firstSecond == null &&
          g.at >= room.anchorServerMs && g.at <= room.anchorServerMs + 1000) start.firstSecond = trackingError;
      if (start.version === room.version && start.alignedMs == null && g?.version === room.version &&
          g.at > start.last && g.at >= room.anchorServerMs) {
        if (g.at - start.last > 1200) start.consecutive = 0;
        start.last = g.at;
        start.consecutive = trackingError != null && Math.abs(trackingError) <= 15 ? start.consecutive + 1 : 0;
        if (start.consecutive >= 3) start.alignedMs = g.at - room.anchorServerMs;
      }
      if (local < seekSettles.current || local < routeSettles.current) return;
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
        latest.current.suspendYoutube(room.version,latest.current.videoId);
        timing.begin("seek", room.version, local, destination);
        p.seekTo(destination, true);
        setNotice(tr("ჯგუფთან გასასწორებლად პლეერს გადახვევა მოვთხოვეთ. YouTube-ის სინქრონიზაცია მიახლოებითია."));
      }
    }
    check();
    const visible = new IntersectionObserver(() => reconcile(), { threshold: [0, 0.5, 0.51, 1] });
    visible.observe(node);
    function onVisibility() {
      if (document.hidden) latest.current.suspendYoutube(latest.current.room.version,latest.current.videoId);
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
        setNotice(tr("გვერდზე დაბრუნების შემდეგ ოთახს ხელახლა შეუერთდი სინქრონიზაციის ღილაკით."));
      }
    }
    function routeChanged() {
      const current = latest.current;
      if (current.room.playing) current.suspendYoutube(current.room.version,current.videoId);
      estimate.current.read(null);
      currentDelay.current = null;
      setOutputMs(null);
      routeSettles.current = performance.now() + 1550;
      latest.current.startShift.current = null;
      latest.current.joinHint.current = null;
      automatic.current.restart();
    }
    const unwatch = watchOutput(routeChanged);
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
      unwatch();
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
      setNotice(tr("დაელოდე ოთახის საათს და საერთო სტარტს."));
      return;
    }
    if (!sufficientlyVisible(stage.current)) stage.current?.scrollIntoView({block:"center",behavior:"instant"});
    if (awaitingNativePlay.current) {
      setNotice(tr("თავად ვიდეოში დააჭირე ▶. როცა რეკლამა დასრულდება და სიმღერას გაიგონებ, ხელახლა დააჭირე სინქრონიზაციას."));
      return;
    }
    const state = p.getPlayerState();
    if (state !== 1) {
      setNotice(tr("როცა ძირითადი სიმღერა გაისმება, ხელახლა დააჭირე სინქრონიზაციას. საჭიროებისას ვიდეოში დააჭირე ▶."));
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
    latest.current.suspendYoutube(room.version,latest.current.videoId);
    manual.current = new YouTubeResync(room.version, performance.now(), timing.lead("scheduled") / 1000);
    resyncCount.current++;
    setChecking(true);
    setNotice(tr("ამ ტელეფონის პლეერის პოზიცია მოწმდება…"));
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
  const distribution = props.room.playing && stats.current.version === props.room.version && now != null
    ? stats.current.read(now-props.room.anchorServerMs) : null;
  const fresh = props.connected && props.room.playing && g && g.version === props.room.version &&
    now !== null && now - g.at <= 2000;
  return <>
    <div className="video-dock">
      {props.heading}
      <div className="player-stage" ref={stage} />
    </div>
    <div className="video-settings">
    {blocked && <p className="status-note" role="alert">{tr("ვიდეო არ ჩაირთო. დააჭირე ▶ პირდაპირ YouTube-ის პლეერში.")}</p>}
    <div className="player-controls">
      <label><input type="checkbox" checked={autoSync} onChange={e => { setAutoSync(e.target.checked); automatic.current.restart(); }} /> {tr("პოზიციის ავტომატური გასწორება · 1×")}</label>
      {!blocked && needsSound && <button className="btn btn-primary" onClick={()=>player.current?.unMute()}>{tr("ვიდეო უხმოა · ჩართე ხმა")}</button>}
      {props.role !== "host" && !props.optedIn &&
        <button className="btn btn-primary" disabled={!isReady || !props.connected} onClick={enable}>{tr("ხმის ჩართვა ამ ტელეფონზე")}</button>}
      <button className="btn btn-secondary" disabled={checking || !isReady || !props.connected || !props.room.playing ||
        (!props.optedIn && props.role !== "host")} onClick={resync}>{checking ? tr("პოზიცია მოწმდება…") : tr("ხელახლა სინქრონიზაცია")}</button>
      {fault && <button className="btn btn-secondary" onClick={() => setGeneration(n => n + 1)}>{tr("პლეერის თავიდან ჩატვირთვა")}</button>}
    </div>
    <p className={fault ? "error" : "status-note"} role="status">{noticeText(fault || notice)}</p>
    {fresh && autoSync && automatic.current.holding && g.follow && !checking &&
      <p className="status-note">{tr("აცდენას ვაკვირდებით. თუ შენარჩუნდა, პლეერი ავტომატურად ისევ სცდის გასწორებას.")}</p>}
    {fresh && g.peerAt != null && now - g.peerAt <= 1600 && g.deltaMs != null && g.follow && lastState.current === "PLAYING" &&
      <p className="status-note peer-error">{tr("სხვა პლეერებთან შეფასებული აცდენა")} {g.deltaMs > 0 ? "+" : ""}{g.deltaMs} {tr("ms · ხმის მორგების გათვალისწინებით")}</p>}
    {fresh && g.peerAt != null && now - g.peerAt <= 1600 && !g.follow && g.pairGapMs != null &&
      <p className="status-note">{tr("წყვილის შეფასებული სხვაობა")} {g.pairGapMs} ms</p>}
    <details className="sync-details output-proxy">
      <summary>{tr("გამოსვლის კომპენსაცია ·")} {!useOutput ? tr("გამორთულია") : outputMs == null ? tr("მონაცემები არ არის") : outputMs + " ms"}</summary>
      <label><input type="checkbox" checked={useOutput} disabled={checking} onChange={e => {
        const enabled = e.target.checked;
        outputEnabled.current = enabled;
        setUseOutput(enabled);
        estimate.current.read(null);
        currentDelay.current = null;
        latest.current.startShift.current = null;
        setOutputMs(null);
        if (enabled) enableOutputEstimate();
        automatic.current.restart();
        quietUntil.current = performance.now() + 2200;
      }} /> {tr("გამოსვლის დაყოვნების კომპენსაცია · საცდელი")}</label>
      {useOutput && <p>{outputMs == null ? tr("სტაბილური შეფასება ჯერ არ გვაქვს. მოქმედებს პლეერის სინქრონიზაცია.")
        : tr("Web Audio-ს შეფასება ამ მოწყობილობაზე ") + outputMs + " ms (" + latencySource() + ")" +
          (fresh && g.outputShiftMs != null && g.peerAt != null && now - g.peerAt <= 1600
            ? tr(" · შეფასებული კომპენსაცია ") + (g.outputShiftMs > 0 ? "+" : "") + g.outputShiftMs + " ms"
            : tr(" · სხვა შეფასებას ველოდებით."))}</p>}
      {useOutput && outputMs != null && outputMs > 100 && <p>{tr("დიდი დაყოვნებაა. ავტომატური კომპენსაციის ზღვარია ±500 ms. ეს შეფასება დინამიკიდან გამოსულ ხმას არ ზომავს.")}</p>}
      <p>{tr("Web Audio-ს და YouTube-ის დაყოვნება შეიძლება განსხვავდებოდეს. თუ ექო გაძლიერდა, გამორთე და შეადარე.")}</p>
    </details>
    <details className="sync-details">
      <summary>{tr("ხმის მორგება ამ მოწყობილობაზე ·")} {trimMs > 0 ? "+" : ""}{trimMs} ms</summary>
      <p>{tr("თუ ხმა აქ აგვიანებს, დააჭირე +. თუ ასწრებს, დააჭირე −. პარამეტრი ამ ბრაუზერში ინახება.")}</p>
      <div className="trim-buttons">
        {[-100,-25,0,25,100].map(step => <button key={step} className="btn btn-secondary"
          disabled={checking || !isReady || !fresh || g.peerAt == null || now - g.peerAt > 1600 ||
            lastState.current !== "PLAYING" || (step === 0 && !trimMs)}
          onClick={() => adjust(step)}>{step > 0 ? "+" : ""}{step}</button>)}
      </div>
      <p>{tr("ერთეულია ms. ნული აუქმებს მორგებას. მონაცემები პლეერის პოზიციას ასახავს, დინამიკის ხმა არ იზომება.")}</p>
    </details>
    <details className="sync-details"><summary>{tr("სინქრონიზაციის დეტალები")}</summary>
    {distribution && <>
      <p>{tr("პლეერის შეფასებული აცდენა · p95")} · 0–5 s {distribution.start} · 5+ s {distribution.steady}</p>
      <p>{tr("თითო მონაკვეთში ბოლო 600 გაზომვამდე. გაზომვებს შორის მაქსიმალური შუალედი")} {distribution.gap} ms</p>
    </>}
    {fresh && g.rawDeltaMs != null && g.peerAt != null && now - g.peerAt <= 1600 &&
      <p>{tr("პლეერების პოზიციების სხვაობა მორგებამდე")} {g.rawDeltaMs} ms</p>}
    {launch.current.version === props.room.version && <p>{tr("პირველი შეფასება საწყის წამში")} {launch.current.firstSecond == null ? "—" : launch.current.firstSecond + " ms"} {tr("· მიზანი ±10 ms")}</p>}
    {launch.current.version === props.room.version && <p>{tr("სტარტის წინსწრება")} {Math.round(launch.current.lead)} {tr("ms · გამოსვლის შესწორება")} {launch.current.shift} {tr("ms · ზედიზედ 3 შეფასება ±15 ms-ში")} {launch.current.alignedMs == null ? tr("ჯერ არ დაფიქსირებულა") : (launch.current.alignedMs/1000).toFixed(2) + tr(" წამში")}</p>}
    <p>{tr("სამიზნე ±5 ms · მცირე აცდენის კორექციები")} {automatic.current.refinements}</p>
    <p>{tr("პაუზით გასწორება")} {scheduledCount.current} {tr("· გაშვების წინსწრება")} {timing.lead("scheduled")} ms</p>
    <p className="status-note">{tr("შემდეგი სტარტის საბაზისო წინსწრება")} {timing.lead("start")} {tr("ms · გადახვევის კომპენსაცია")} {timing.lead("seek")} {tr("ms · სინქრონიზაცია 1× სიჩქარეზე")}</p>
    {fresh && autoSync && <p className="status-note" role="status">{g.count < 2
      ? tr("ველოდებით მეორე პლეერის მონაცემებს.")
      : !g.follow ? tr("ეს პლეერი ჯგუფის დროის საყრდენია.")
      : tr("ავტომატური სინქრონიზაცია ჩართულია.")}</p>}
    {fresh && <p className="status-note">{tr("აქტიური პლეერები")} {g.count} {tr("· ჯგუფის მედიანა ოთახის საათთან")} {Math.round(g.median * 1000)} {tr("ms · ავტომატური გადახვევები")} {corrections.current}</p>}
    <p className="status-note">{tr("YouTube-ის სინქრონიზაცია მიახლოებითია.")}</p>
    </details>
    </div>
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

  const [small, setSmall] = useState(() => {
    try { return localStorage.getItem("beatroom.compact") === "1"; }
    catch { return false; }
  });
  const compact = !!room.videoId && small;
  const heading = <div className="panel-heading video-title">
    <span>YouTube</span>
    <h2 className="panel-title">{room.videoTitle?.replace(/^YouTube · /,"") || tr("ოთახის პლეერი")}</h2>
    {room.videoId && <button type="button" className="video-size" onClick={event => {
      const dock = event.currentTarget.closest(".video-dock");
      setSmall(!small);
      try { localStorage.setItem("beatroom.compact", small ? "0" : "1"); } catch { /* Private mode */ }
      if (small) requestAnimationFrame(() => dock?.scrollIntoView({block:"start"}));
    }}>
      {compact ? <Maximize2 size={16}/> : <Minimize2 size={16}/>}
      {compact ? tr("გაშლა") : tr("შემცირება")}
    </button>}
  </div>;
  return <section className={"panel player-panel" + (compact ? " compact-video" : "")} aria-label={tr("YouTube პლეერი")}>
    {room.videoId
      ? <ActivePlayer key={room.id} {...props} videoId={room.videoId} heading={heading}
          optedIn={armed} optIn={onArm} />
      : <>{heading}<div className="player-stage player-empty"><p>{props.role === "host"
          ? tr("ვიდეოს დასამატებლად ჩასვი YouTube ბმული.")
          : tr("მასპინძელი ჯერ ვიდეოს არჩევს.")}</p></div>
          {props.role === "guest" && <div className="player-controls">
            <button className="btn btn-primary" disabled={armed || !props.connected}
              onClick={onArm}>{armed
                ? tr("დაკვრისთვის მზადაა") : tr("ხმის ჩართვა ამ ტელეფონზე")}</button></div>}</>}
  </section>;
}

export default YouTubePanel;
