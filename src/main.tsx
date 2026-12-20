import { tr, noticeText } from './locale'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import QRCode from 'qrcode'
import '@fontsource-variable/noto-sans-georgian'
import '@fontsource-variable/space-grotesk'
import {
  ArrowUpRight,
  ListMusic,
  LockKeyhole,
  LockKeyholeOpen,
  Link2,
  FileAudio,
  SquarePlay,
  Plus,
  Users,
  Copy,
  Share2,
  AudioLines,
  Radio,
  Headphones,
  QrCode,
  Music2,
  SkipBack,
  SkipForward,
} from 'lucide-react'
import { language, switchLanguage, useLanguage } from './locale'
import './style.css'
import './launch.css'
import {AccountMenu,ProfileProvider,Legal,t,useAccount} from './Account'
import {setup,reportFault} from './launch'
import Library, { Queue, PlaylistSelect, usePlaylists, type Playlists } from './Library'
import { roomAudio, closeRoomAudio, enableOutputEstimate } from './roomAudio'
import type { Song, QueueItem } from './protocol'
import YouTubePanel from './YouTubePanel'
import FilePlayer from './FilePlayer'
import HostSyncPanel from './HostSyncPanel'
import StreamPlayer from './StreamPlayer'
import Diagnostics, { type Telemetry } from './Diagnostics'
import FileUpload from './FileUpload'
import Members from './Members'
import PartyPanel from './PartyPanel'
import { roomApiUrl, youtubeSearchUrl } from './endpoints'
import { parseYoutubeId } from './links'
import { useRoom, type RoomSnapshot } from './useRoom'

const credentials = new Map<string, string>()
function hostKey(id: string) {
  try {
    return credentials.get(id) ?? sessionStorage.getItem('beatroom-host-' + id)
  } catch {
    return credentials.get(id) ?? null
  }
}
function rememberHost(id: string, token: string) {
  credentials.set(id, token)
  try {
    sessionStorage.setItem('beatroom-host-' + id, token)
  } catch {
    /* The current tab still owns the room. */
  }
}

function Header({ room,store,rename }: { room?: string;store:Playlists;rename?:(name:string)=>void }) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <a className="brand" href="/">
          <span>
            <AudioLines size={25} />
          </span>
          Beatroom
        </a>
        {room && <span className="code">#{room.slice(0, 6).toUpperCase()}</span>}
        <div className="lang">
          {(['ka', 'en'] as const).map((l) => (
            <button
              key={l}
              lang={l}
              aria-label={l === 'ka' ? 'ქართული' : 'English'}
              aria-pressed={language === l}
              onClick={() => switchLanguage(l)}
            >
              {l === 'ka' ? 'KA' : 'EN'}
            </button>
          ))}
        </div>
        <AccountMenu store={store} rename={rename}/>
      </div>
    </header>
  )
}
function Home({ enter }: { enter: (id: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const {data}=useAccount()
  const store=usePlaylists()
  const [code,invite]=useState('')
  const [closed,ask]=useState(false)
  const [link,update]=useState('')
  async function createRoom() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(roomApiUrl(), { method: 'POST',headers:code?{'X-Beatroom-Beta':code}:{} })
      if(response.status===403 && (await response.json()).error==='beta_code'){
        ask(true)
        setBusy(false)
        return setError(t('შეამოწმე ბეტის კოდი.','Check your beta code.'))
      }
      if (response.status === 429 || response.status === 503) {
        setError(tr(response.status === 429 ? 'ზედიზედ ბევრი ოთახი შეიქმნა. რამდენიმე წამში ისევ სცადე.' : 'სერვერი დატვირთულია. მოგვიანებით სცადე.'))
        setBusy(false)
        return
      }
      if (!response.ok) throw new Error()
      const { roomId, hostToken } = await response.json()
      if (typeof hostToken !== 'string' || !/^[a-f0-9]{32}$/.test(roomId)) throw new Error()
      rememberHost(roomId, hostToken)
      try{if(code)sessionStorage.setItem('beatroom.beta.'+roomId,code)}catch{/* no storage */}
      enter(roomId)
    } catch {
      setError(tr('ოთახი ვერ შეიქმნა. შეამოწმე კავშირი და ხელახლა სცადე.'))
      setBusy(false)
    }
  }
  return (
    <>
      <Header store={store}/>
      <main className="home">
        <section className="hero">
          <div className="intro">
            <div className="eyebrow">
              <Radio size={18} />
              {tr('სინქრონული მოსმენა')}
            </div>
            <h1>
              {tr('ბევრი ტელეფონი.')}
              <br />
              <em>{tr('ერთი რიტმი.')}</em>
            </h1>
            <p>{tr('გააერთიანე მეგობრების ტელეფონები და მოუსმინეთ მუსიკას ერთად. საკმარისია ბრაუზერი.')}</p>
            {(closed||data?.closed)&&<input className="beta-input" type="password" aria-label={t('ბეტის კოდი','Beta code')} placeholder={t('ბეტის კოდი','Beta code')} value={code} onChange={e=>invite(e.target.value.replace(/[^!-~]/g,""))}/>}
            <button className="btn btn-primary create-button" onClick={createRoom} disabled={busy}>
              <Plus />
              {busy ? tr('იქმნება…') : tr('ოთახის შექმნა')}
              <ArrowUpRight />
            </button>
            <details className="join-link">
              <summary>{t('უკვე გაქვს ოთახის ბმული?','Have an invite link?')}</summary>
              <form className="input-line" onSubmit={e=>{
                e.preventDefault()
                try{
                  const url=new URL(link.trim(),location.origin)
                  const match=url.pathname.match(/^\/r\/([a-f0-9]{32})\/?$/)
                  if(match&&url.origin===location.origin)return enter(match[1])
                }catch{/* invalid invite */}
                setError(t('ჩასვი ამ საიტის ოთახის სრული ბმული.','Paste a full room link from this site.'))
              }}>
                <input required aria-label={t('ოთახის ბმული','Room URL')} placeholder="https://…/r/…" value={link} onChange={e=>update(e.target.value)}/>
                <button className="btn" type="submit">{t('შესვლა','Join')}</button>
              </form>
            </details>
            {error && (
              <p className="error" role="alert">
                {noticeText(error)}
              </p>
            )}
          </div>
          <div className="sound-stage">
            <img className="art" src="/stereo.svg" alt="" width="640" height="490" />
            <div className="spectrum" aria-hidden="true">{Array.from({length:53},(_,i)=><i key={i} style={{height:(10+Math.abs(Math.cos(i*2.4)*Math.sin(i*.23))*30)+'px'}}/>)}</div>
          </div>
        </section>
        <section className="steps">
          <article>
            <Music2 />
            <div>
              <h2>{tr('აირჩიე მუსიკა')}</h2>
              <p>{tr('YouTube, აუდიოფაილი ან პირდაპირი ბმული.')}</p>
            </div>
          </article>
          <article>
            <QrCode />
            <div>
              <h2>{tr('მოიწვიე მეგობრები')}</h2>
              <p>{tr('გაუზიარე ოთახის ბმული ან QR კოდი.')}</p>
            </div>
          </article>
          <article>
            <Headphones />
            <div>
              <h2>{tr('ჩართეთ ხმა')}</h2>
              <p>{tr('თითოეულ ტელეფონზე ჩართეთ ხმა და დაიწყეთ ერთად.')}</p>
            </div>
          </article>
        </section>
        <footer><a href="/terms">{t('გამოყენების პირობები','Terms of use')}</a> · <a href="/privacy">{t('კონფიდენციალურობა','Privacy')}</a>
          <details><summary>{t('მთავარ ეკრანზე დამატება','Add to home screen')}</summary>
          <p>{t('Safari-ში აირჩიე გაზიარება → Add to Home Screen. Chrome-ში გახსენი მენიუ → Install app ან Add to Home screen. მოსასმენად საჭიროა ინტერნეტი.','In Safari use Share → Add to Home Screen. In Chrome use the menu → Install app or Add to Home screen. Playback requires internet.')}</p></details></footer>
      </main>
    </>
  )
}

function Share({ id, session }: { id: string; session: ReturnType<typeof useRoom> }) {
  const { access, connected, lockRoom } = session
  const link = new URL('/r/' + id, location.origin).href
  const [qr, setQr] = useState('')
  const [status, setStatus] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let active = true
    QRCode.toDataURL(link, {
      margin: 4,
      width: 256,
      errorCorrectionLevel: 'M',
      color: { dark: '#161916', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQr(url)
      })
      .catch(() => {
        if (active) setStatus(tr('გამოიყენე ოთახის ბმული.'))
      })
    return () => {
      active = false
    }
  }, [link])
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setStatus(tr('ბმული დაკოპირდა.'))
    } catch {
      input.current?.focus()
      input.current?.select()
      setStatus(tr('მონიშნული ბმული დააკოპირე.'))
    }
  }
  return (
    <section className="panel share-panel" id="invite" tabIndex={-1}>
      <h2 className="panel-title">{access?.locked ? tr('ოთახი ჩაკეტილია') : tr('მოიწვიე მეგობრები')}</h2>
      {access?.locked ? <p className="status-note" role="status">
        {tr('ახალი სტუმრები ვერ შემოვლენ. კავშირის გაწყვეტისას ღია გვერდიდან დაბრუნება 2 წუთის განმავლობაში შეიძლება, თუ ადგილი დარჩა.')}
      </p> : <>
      <div className="share-content">
        {qr && <img className="qr" src={qr} alt={tr('ოთახში შესასვლელი QR კოდი')} width="140" height="140" />}
        <p>{tr('დაასკანერე QR ან გახსენი ოთახის ბმული მეორე ტელეფონზე.')}</p>
      </div>
      <div className="copy-line">
        <input ref={input} aria-label={tr('ოთახის ბმული')} readOnly value={link} dir="ltr" />
        <button className="btn btn-secondary" onClick={copy}>
          <Copy size={16} />
          {tr('კოპირება')}
        </button>
      </div>
      {typeof navigator.share === 'function' && (
        <button
          className="btn btn-secondary share-native"
          onClick={() =>
            navigator.share({ title: 'Beatroom', url: link }).catch((e) => {
              if (e.name !== 'AbortError') void copy()
            })
          }
        >
          <Share2 size={16} />
          {tr('გაზიარება')}
        </button>
      )}
      {status && (
        <p role="status" className="status-note">
          {noticeText(status)}
        </p>
      )}
      </>}
      {access?.permissions.lock && <button className="btn btn-secondary share-native" disabled={!connected}
        onClick={() => lockRoom(!access.locked)}>
        {access.locked ? <LockKeyholeOpen size={17}/> : <LockKeyhole size={17}/>}
        {access.locked ? tr('ოთახის გახსნა') : tr('ახალი სტუმრების შეზღუდვა')}
      </button>}
      {access && <details className="sync-details access-details">
        <summary>{tr('უფლებები და პაკეტი')} · {access.plan}</summary>
        <p>{tr('მასპინძელი ირჩევს მუსიკას, მართავს დაკვრას, რიგს და სტუმრების დაშვებას.')}</p>
        <p>{tr('სტუმარი ამ ტელეფონზე რთავს ხმას და ირგებს სინქრონიზაციას. შესვლა უფასოა.')}</p>
        <p>{tr('ოთახის ტევადობა მასპინძლის ჩათვლით')} · {access.capacity}</p>
        <p>{tr('ტრეკები რიგში')} · {session.queue.length}/{access.queueLimit}</p>
      </details>}
    </section>
  )
}
type VideoResult = { id: string; title: string; channel: string; thumbnail: string }
function TrackForm({
  choose,
  disabled,
  current,
  session,
  store,
  openLists,
}: {
  session: ReturnType<typeof useRoom>
  store: Playlists
  openLists?: () => void

  choose?: (id: string, title?: string) => boolean

  disabled: boolean
  current: string | null
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState<VideoResult[]>([])
  const [matchedVideo, setMatchedVideo] = useState<string | null>(null)
  const suggest = session.role === 'guest'
  const [searching, setSearching] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const query = value.trim()
    const videoId = parseYoutubeId(query)
    if (videoId) {
      controller.current?.abort()
      setSearching(false)
      setMatchedVideo(videoId)
      setError('')
      return
    }
    if (/^https?:/i.test(query)) {
      setError(tr('ჩასვი YouTube ვიდეოს სწორი ბმული.'))
      return
    }
    if (query.length > 80) {
      setError(tr('ძიებისთვის მაქსიმუმ 80 სიმბოლო გამოიყენე.'))
      return
    }
    if (query.length < 2) {
      setError(tr('ჩაწერე სიმღერის სახელი ან ჩასვი YouTube-ის ბმული.'))
      return
    }
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setSearching(true)
    setResults([])

    setMatchedVideo(null)
    setError('')
    const search = async () => {
      const options = { signal: request.signal }
      const response = await fetch(youtubeSearchUrl(query), options)
      if (response.status !== 429) return response
      const { retryMs } = await response.json()
      if (!(retryMs > 0 && retryMs <= 5000)) return response
      await new Promise((resolve) => window.setTimeout(resolve, retryMs + 100))
      request.signal.throwIfAborted()
      return fetch(youtubeSearchUrl(query), options)
    }
    try {
      const youtube = await search()
      if (request.signal.aborted) return
      if (youtube.ok) {
        const data = await youtube.json()
        if (request.signal.aborted) return
        const items = Array.isArray(data.results) ? data.results : []
        const decode = (value: string) =>
          value.replace(
            /&(?:amp|quot|lt|gt|#39);/g,
            (token) =>
              (
                ({
                  '&amp;': '&',
                  '&quot;': String.fromCharCode(34),
                  '&lt;': '<',
                  '&gt;': '>',
                  '&#39;': "'",
                }) as Record<string, string>
              )[token],
          )
        setResults(
          items.map((item: VideoResult) => ({
            ...item,
            title: decode(item.title),
            channel: decode(item.channel),
          })),
        )
        if (!items.length)
          setError(tr('YouTube-ზე ჩასაშენებელი ვიდეო ვერ მოიძებნა. სცადე სხვა სიტყვები ან ბმული.'))
      } else {
        setError(
          youtube.status === 429
            ? tr('ძიების ლიმიტი ამოიწურა. რამდენიმე წამში ხელახლა სცადე.')
            : tr('YouTube-ის ძიება დროებით მიუწვდომელია. შეგიძლია ბმულის ჩასმა.'),
        )
      }
    } catch {
      if (!request.signal.aborted) setError(tr('ძიება ვერ შესრულდა.'))
    } finally {
      if (controller.current === request) {
        controller.current = null
        setSearching(false)
      }
    }
  }

  const videos: VideoResult[] = matchedVideo
    ? [
        {
          id: matchedVideo,
          title: 'YouTube · ' + matchedVideo,
          channel: '',
          thumbnail: 'https://i.ytimg.com/vi/' + matchedVideo + '/default.jpg',
        },
      ]
    : results
  return (
    <form onSubmit={submit} className="track-form">
      <label htmlFor="yt-link">{current ? tr('შემდეგი სიმღერა') : tr('მოძებნე სიმღერა')}</label>
      <div className="input-line">
        <input
          id="yt-link"
          maxLength={4096}
          enterKeyHint="search"
          type="search"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={tr('სიმღერა ან YouTube ბმული')}
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError('')
            setResults([])
            setMatchedVideo(null)
            controller.current?.abort()
          }}
        />
        <button type="submit" className="btn btn-secondary" disabled={disabled || searching || !value.trim()}>
          {searching ? tr('იძებნება…') : parseYoutubeId(value) ? tr('ჩვენება') : tr('ძიება')}
        </button>
      </div>
      {!videos.length && !error && (
        <p className="status-note">
          {suggest ? tr('შესთავაზე მასპინძელს მაქსიმუმ 3 სიმღერა. ის გადაწყვეტს, რა დაემატოს რიგს.') : tr('აირჩიე ვიდეო ან დაამატე რიგში. შემდეგი ტრეკი ავტომატურად ჩაირთვება.')}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {noticeText(error)}
        </p>
      )}
      {!suggest && videos.length > 0 && (
        <div className="music-row save-target">
          {store.list && (
            <>
              <span>{tr('შენახვა')}</span>
              <PlaylistSelect store={store} />
            </>
          )}
          <button type="button" onClick={openLists}>
            {tr('+ ახალი ფლეილისტი')}
          </button>
        </div>
      )}
      {videos.length > 0 && store.notice && (
        <small className="saved-note" role="status">
          {noticeText(store.notice)}
        </small>
      )}
      {videos.length > 0 && (
        <ul className="youtube-results">
          {videos.map((item) => {
            const song: Song = { id: 'yt:' + item.id, title: item.title, artist: item.channel }
            const saved = store.list?.songs.some((t) => t.id === song.id)
            const queued = session.queue.filter((t) => t.id === song.id).length
            const selected = item.id === current
            const pending = session.party.pending.some(t => t.id === song.id)
            return (
              <li key={item.id} className="video-result">
                {item.thumbnail && <img src={item.thumbnail} alt="" width="104" height="68" />}
                <div className="credit">
                  <strong>{item.title}</strong>
                  <small>{item.channel}</small>
                </div>
                <div className="music-row video-actions">
                  {suggest ? <button type="button" className="add-queue"
                    disabled={disabled || pending || !!queued || selected}
                    onClick={() => session.partyAction({op:'suggest',song})}>
                    {pending ? tr('ელოდება დამტკიცებას') : queued ? tr('რიგშია') : selected ? tr('არჩეულია') : tr('შეთავაზება')}
                  </button> : <>
                  <button
                    type="button"
                    disabled={disabled || selected}
                    onClick={() => choose?.(item.id, item.title)}
                  >
                    {selected ? tr('არჩეულია') : current ? tr('შეცვალე ტრეკი') : tr('არჩევა')}
                  </button>
                  <button
                    type="button"
                    className="add-queue"
                    disabled={disabled}
                    onClick={() => session.editQueue('add', undefined, [song])}
                  >
                    {queued ? tr('+ რიგში (') + queued + ')' : tr('+ რიგში')}
                  </button>
                  <button type="button" disabled={saved} onClick={() => store.addSong(song)}>
                    {saved ? tr('✓ შენახულია') : tr('+ ფლეილისტში')}
                  </button>
                  </>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </form>
  )
}

const names: Record<string, string> = {
  PLAYING: tr('უკრავს'),
  PAUSED: tr('პაუზა'),
  CUED: tr('ვიდეო არჩეულია'),
  BUFFERING: tr('იტვირთება'),
  LOCKED: tr('ჩართე ხმა'),
  RETRYING: tr('ხელახლა დაკავშირება'),
  HIDDEN: tr('ფონზეა'),
  INTERRUPTED: tr('შეჩერებულია'),
  ENDED: tr('დასრულდა'),
  UNSTARTED: tr('არ დაწყებულა'),
  ERROR: tr('შეცდომა'),
  WAITING: tr('მოლოდინი'),
  AUTOPLAY_BLOCKED: tr('შეხებაა საჭირო'),
  LOADING: tr('იტვირთება'),
  EMPTY: tr('ტრეკი არ არის'),
  READY: tr('მზადაა'),
  SCHEDULED: tr('სტარტი დანიშნულია'),
  SUSPENDED: tr('დაკვრა შეჩერებულია'),
  DECODING: tr('აუდიო მზადდება'),
  UNKNOWN: tr('უცნობია'),
}
function target(room: RoomSnapshot | null, now: number | null) {
  if (!room || !(room.videoId || room.file) || now === null) return null
  return room.anchorMediaSec + (room.playing ? Math.max(0, (now - room.anchorServerMs) / 1000) : 0)
}
function mediaTime(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  const n = Math.max(0, Math.floor(value * 10))
  return Math.floor(n / 600) + ':' + String(Math.floor(n / 10) % 60).padStart(2, '0') + '.' + (n % 10)
}
function Room({ id }: { id: string }) {
  const token = hostKey(id)
  const session = useRoom(id, token)
  const { room, role, connected, serverNow, sendCommand, commandPending } = session
  const latest = useRef({ room, serverNow })
  const playClick = useRef<{ version: number; at: number } | null>(null)
  const selection = useRef<{ version: number; at: number } | null>(null)
  latest.current = { room, serverNow }
  const [sample, setSample] = useState<{
    v: number
    localMs: number
    serverMs: number | null
    data: Telemetry
    target: number | null
  }>({ v: -1, localMs: 0, serverMs: null, data: { position: null, state: 'WAITING' }, target: null })
  const [now, setNow] = useState<number | null>(null)
  const playlists = usePlaylists()
  const [source, setSource] = useState<'lists' | 'file' | 'youtube' | 'https' | null>(null)
  const [uploading, setUploading] = useState(false)
  const [localReady, setLocalReady] = useState<string | null>(null)
  const onReadyChange = useCallback(
    (fileId: string, ready: boolean) => {
      if (ready) setLocalReady(fileId)
      else setLocalReady((current) => (current === fileId ? null : current))
      session.reportFileReady(fileId, ready)
    },
    [session.reportFileReady],
  )
  const endSentFor = useRef(-1)
  const onTelemetry = useCallback((data: Telemetry) => {
    const { room: r, serverNow: clock } = latest.current
    const localMs = performance.now()
    const serverMs = clock()
    setSample({ v: r?.version ?? -1, localMs, serverMs, data, target: target(r, serverMs) })
  }, [])
  const onPlaybackSample = session.reportPlaybackSample
  useEffect(() => {
    const tick = () => setNow(serverNow())
    tick()
    const timer = window.setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [serverNow])
  const isHost = role === 'host'
  const cohost = !isHost && session.access?.permissions.control
  // Move to the new player after an explicit selection, never on a queue edit.
  useEffect(() => {
    if (isHost && room && selection.current?.version === room.version && (room.videoId || room.file)) {
      document.querySelector(room.videoId ? '.video-dock' : '.player-panel')?.scrollIntoView({ block: 'start' })
    }
  }, [isHost, room?.version])
  const sourceTab = source ?? (room?.file?.stream ? 'https' : room?.file ? 'file' : 'youtube')

  const waiting = room?.playing && now !== null && now < room.anchorServerMs
  const active = connected && session.clockReady && !commandPending
  const [unlocked, setUnlocked] = useState(false)
  useEffect(() => () => closeRoomAudio(), [id])
  function playMusic(song: Song | QueueItem) {
    if (!room || !connected || commandPending) return
    if (song.id.startsWith('yt:')) {
      enableOutputEstimate()

      sendCommand('youtubePlay', song.id.slice(3), {
        title: song.title,
        queueKey: 'key' in song ? song.key : undefined,
        version: room.version,
      })
      return
    }
  }
  function transport(startPolicy: 'ready' | 'together') {
    if (!room) return
    if (room.playing) {
      sendCommand('pause')
    } else if (sendCommand('play', undefined, { startPolicy })) {
      if (room.videoId) enableOutputEstimate()
      // On a narrow screen the transport can be a full viewport below the iframe.
      if (room.videoId)
        document.querySelector('.player-stage')?.scrollIntoView({ block: 'center', behavior: 'instant' })
      playClick.current = { version: room.version + 1, at: performance.now() }
    }
  }
  const matched = sample.v === room?.version
  const d = matched ? sample.data : { position: null, state: 'WAITING' }
  useEffect(()=>{if(d.state==='ERROR')reportFault('playerError')},[d.state])
  const startedVersion = useRef(-1)
  useEffect(() => {
    if (!room || !matched || !room.playing) return
    if (d.state === 'PLAYING') startedVersion.current = room.version
    if (!isHost || !active || d.state !== 'ENDED' || endSentFor.current === room.version) return
    // Do not consume another item if a previous iframe delivers a late ENDED.
    if (room.videoId && startedVersion.current !== room.version) return
    endSentFor.current = room.version
    if (!sendCommand('end', undefined, { version: room.version })) endSentFor.current = -1
  }, [isHost, active, room, matched, d.state, sendCommand])
  const drift =
    connected &&
    matched &&
    room?.playing &&
    !waiting &&
    d.state === 'PLAYING' &&
    d.position !== null &&
    sample.target !== null
      ? Math.round((d.position - sample.target) * 1000)
      : null
  const driftText = drift === null ? '—' : (drift > 0 ? '+' : '') + drift + ' ms'
  return (
    <>
      <Header room={id} store={playlists} rename={connected?session.rename:undefined}/>
      <main className="room-main">
        <div className="room-head">
          <div>
            <p className="room-role">
              {isHost ? tr('მასპინძელი') : cohost ? tr('თანაწამყვანი') : room ? tr('სტუმარი') : tr('დაკავშირება')}
            </p>
            <h1>{tr('მოსასმენი ოთახი')}</h1>
          </div>
          <div className="room-tools">
            <span className={'presence ' + (connected ? 'online' : '')}>
              <Users size={16} />
              {connected ? session.participants + tr(' მონაწილე') : tr('კავშირი მყარდება')}
            </span>
            {room && (
              <button
                className="quick-share"
                aria-label={session.access?.locked ? tr('ოთახი ჩაკეტილია') : tr('მოიწვიე მეგობრები')}
                onClick={() => document.getElementById('invite')?.focus()}
              >
                {session.access?.locked ? <LockKeyhole size={20} /> : <QrCode size={20} />}
              </button>
            )}
          </div>
        </div>
        {connected&&room&&<nav className="room-links">
          {[[t('პლეერი','Player'),'.player-panel:not([hidden])',!!(room.videoId||room.file)],
            [t('მუსიკა','Music'),'.track-panel',isHost||session.party.suggestions],
            [tr('რიგი')+' · '+session.queue.length,'.room-queue',session.queue.length>0],
            [tr('მონაწილეები'),'.members',true],
            [tr('დიაგნოსტიკა'),'.diagnostics',true]].map(([label,target,visible])=>visible&&<button key={String(target)} onClick={()=>{
              const el=document.querySelector(String(target))
              if(el instanceof HTMLDetailsElement)el.open=true
              el?.scrollIntoView({block:'start'})
            }}>{label}</button>)}
        </nav>}
        {session.recovery && connected && <p className="panel recovery" role="status">
          {session.recovery === 'audio'
            ? tr('ოთახი აღდგა. ხელახლა ატვირთე ფაილი ან ჩასვი აუდიობმული.')
            : tr('ოთახი აღდგა. დაკვრა პაუზაზეა.')}
          {session.access?.locked && ' ' + tr('სტუმრების დასაბრუნებლად გახსენი ოთახი.')}
        </p>}
        {session.error && (
          <p className="error banner" role="alert">
            {noticeText(session.error)}
          </p>
        )}
        <div className={'room-grid' + (room?.videoId ? ' video-layout' : '')}>
          <div className={'room-left' + (room?.videoId || room?.file ? ' with-video' : '')}>
            {isHost && room && token && (
              <div className="panel track-panel">
                <div className="source-choice" role="group" aria-label={tr('ტრეკის წყარო')}>
                  <button
                    disabled={uploading}
                    aria-pressed={sourceTab === 'youtube'}
                    onClick={() => setSource('youtube')}
                  >
                    <SquarePlay />
                    YouTube
                  </button>
                  <button
                    disabled={uploading}
                    aria-pressed={sourceTab === 'file'}
                    onClick={() => setSource('file')}
                  >
                    <FileAudio />
                    {tr('ფაილი')}
                  </button>
                  <button
                    disabled={uploading}
                    aria-pressed={sourceTab === 'https'}
                    onClick={() => setSource('https')}
                  >
                    <Link2 />
                    {tr('ბმული')}
                  </button>
                  <button
                    disabled={uploading}
                    aria-pressed={sourceTab === 'lists'}
                    onClick={() => setSource('lists')}
                  >
                    <ListMusic />
                    {tr('სიები')}
                  </button>
                </div>
                {sourceTab === 'lists' && (
                  <Library
                    store={playlists}
                    session={session}
                    play={playMusic}
                    busy={!connected || commandPending || uploading}
                  />
                )}
                {sourceTab === 'https' ? (
                  <form
                    className="track-form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      const audioUrl = String(new FormData(event.currentTarget).get('audioUrl')).trim()
                      if (sendCommand('https', undefined, { audioUrl }))
                        selection.current = { version: room.version + 1, at: performance.now() }
                    }}
                  >
                    <label htmlFor="audio-url">{tr('აუდიოფაილის პირდაპირი HTTPS ბმული')}</label>
                    <div className="input-line">
                      <input
                        id="audio-url"
                        name="audioUrl"
                        type="url"
                        required
                        maxLength={4096}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="https://example.com/song.mp3"
                      />
                      <button
                        type="submit"
                        className="btn btn-secondary"
                        disabled={!connected || commandPending}
                      >
                        {tr('არჩევა')}
                      </button>
                    </div>
                    <p className="status-note">
                      {tr('MP3, WAV, FLAC, OGG, M4A და სხვა. ბმული პირდაპირ საჯარო აუდიოფაილს უნდა ხსნიდეს.')}
                    </p>
                  </form>
                ) : sourceTab === 'file' ? (
                  <FileUpload
                    room={room}
                    token={token}
                    busy={uploading}
                    setBusy={setUploading}
                    onStart={() => {
                      selection.current = { version: room.version + 1, at: performance.now() }
                    }}
                    disabled={!connected || commandPending}
                  />
                ) : null}
                <div hidden={sourceTab !== 'youtube'}>
                  <TrackForm
                    store={playlists}
                    session={session}
                    openLists={() => {
                      setSource('lists')
                      requestAnimationFrame(() =>
                        document.querySelector<HTMLInputElement>('#playlist-name')?.focus(),
                      )
                    }}
                    current={room?.videoId ?? null}
                    choose={(v, title) => {
                      if (!sendCommand(room.playing ? 'youtubePlay' : 'track', v, { title })) return false
                      selection.current = { version: room.version + 1, at: performance.now() }
                      return true
                    }}
                    disabled={!connected || commandPending}
                  />
                </div>
              </div>
            )}
            {!isHost && room && session.party.suggestions && <section className="panel track-panel">
              <TrackForm store={playlists} session={session} current={room.videoId} disabled={!connected}/>
            </section>}
            {isHost && room?.file?.stream && (
              <button
                className="btn btn-secondary"
                disabled={!connected || commandPending}
                onClick={() => sendCommand('end', undefined, { version: room.version })}
              >
                {tr('სტრიმის დასრულება ყველასთვის')}
              </button>
            )}
            {room?.file?.stream ? (
              <StreamPlayer
                key={room.file.id}
                room={room}
                connected={connected}
                serverNow={serverNow}
                onTelemetry={onTelemetry}
                onReadyChange={onReadyChange}
                onPlaybackSample={onPlaybackSample}
              />
            ) : room?.file ? (
              <FilePlayer
                key={room.file.id}
                room={room}
                connected={connected}
                clockReady={session.clockReady}
                serverNow={serverNow}
                onTelemetry={onTelemetry}
                onReadyChange={onReadyChange}
                onPlaybackSample={onPlaybackSample}
              />
            ) : room && !room.videoId ? (
              <div className="panel player-panel" hidden={isHost}>
                <p role="status">{tr('მასპინძელი არჩევს ტრეკს')}</p>
                {!isHost &&
                  (unlocked ? (
                    <small>{tr('ოთახში ხარ. YouTube-მა შეიძლება ვიდეოზე შეხება მოგთხოვოს.')}</small>
                  ) : (
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        void roomAudio()
                          .resume()
                          .then(
                            () => setUnlocked(true),
                            () => setUnlocked(false),
                          )
                      }
                    >
                      {tr('ხმის ჩართვა ამ ტელეფონზე')}
                    </button>
                  ))}
              </div>
            ) : room ? (
              <>
                <YouTubePanel
                  startShift={session.startShift}
                  joinHint={session.joinHint}
                  group={session.group}
                  reportYoutube={session.reportYoutube}
                  suspendYoutube={session.suspendYoutube}
                  room={room}
                  armed={unlocked}
                  onArm={() => setUnlocked(true)}
                  role={role}
                  connected={connected}
                  serverNow={serverNow}
                  onTelemetry={onTelemetry}
                />
                {isHost && room.videoId && (
                  <button
                    type="button"
                    className="btn btn-secondary find-next"
                    onClick={() => {
                      setSource('youtube')
                      requestAnimationFrame(() => {
                        const input = document.querySelector<HTMLInputElement>('#yt-link')
                        input?.focus({ preventScroll: true })
                        input?.scrollIntoView({ block: 'start' })
                      })
                    }}
                  >
                    {tr('＋ სხვა სიმღერის ძიება')}
                  </button>
                )}
              </>
            ) : (
              <div className="panel">
                <p>
                  {session.error ? tr('ოთახის გახსნა ვერ მოხერხდა.') : tr('ოთახის მონაცემები იტვირთება…')}
                </p>
                {session.error && <div className="music-row">
                  <button className="btn btn-secondary" onClick={() => location.reload()}>{tr('ხელახლა ცდა')}</button>
                  <a href="/">{tr('მთავარზე დაბრუნება')}</a>
                </div>}
              </div>
            )}
            {isHost && room?.file && (
              <HostSyncPanel
                room={room}
                roster={session.roster}
                samples={session.participantSamples}
                nowMs={now}
              />
            )}
            {(isHost || cohost) && room && (room.videoId || room.file) && (
              <section className="panel transport">
                <div>
                  <h2 className="panel-title">{tr('ოთახის მართვა')}</h2>
                  <p className="status-note" aria-live="polite">
                    {waiting
                      ? tr('საერთო სტარტი დანიშნულია')
                      : room.playing
                        ? tr('ოთახში მუსიკა უკრავს')
                        : room.videoId || room.file
                          ? tr('ტრეკი შერჩეულია')
                          : tr('ჯერ აირჩიე ტრეკი')}
                  </p>
                  {room.file && (
                    <p className="status-note" aria-live="polite">
                      {tr('მზადაა')} {session.readyCount} / {session.participants} {tr('ტელეფონი')}
                    </p>
                  )}
                </div>
                {room.videoId && isHost && (
                  <div className="repeat-options" role="group" aria-label={tr('გამეორება')}>
                    <span>{tr('გამეორება')}</span>
                    {(['off','one','all'] as const).map(mode => (
                      <button key={mode} disabled={!active} aria-pressed={session.party.repeat === mode}
                        onClick={() => session.partyAction({op:'repeat', mode})}>
                        {mode === 'off' ? tr('გამორთულია') : mode === 'one' ? tr('ტრეკი') : tr('რიგი')}
                      </button>
                    ))}
                  </div>
                )}
                <div className="transport-actions">
                  {room.videoId && <button className="btn btn-secondary skip" aria-label={tr('წინა სიმღერა')}
                    title={room.history?.at(-1)?.title || tr('წინა სიმღერა')}
                    disabled={!active || uploading || !room.history?.length || (session.queue.length >= (session.access?.queueLimit ?? 60) && !session.queue.some(t => t.key === room.history?.at(-1)?.key))}
                    onClick={() => sendCommand('previous')}><SkipBack size={20}/></button>}
                  <button
                    className="btn btn-primary"
                    disabled={
                      !(room.videoId || room.file) ||
                      !active ||
                      uploading ||
                      (!!room.file &&
                        !room.playing &&
                        (localReady !== room.file.id || session.readyCount < session.participants))
                    }
                    onClick={() => transport('together')}
                  >
                    <span aria-hidden="true">{room.playing ? 'Ⅱ' : '▶'}</span>
                    {room.playing ? tr('ყველასთვის პაუზა') : tr('საერთო სტარტი')}
                  </button>
                  {room.videoId && <button className="btn btn-secondary skip" aria-label={tr('შემდეგზე გადასვლა')}
                    title={session.queue[0]?.title || tr('შემდეგზე გადასვლა')}
                    disabled={!active || uploading || !session.queue.length}
                    onClick={() => sendCommand('next')}><SkipForward size={20}/></button>}
                  {room.file && !room.playing && (
                    <button
                      className="btn btn-secondary"
                      disabled={
                        !room.file ||
                        !active ||
                        uploading ||
                        session.readyCount < 1 ||
                        localReady !== room.file.id
                      }
                      onClick={() => transport('ready')}
                    >
                      {tr('მზად ტელეფონებით დაკვრა')}
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
          <aside className="room-side">
            {connected && <PartyPanel session={session}/>}
            <Queue session={session} play={playMusic} busy={!connected || commandPending || uploading} />
            {connected && <Members session={session} />}
            {room && <Share id={id} session={session} />}
            <details className="panel diagnostics">
              <summary className="panel-title">{tr('დიაგნოსტიკა')}</summary>
              <dl>
                {[
                  [tr('კავშირის RTT'), session.rtt === null ? '—' : Math.round(session.rtt) + ' ms'],
                  [
                    tr('სამიზნე პოზიცია'),
                    mediaTime(matched && d.position !== null ? sample.target : target(room, now)),
                  ],
                  [
                    room?.file?.stream
                      ? tr('სტრიმის პოზიცია')
                      : room?.file
                        ? tr('ფაილის პოზიცია')
                        : tr('YouTube-ის პოზიცია'),
                    mediaTime(d.position),
                  ],
                  [tr('პლეერის მდგომარეობა'), tr(names[d.state] ?? d.state)],
                  [tr('პლეერის შეფასებული აცდენა'), driftText],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="status-note">
                {tr(
                  'აცდენა ითვლება პლეერის პოზიციით. დადებითი მნიშვნელობა ნიშნავს, რომ პლეერი სამიზნეს უსწრებს. დინამიკიდან ხმის გამოსვლის დრო ცალკე სიდიდეა.',
                )}
              </p>
              {(room?.file || room?.videoId) && (
                <p className="baseline">
                  {room.file
                    ? tr('ავტომატური კორექცია ჩართულია')
                    : tr('ავტომატური გასწორება შეგიძლია YouTube-ის პლეერის ქვეშ ჩართო ან გამორთო.')}
                </p>
              )}
              {room && (
                <Diagnostics
                  room={room}
                  sample={sample}
                  rtt={session.rtt}
                  age={session.sampleAge(sample.localMs)}
                  role={role}
                  playClick={playClick.current}
                  selection={selection.current}
                />
              )}
            </details>
          </aside>
        </div>
      </main>
    </>
  )
}
function PolicyPage() {
  const store=usePlaylists()
  return <><Header store={store}/><main className="policy-page"><Legal/><a href="/">{tr('მთავარზე დაბრუნება')}</a></main></>
}
function App() {
  useLanguage()
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const f = () => setPath(location.pathname)
    window.addEventListener('popstate', f)
    return () => window.removeEventListener('popstate', f)
  }, [])
  if(path==='/privacy'||path==='/terms')return <PolicyPage/>
  const id = path.match(/^\/r\/([a-f0-9]{12}(?:[a-f0-9]{20})?)\/?$/)?.[1]
  return id ? (
    <Room key={id} id={id} />
  ) : (
    <Home
      enter={(roomId) => {
        const url = '/r/' + roomId
        history.pushState(null, '', url)
        setPath(url)
        window.scrollTo(0, 0)
      }}
    />
  )
}

setup()
createRoot(document.getElementById('root')!).render(<ProfileProvider><App /></ProfileProvider>)
