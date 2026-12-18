import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import QRCode from "qrcode";
import "@fontsource-variable/noto-sans-georgian";
import "@fontsource/barlow-condensed/latin-700.css";
import "./style.css";
import Library, { Credit, Queue, PlaylistSelect, usePlaylists, type Playlists } from './Library'
import { roomAudio, closeRoomAudio, enableOutputEstimate } from './roomAudio'
import { openRecord } from './openverse'
import { musicUrl } from './endpoints'
import type { Song, QueueItem } from './protocol'
import YouTubePanel from "./YouTubePanel";
import FilePlayer from "./FilePlayer";
import HostSyncPanel from "./HostSyncPanel";
import StreamPlayer from "./StreamPlayer";
import Diagnostics, { type Telemetry } from "./Diagnostics";
import FileUpload from "./FileUpload";
import { roomApiUrl, youtubeSearchUrl, catalogUrl } from "./endpoints";
import { parseYoutubeId } from "./links";
import { useRoom, type RoomSnapshot } from "./useRoom";

const credentials = new Map<string, string>();
function hostKey(id: string) {
  try {
    return credentials.get(id) ?? sessionStorage.getItem("beatroom-host-" + id);
  } catch {
    return credentials.get(id) ?? null;
  }
}
function rememberHost(id: string, token: string) {
  credentials.set(id, token);
  try {
    sessionStorage.setItem("beatroom-host-" + id, token);
  } catch {
    /* The current tab still owns the room. */
  }
}

function Brand() {
  return (
    <a href="/" className="brand" aria-label="Beatroom — მთავარი">
      <img src="/beatroom.svg" width="34" height="34" alt="" />
      <span>BEATROOM</span>
    </a>
  );
}
function Header({ room }: { room?: string }) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand />
        <span className="header-context">
          {room ? (
            <>
              ოთახი <b>{room.slice(0, 6).toUpperCase()}</b>
            </>
          ) : (
            "მოსასმენი ოთახები"
          )}
        </span>
      </div>
    </header>
  );
}
function Cover() {
  return (
    <div className="cover" aria-hidden="true">
      <div className="cover-grid" />
      <div className="sleeve">
        <div className="disc">
          <div className="disc-grooves" />
          <div className="disc-label">
            <i />
          </div>
        </div>
        <div className="jacket">
          <div className="jacket-graphic">
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}
function Home({ enter }: { enter: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function createRoom() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(roomApiUrl(), { method: "POST" });
      if (!response.ok) throw new Error();
      const { roomId, hostToken } = await response.json();
      if (typeof hostToken !== "string" || !/^[a-f0-9]{12}$/.test(roomId))
        throw new Error();
      rememberHost(roomId, hostToken);
      enter(roomId);
    } catch {
      setError("ოთახი ვერ შეიქმნა. შეამოწმე კავშირი და ხელახლა სცადე.");
      setBusy(false);
    }
  }
  return (
    <>
      <Header />
      <main className="home">
        <section className="lobby-card">
          <div className="lobby-copy">
            <h1>
              საერთო
              <br />
              <span>მოსმენა</span>
            </h1>
            <p>
              დაუკარი ერთი ტრეკი რამდენიმე ტელეფონზე. ატვირთე აუდიოფაილი ან
              აირჩიე YouTube ვიდეო და მეგობრებს ოთახის ბმული გაუზიარე.
            </p>
            <button
              className="btn btn-primary create-button"
              onClick={createRoom}
              disabled={busy}
            >
              <span aria-hidden="true">＋</span>
              {busy ? "იქმნება…" : "ოთახის შექმნა"}
            </button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
          <Cover />
        </section>
        <div className="home-note">
          <span className="note-icon" aria-hidden="true">
            ♪
          </span>
          <p>
            სტუმარი ოთახში გაზიარებული ბმულით შედის და ხმას საკუთარ ტელეფონზე
            რთავს.
          </p>
        </div>
      </main>
    </>
  );
}

function Share({ id }: { id: string }) {
  const link = new URL("/r/" + id, location.origin).href;
  const [qr, setQr] = useState("");
  const [status, setStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(link, {
      margin: 4,
      width: 256,
      errorCorrectionLevel: "M",
      color: { dark: "#161916", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setStatus("გამოიყენე ოთახის ბმული.");
      });
    return () => {
      active = false;
    };
  }, [link]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus("ბმული დაკოპირდა.");
    } catch {
      input.current?.focus();
      input.current?.select();
      setStatus("მონიშნული ბმული დააკოპირე.");
    }
  }
  return (
    <section className="panel share-panel">
      <h2 className="panel-title">მოიწვიე მეგობარი</h2>
      <div className="share-content">
        {qr && (
          <img
            className="qr"
            src={qr}
            alt="ოთახში შესასვლელი QR კოდი"
            width="140"
            height="140"
          />
        )}
        <p>დაასკანერე QR ან გახსენი ოთახის ბმული მეორე ტელეფონზე.</p>
      </div>
      <div className="copy-line">
        <input
          ref={input}
          aria-label="ოთახის ბმული"
          readOnly
          value={link}
          dir="ltr"
        />
        <button className="btn btn-secondary" onClick={copy}>
          კოპირება
        </button>
      </div>
      {status && (
        <p role="status" className="status-note">
          {status}
        </p>
      )}
    </section>
  );
}
type VideoResult = { id:string; title:string; channel:string; thumbnail:string }
function TrackForm({ choose, chooseCatalog, disabled, current, stream, session, store, openLists }: {
  session: ReturnType<typeof useRoom>;
  store: Playlists;
  openLists: () => void;
  stream: boolean;
  choose: (id: string, title?: string) => boolean;
  chooseCatalog: (id: string) => boolean;
  disabled: boolean;
  current: string | null;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [results, setResults] = useState<VideoResult[]>([]);
  const [catalog, setCatalog] = useState<{ id: string; name: string; youtubeId: string | null }[]>([]);
  const [matchedVideo, setMatchedVideo] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const query = value.trim();
    const videoId = parseYoutubeId(query);
    if (stream && videoId) {
      if (choose(videoId)) { setValue(""); setError(""); }
      return;
    }
    if (videoId) {
      controller.current?.abort();
      const request = new AbortController();
      controller.current = request;
      setSearching(true);
      setMatchedVideo(videoId);
      setResults([]);
      setCatalog([]);
      try {
        const response = await fetch(catalogUrl('', videoId), { signal: request.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!request.signal.aborted) setCatalog(data.results ?? []);
      } catch {
        if (!request.signal.aborted) setError('კატალოგის შემოწმება ვერ მოხერხდა. YouTube-ის არჩევა შეგიძლიათ.');
      } finally {
        if (controller.current === request) { controller.current = null; setSearching(false); }
      }
      return;
    }
    if (query.length > 80) { setError("ძიებისთვის მაქსიმუმ 80 სიმბოლო გამოიყენე."); return; }
    if (query.length < 2) { setError("ჩაწერეთ სიმღერის სახელი ან YouTube ბმული."); return; }
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setSearching(true);
    setResults([]);
    setCatalog([]);
    setMatchedVideo(null);
    setError("");
    const search = async () => {
      const options = { signal: request.signal };
      const response = await fetch(youtubeSearchUrl(query), options);
      if (response.status !== 429) return response;
      const { retryMs } = await response.json();
      if (!(retryMs > 0 && retryMs <= 5000)) return response;
      await new Promise(resolve => window.setTimeout(resolve, retryMs + 100));
      request.signal.throwIfAborted();
      return fetch(youtubeSearchUrl(query), options);
    };
    try {
      const [own, youtube] = await Promise.allSettled([
        fetch(catalogUrl(query), { signal: request.signal }),
        search(),
      ]);
      if (request.signal.aborted) return;
      if (own.status === 'fulfilled' && own.value.ok) {
        const data = await own.value.json();
        if (!request.signal.aborted) setCatalog(Array.isArray(data.results) ? data.results : []);
      }
      if (request.signal.aborted) return;
      if (youtube.status === 'fulfilled' && youtube.value.ok) {
        const data = await youtube.value.json();
        if (request.signal.aborted) return;
        const items = Array.isArray(data.results) ? data.results : [];
        setResults(items);
        if (!items.length) setError('YouTube-ზე ჩასაშენებელი ვიდეო ვერ მოიძებნა. სცადე სხვა სიტყვები ან ბმული.');
      } else {
        setError(youtube.status === 'fulfilled' && youtube.value.status === 429
          ? 'ძიების ლიმიტი ამოიწურა. რამდენიმე წამში ხელახლა სცადე.'
          : 'YouTube-ის ძიება დროებით მიუწვდომელია. შეგიძლია ბმულის ჩასმა.');
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : "ძიება ვერ შესრულდა.");
    } finally {
      if (controller.current === request) { controller.current = null; setSearching(false); }
    }
  }

  const videos:VideoResult[] = matchedVideo ? [{ id:matchedVideo, title:'YouTube · '+matchedVideo,
    channel:'', thumbnail:'https://i.ytimg.com/vi/'+matchedVideo+'/default.jpg' }] : results
  return <form onSubmit={submit} className="track-form">
    <label htmlFor="yt-link">{current ? "შემდეგი სიმღერა" : "მოძებნე სიმღერა"}</label>
    <div className="input-line">
      <input id="yt-link" maxLength={4096} enterKeyHint="search" type="search" autoCapitalize="none" spellCheck={false}
        placeholder="სიმღერის სახელი ან YouTube ბმული" value={value}
        onChange={e => { setValue(e.target.value); setError(""); setResults([]); setCatalog([]); setMatchedVideo(null); controller.current?.abort(); }} />
      <button type="submit" className="btn btn-secondary" disabled={disabled || searching || !value.trim()}>
        {searching ? "იძებნება…" : parseYoutubeId(value) ? "არჩევა" : "ძიება"}
      </button>
    </div>
    {!videos.length && !error && !stream && <p className="status-note">აირჩიე ვიდეო ან დაამატე რიგში. რიგი ავტომატურად გაგრძელდება.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {catalog.length > 0 && <><p className="status-note">Beatroom-ის აუდიო · ზუსტი პლეერი</p>
      <ul className="youtube-results">{catalog.map(item => <li key={item.id}>
        <button type="button" className="youtube-result" disabled={disabled} onClick={() => {
          if (chooseCatalog(item.id)) { setCatalog([]); setResults([]); setMatchedVideo(null); setValue(''); }
        }}>{item.name} · Beatroom-ის პლეერით დაკვრა</button>
      </li>)}</ul></>}
    {videos.length>0 && !stream && <div className="music-row save-target">
      <span>შენახვა</span><PlaylistSelect store={store}/>
      <button type="button" onClick={openLists}>+ ახალი ფლეილისტი</button>
    </div>}
    {!stream && store.notice && <small className="saved-note" role="status">{store.notice}</small>}
    {videos.length>0 && <ul className="youtube-results">{videos.map(item=>{
      const song:Song={id:'yt:'+item.id,title:item.title,artist:item.channel,source:'YouTube',playable:true}
      const saved=store.list?.songs.some(t=>t.id===song.id)
      const queued=session.queue.filter(t=>t.id===song.id).length
      const selected=item.id===current && !stream
      return <li key={item.id} className="video-result">
        {item.thumbnail && <img src={item.thumbnail} alt="" width="104" height="68"/>}
        <div className="credit"><strong>{item.title}</strong><small>{item.channel}</small></div>
        <div className="music-row video-actions">
          <button type="button" disabled={disabled || selected} onClick={()=>choose(item.id,item.title)}>
            {selected ? 'არჩეულია' : stream ? 'არჩევა' : current ? 'შეცვალე ტრეკი' : 'არჩევა'}
          </button>
          {!stream && <>
            <button type="button" className="add-queue" disabled={disabled} onClick={()=>session.editQueue('add',undefined,[song])}>
              {queued ? '+ რიგში ('+queued+')' : '+ რიგში'}
            </button>
            <button type="button" disabled={saved} onClick={()=>store.addSong(song)}>
              {saved ? '✓ შენახულია' : '+ ფლეილისტში'}
            </button>
          </>}
        </div>
      </li>
    })}</ul>}
  </form>;
}

const names: Record<string, string> = {
  PLAYING: "უკრავს",
  PAUSED: "პაუზა",
  CUED: "ვიდეო არჩეულია",
  BUFFERING: "იტვირთება",
  LOCKED: "ჩართე ხმა",
  RETRYING: "ხელახლა დაკავშირება",
  HIDDEN: "ფონზეა",
  INTERRUPTED: "შეჩერებულია",
  ENDED: "დასრულდა",
  UNSTARTED: "არ დაწყებულა",
  ERROR: "შეცდომა",
  WAITING: "მოლოდინი",
  AUTOPLAY_BLOCKED: "შეხებაა საჭირო",
  LOADING: "იტვირთება",
  EMPTY: "ტრეკი არ არის",
  READY: "მზადაა",
  SCHEDULED: "სტარტი დანიშნულია",
  SUSPENDED: "დაკვრა შეჩერებულია",
  DECODING: "აუდიო მზადდება",
  UNKNOWN: "უცნობია",
};
function target(room: RoomSnapshot | null, now: number | null) {
  if (!room || !(room.videoId || room.file) || now === null) return null;
  return (
    room.anchorMediaSec +
    (room.playing ? Math.max(0, (now - room.anchorServerMs) / 1000) : 0)
  );
}
function mediaTime(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  const n = Math.max(0, Math.floor(value * 10));
  return (
    Math.floor(n / 600) +
    ":" +
    String(Math.floor(n / 10) % 60).padStart(2, "0") +
    "." +
    (n % 10)
  );
}
function Room({ id }: { id: string }) {
  const token = hostKey(id);
  const session = useRoom(id, token);
  const { room, role, connected, serverNow, sendCommand, commandPending } =
    session;
  const latest = useRef({ room, serverNow });
  const playClick = useRef<{ version: number; at: number } | null>(null);
  const selection = useRef<{ version: number; at: number } | null>(null);
  latest.current = { room, serverNow };
  const [sample, setSample] = useState<{
    v: number;
    localMs: number;
    serverMs: number | null;
    data: Telemetry;
    target: number | null;
  }>({ v: -1, localMs: 0, serverMs: null, data: { position: null, state: "WAITING" }, target: null });
  const [now, setNow] = useState<number | null>(null);
  const playlists = usePlaylists()
  const [source, setSource] = useState<"lists" | "music" | "file" | "youtube" | "stream" | "https" | null>(null);
  const [uploading, setUploading] = useState(false);
  const [localReady, setLocalReady] = useState<string | null>(null);
  const onReadyChange = useCallback((fileId: string, ready: boolean) => {
    if (ready) setLocalReady(fileId);
    else setLocalReady(current => current === fileId ? null : current);
    session.reportFileReady(fileId, ready);
  }, [session.reportFileReady]);
  const endSentFor = useRef(-1);
  const onTelemetry = useCallback((data: Telemetry) => {
    const { room: r, serverNow: clock } = latest.current;
    const localMs = performance.now();
    const serverMs = clock();
    setSample({ v: r?.version ?? -1, localMs, serverMs, data, target: target(r, serverMs) });
  }, []);
  const onPlaybackSample = session.reportPlaybackSample;
  useEffect(() => {
    const tick = () => setNow(serverNow());
    tick();
    const timer = window.setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [serverNow]);
  const isHost = role === "host";
  const sourceTab = source ?? (room?.file?.music ? "music" : room?.file?.direct ? "https" : room?.file?.stream ? "stream" : room?.file ? "file" : "youtube");
  const boundary = useRef<{id:string; until:number} | null>(null)
  const headId = session.queue[0]?.id
  useEffect(()=>{
    if (!isHost || !connected || !headId?.startsWith('ov:')) return
    let active = true
    void openRecord(headId).then(record=>{
      if (record && active) session.sendNextRecord(headId,record)
    }).catch(()=>{})
    return ()=>{active=false}
  },[headId,isHost,connected,session.sendNextRecord])
  const waiting = room?.playing && now !== null && now < room.anchorServerMs;
  const active = connected && session.clockReady && !commandPending;
  const [unlocked,setUnlocked] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [musicError, setMusicError] = useState('')
  const [auto, setAuto] = useState<number | null>(null)
  useEffect(()=>()=>closeRoomAudio(),[id])
  async function playMusic(song: Song | QueueItem) {
    if (!room || resolving || !connected || commandPending) return
    if (song.id.startsWith('yt:')) {
      enableOutputEstimate()
      setMusicError('')
      sendCommand('youtubePlay', song.id.slice(3), { title:song.title,
        queueKey:'key' in song ? song.key : undefined, version:room.version })
      return
    }
    setResolving(true)
    setMusicError('')
    try {
      void roomAudio().resume().catch(()=>{})
      const record = await openRecord(song.id).catch(()=>undefined)
      let catalogId: string | undefined
      if (!record) {
        const r = await fetch(musicUrl('',song.id),{signal:AbortSignal.timeout(8000)})
        if (!r.ok) throw Error()
        const {track} = await r.json()
        if (!track?.playable) throw Error()
        catalogId = track.catalogId
      }
      if (latest.current.room?.version !== room.version) throw Error()
      if (!sendCommand(catalogId ? 'catalog' : 'https',undefined,{
        record,musicId:song.id,queueKey:'key' in song ? song.key : undefined,version:room.version
      })) throw Error()
      selection.current = {version:room.version+1,at:performance.now()}
      setAuto(room.version+1)
    } catch { setMusicError('ტრეკი ვერ ჩაიტვირთა. ხელახლა სცადე ან აირჩიე სხვა.') }
    finally { setResolving(false) }
  }
  useEffect(()=>{
    if (!isHost || !room || auto===null) return
    if (room.version > auto || session.error) { setAuto(null); return }
    if (room.version !== auto || !room.file?.music || room.playing || !active ||
        localReady !== room.file.id || !session.readyCount) return
    const together = session.readyCount >= session.participants
    const timer = window.setTimeout(()=>{
      if (sendCommand('play',undefined,{startPolicy:together ? 'together' : 'ready',version:auto})) setAuto(null)
    },together ? 0 : 3500)
    return ()=>window.clearTimeout(timer)
  },[auto,isHost,room,active,session.readyCount,session.participants,session.error,localReady,sendCommand])
  function transport(startPolicy: "ready" | "together") {
    if (!room) return;
    if (room.playing) {
      sendCommand("pause");
    } else if (sendCommand("play", undefined, { startPolicy })) {
      if (room.videoId) enableOutputEstimate();
      // On a narrow screen the transport can be a full viewport below the iframe.
      if (room.videoId) document.querySelector(".player-stage")?.scrollIntoView({ block: "center", behavior: "instant" });
      playClick.current = { version: room.version + 1, at: performance.now() };
    }
  }
  const matched = sample.v === room?.version;
  const d = matched ? sample.data : { position: null, state: "WAITING" };
  const startedVersion = useRef(-1)
  useEffect(() => {
    if (!room || !matched || !room.playing) return
    if (d.state === 'PLAYING') startedVersion.current = room.version
    if (!isHost || !active || resolving || d.state !== 'ENDED' || room.upcoming ||
        endSentFor.current === room.version) return
    // Do not consume another item if a previous iframe delivers a late ENDED.
    if (room.videoId && startedVersion.current !== room.version) return
    endSentFor.current = room.version
    if (session.queue.length) void playMusic(session.queue[0])
    else sendCommand('end', undefined, { version: room.version })
  }, [isHost, active, room, matched, d.state, sendCommand, resolving, session.queue])
  const drift =
    connected &&
    matched &&
    room?.playing &&
    !waiting &&
    d.state === "PLAYING" &&
    d.position !== null &&
    sample.target !== null
      ? Math.round((d.position - sample.target) * 1000)
      : null;
  const driftText =
    drift === null ? "—" : (drift > 0 ? "+" : "") + drift + " ms";
  return (
    <>
      <Header room={id} />
      <main className="room-main">
        <div className="room-head">
          <div>
            <p className="room-role">
              {isHost ? "მასპინძელი" : room ? "სტუმარი" : "დაკავშირება"}
            </p>
            <h1>მოსასმენი ოთახი</h1>
          </div>
          <span className={"presence " + (connected ? "online" : "")}>
            <i />
            {connected
              ? session.participants + " მონაწილე"
              : "კავშირი მყარდება"}
          </span>
        </div>
        {session.error && (
          <p className="error banner" role="alert">
            {session.error}
          </p>
        )}
        <div className={"room-grid"+(room?.videoId ? " video-layout" : "")}>
          <div className={"room-left"+(room?.videoId ? " with-video" : "")}>
            {isHost && room && token && (
              <div className="panel track-panel">
                <div className="source-choice" role="group" aria-label="ტრეკის წყარო">
                  <button disabled={uploading} aria-pressed={sourceTab==="youtube"} onClick={()=>setSource("youtube")}>YouTube</button>
                  <button disabled={uploading} aria-pressed={sourceTab==="lists"} onClick={()=>setSource("lists")}>ფლეილისტები · {playlists.lists.length}</button>
                  <button disabled={uploading} aria-pressed={sourceTab==="music"} onClick={()=>setSource("music")}>მუსიკა</button>
                  <button disabled={uploading} aria-pressed={sourceTab==="file"} onClick={()=>setSource("file")}>აუდიოფაილი</button>
                  <button disabled={uploading} aria-pressed={sourceTab==="https"} onClick={()=>setSource("https")}>HTTPS ბმული</button>
                  {session.streaming && <button type="button" disabled={uploading} aria-pressed={sourceTab === "stream"}
                    onClick={() => setSource("stream")}>yt-dlp</button>}
                </div>
                {sourceTab === "stream" && <p className="status-note">YouTube აუდიო · ჩართეთ ხმა ორივე ტელეფონზე და დაელოდეთ 5-წამიან ბუფერს.</p>}
                <div hidden={sourceTab !== "music" && sourceTab !== "lists"}>
                  <Library store={playlists} tab={sourceTab==='lists'?'lists':'search'} session={session} play={playMusic} busy={!connected || commandPending || resolving || uploading}/>
                </div>
                {sourceTab === "https" ? (
                  <form className="track-form" onSubmit={event => {
                    event.preventDefault();
                    const audioUrl = String(new FormData(event.currentTarget).get("audioUrl")).trim();
                    if (sendCommand("https", undefined, { audioUrl }))
                      selection.current = { version: room.version + 1, at: performance.now() };
                  }}>
                    <label htmlFor="audio-url">აუდიოფაილის პირდაპირი HTTPS ბმული</label>
                    <div className="input-line">
                      <input id="audio-url" name="audioUrl" type="url" required maxLength={4096}
                        autoComplete="off" spellCheck={false} placeholder="https://example.com/song.mp3" />
                      <button type="submit" className="btn btn-secondary" disabled={!connected || commandPending}>არჩევა</button>
                    </div>
                    <p className="status-note">ორივე ტელეფონზე ჩართეთ ხმა და დაელოდეთ 5-წამიან ბუფერს.</p>
                  </form>
                ) : sourceTab === "file" ? (
                  <FileUpload room={room} token={token} busy={uploading} setBusy={setUploading}
                    onStart={() => { selection.current = { version: room.version + 1, at: performance.now() }; }}
                    disabled={!connected || commandPending} />
                ) : null}
                <div hidden={sourceTab !== "youtube" && sourceTab !== "stream"}>
                <TrackForm store={playlists} session={session} openLists={()=>{
                  setSource("lists");
                  requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(".track-panel input[aria-label='ახალი ფლეილისტი']")?.focus());
                }}
                  key={sourceTab==="stream"?"stream":"youtube"} stream={sourceTab === "stream"}
                  current={room?.videoId ?? null}
                  choose={(v,title) => {
                    if (!sendCommand(sourceTab === "stream" ? "stream" : "track", v,{title})) return false;
                    selection.current = { version: room.version + 1, at: performance.now() };
                    return true;
                  }}
                  chooseCatalog={(id) => sendCommand("catalog", undefined, { catalogId: id })}
                  disabled={!connected || commandPending}
                />
                </div>
              </div>
            )}
            {musicError && <p className="error" role="alert">{musicError}</p>}
            {resolving && <p role="status">ტრეკი იტვირთება…</p>}
            {room?.file?.music && <div className="panel"><Credit song={room.file.music}/>
              {auto === room.version && <small>ბუფერის შევსების შემდეგ დაკვრა ავტომატურად დაიწყება.</small>}
            </div>}

            {isHost && room?.file?.stream && (
              <button className="btn btn-secondary" disabled={!connected || commandPending}
                onClick={() => sendCommand("end", undefined, { version: room.version })}>
                სტრიმის დასრულება ყველასთვის
              </button>
            )}
            {room?.file?.stream ? [room,room.upcoming].map((track,index)=>track?.file && (
              <StreamPlayer key={track.file.id} room={track} connected={connected} boundary={boundary}
                previousId={index===1 ? room.file?.id : undefined}
                serverNow={serverNow} onTelemetry={onTelemetry} onReadyChange={onReadyChange}
                onPlaybackSample={onPlaybackSample} />
            )) : room?.file ? (
              <FilePlayer key={room.file.id} room={room} connected={connected} clockReady={session.clockReady}
                serverNow={serverNow} onTelemetry={onTelemetry} onReadyChange={onReadyChange}
                onPlaybackSample={onPlaybackSample} />
            ) : room && !room.videoId ? (
              <div className="panel player-panel" hidden={isHost}>
                <p role="status">მასპინძელი არჩევს ტრეკს</p>
                {!isHost && (unlocked ? <small>ოთახში ხარ. YouTube-მა შეიძლება ვიდეოზე შეხება მოგთხოვოს.</small> :
                  <button className="btn btn-primary" onClick={()=>void roomAudio().resume().then(()=>setUnlocked(true),()=>setUnlocked(false))}>
                    ხმის ჩართვა ამ ტელეფონზე
                  </button>)}
              </div>
            ) : room ? (
              <>
              <YouTubePanel startShift={session.startShift} group={session.group} reportYoutube={session.reportYoutube}
                room={room}
                armed={unlocked}
                onArm={()=>setUnlocked(true)}
                role={role}
                connected={connected}
                serverNow={serverNow}
                onTelemetry={onTelemetry}
              />
              {isHost && room.videoId && <button type="button" className="btn btn-secondary find-next"
                onClick={() => {
                  setSource("youtube");
                  requestAnimationFrame(() => {
                    const input = document.querySelector<HTMLInputElement>("#yt-link");
                    input?.focus({ preventScroll: true });
                    input?.scrollIntoView({ block:"start" });
                  });
                }}>＋ სხვა სიმღერის ძიება</button>}
              </>
            ) : (
              <div className="panel">
                <p>
                  {session.error
                    ? "ოთახის გახსნა ვერ მოხერხდა."
                    : "ოთახის მონაცემები იტვირთება…"}
                </p>
                {session.error && <a href="/">მთავარზე დაბრუნება</a>}
              </div>
            )}
            {isHost && room?.file && (
              <HostSyncPanel room={room} roster={session.roster} samples={session.participantSamples}
                nowMs={now} />
            )}
            {isHost && room && (room.videoId || room.file) && (
              <section className="panel transport">
                <div>
                  <h2 className="panel-title">ოთახის მართვა</h2>
                  <p className="status-note" aria-live="polite">
                    {waiting
                      ? "საერთო სტარტი დანიშნულია"
                      : room.playing
                        ? "ოთახში მუსიკა უკრავს"
                        : room.videoId || room.file
                          ? "ტრეკი შერჩეულია"
                          : "ჯერ აირჩიე ტრეკი"}
                  </p>
                  {room.file && <p className="status-note" aria-live="polite">
                    მზადაა {session.readyCount} / {session.participants} ტელეფონი
                  </p>}
                </div>
                <div className="transport-actions">
                  <button
                    className="btn btn-primary"
                    disabled={!(room.videoId || room.file) || !active || uploading ||
                      (!!room.file && !room.playing && (localReady !== room.file.id ||
                        session.readyCount < session.participants))}
                    onClick={() => transport("together")}
                  >
                    <span aria-hidden="true">{room.playing ? "Ⅱ" : "▶"}</span>
                    {room.playing ? "ყველასთვის პაუზა" : "საერთო სტარტი (ყველა ტელეფონი)"}
                  </button>
                  {room.file && !room.playing && (
                    <button
                      className="btn btn-secondary"
                      disabled={!(room.file) || !active || uploading || session.readyCount < 1 ||
                        localReady !== room.file.id}
                      onClick={() => transport("ready")}
                    >
                      მზად ტელეფონებით დაკვრა
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
          <aside className="room-side">
            <Queue session={session} play={playMusic} busy={!connected || commandPending || resolving || uploading}/>
            {room && <Share id={id} />}
            <details className="panel diagnostics">
              <summary className="panel-title">დიაგნოსტიკა</summary>
              <dl>
                {[
                  [
                    "კავშირის RTT",
                    session.rtt === null
                      ? "—"
                      : Math.round(session.rtt) + " ms",
                  ],
                  ["სამიზნე პოზიცია", mediaTime(matched && d.position !== null ? sample.target : target(room, now))],
                  [room?.file?.stream ? "სტრიმის პოზიცია" : room?.file ? "ფაილის პოზიცია" : "YouTube-ის პოზიცია", mediaTime(d.position)],
                  ["პლეერის მდგომარეობა", names[d.state] ?? d.state],
                  ["პლეერის შეფასებული აცდენა", driftText],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="status-note">
                აცდენა ითვლება პლეერის პოზიციით. დადებითი მნიშვნელობა ნიშნავს,
                რომ პლეერი სამიზნეს უსწრებს. დინამიკიდან ხმის გამოსვლის დრო
                ცალკე სიდიდეა.
              </p>
              {(room?.file || room?.videoId) && <p className="baseline">{room.file
                ? "ავტომატური კორექცია ჩართულია"
                : "YouTube-ის პლეერთან შეგიძლია სიჩქარისა და პოზიციის ავტომატური გასწორების ჩართვა ან გამორთვა."}</p>}
              {room && <Diagnostics room={room} sample={sample} rtt={session.rtt}
                age={session.sampleAge(sample.localMs)} role={role}
                playClick={playClick.current} selection={selection.current} />}
            </details>
          </aside>
        </div>
      </main>
    </>
  );
}
function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    window.addEventListener("popstate", f);
    return () => window.removeEventListener("popstate", f);
  }, []);
  const id = path.match(/^\/r\/([a-f0-9]{12})\/?$/)?.[1];
  return id ? (
    <Room key={id} id={id} />
  ) : (
    <Home
      enter={(roomId) => {
        const url = "/r/" + roomId;
        history.pushState(null, "", url);
        setPath(url);
        window.scrollTo(0, 0);
      }}
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
