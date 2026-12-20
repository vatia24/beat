import { useCallback, useEffect, useRef, useState } from 'react'
import { SessionClock, type RoomSnapshot, type QueueItem, type Song, type Party, type PartyAction } from './protocol'
import { roomSocketUrl } from './endpoints'
import { hostBackup } from './recovery'
import type { PlaybackSamplePayload, StoredSample } from './sync-diagnostics'

export type { RoomSnapshot } from './protocol'
export type RoomAction = 'youtubePlay' | 'track' | 'https' | 'play' | 'pause' | 'end' | 'previous' | 'next'
export type Role = 'host' | 'guest'
export type StartPolicy = 'together' | 'ready'

export interface YoutubeGroup {
  type: 'youtubeGroup'
  version: number
  at: number
  count: number
  median: number
  reference: number
  follow: boolean
  peerReference: number | null
  peerAt: number | null
  deltaMs: number | null
  outputShiftMs: number | null
  rawDeltaMs: number | null
  pairGapMs: number | null
}

interface JoinHint {
  type:'youtubeJoinHint'
  version:number
  at:number
  reference:number
  unadjusted:number
  outputMs:number | null
}

interface RoomAccess {
  plan: string
  capacity: number
  queueLimit: number
  locked: boolean
  permissions: { control: boolean; editQueue: boolean; upload: boolean; lock: boolean; manage: boolean }
}

type ServerMessage =
  | YoutubeGroup
  | JoinHint
  | { type: "youtubePrepare"; at:number; version: number; outputMs: number; shiftMs: number }
  | { type: 'queue'; queue: QueueItem[]; party: Party }
  | { type: 'welcome'; party: Party; resumeKey: string; access: RoomAccess; queue?: QueueItem[]; room: RoomSnapshot; role: Role; participants: number; participantId: string; roster: RosterEntry[] }
  | { type: 'access'; locked: boolean }
  | { type: 'permissions'; permissions: RoomAccess['permissions'] }
  | { type: 'state'; room: RoomSnapshot }
  | { type: 'presence'; participants: number; roster: RosterEntry[] }
  | { type: 'readiness'; fileId: string | null; ready: number }
  | { type: 'pong'; id: string; t1: number; t2: number; t3: number }
  | { type: 'participantSample'; participantId: string; role: Role; sample: PlaybackSamplePayload; receivedAt: number }
  | { type: 'participantGone'; participantId: string }
  | { type: 'error'; code: string; message: string; room?: RoomSnapshot; requestId?: string }

export interface RosterEntry {
  participantId: string
  role: Role
  name: string
  device: string
  cohost: boolean
}

function deviceType() {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  return 'Desktop'
}

function explainError(code: string) {
  switch (code) {

    case 'queue_changed': return 'რიგი შეიცვალა. კვლავ აირჩიე შემდეგი ტრეკი.'
    case 'bad_queue': return 'რიგში მაქსიმუმ 60 ტრეკს დაამატებ.'
    case 'duplicate_song': return 'ეს სიმღერა უკვე რიგშია ან დამტკიცებას ელოდება.'
    case 'suggestion_limit': return 'შეთავაზებების სია სავსეა. დაელოდე მასპინძლის პასუხს.'
    case 'invalid_audio_url': return 'ჩასვი აუდიოფაილის პირდაპირი საჯარო HTTPS ბმული.'
    case 'stream_cooldown': return 'ბმულის შეცვლამდე დაელოდე 3 წამს და ისევ სცადე.'
    case 'stream_busy': return 'ორივე სტრიმი დაკავებულია. ძველ ოთახში დაასრულე სტრიმი ან მოგვიანებით სცადე.'
    case 'room_not_found': return 'ოთახი ვერ მოიძებნა. სთხოვე მასპინძელს ახალი ბმული.'
    case 'room_full': return 'ოთახი სავსეა. სცადე ხელახლა, როცა ადგილი გათავისუფლდება.'
    case 'room_locked': return 'ოთახი ჩაკეტილია. სთხოვე მასპინძელს გახსნა და ხელახლა სცადე.'
    case 'removed': return 'მასპინძელმა ოთახიდან გაგთიშა.'
    case 'missing_member': return 'მონაწილე უკვე გავიდა ოთახიდან.'
    case 'slow_down': return 'ცოტა ხანში ისევ სცადე.'
    case 'forbidden': return 'ამ ოთახის მართვა მხოლოდ მასპინძელს შეუძლია.'
    case 'stale_version': return 'ოთახის მდგომარეობა შეიცვალა. გადაამოწმე და ხელახლა სცადე.'
    case 'invalid_video': return 'ვიდეოს ბმული ვერ ამოვიცანით.'
    case 'no_track': return 'ჯერ აირჩიე ტრეკი.'
    case 'not_ready': return 'ჯერ ყველა საჭირო ტელეფონი არ არის მზად. შეამოწმე პანელი და ხელახლა სცადე.'
    default: return 'ოთახმა მოთხოვნა ვერ შეასრულა. გადაამოწმე მდგომარეობა და ხელახლა სცადე.'
  }
}

export function useRoom(roomId: string, hostToken: string | null) {
  const joinHint = useRef<JoinHint | null>(null)
  const startShift = useRef<{at:number; version:number; outputMs:number; shiftMs:number} | null>(null)
  const [group, setGroup] = useState<YoutubeGroup | null>(null)
  const suspendYoutube = useCallback((version:number,videoId:string) => {
    const ws=socket.current
    if (ws?.readyState===WebSocket.OPEN && ws.bufferedAmount<65536)
      ws.send(JSON.stringify({type:'youtubeSuspend',version,videoId}))
  },[])
  const reportYoutube = useCallback((version: number, videoId: string, at: number, position: number | null, corrections: number, trimMs: number, correcting: boolean, outputMs: number | null, ready?:boolean) => {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN && !ws.bufferedAmount)
      ws.send(JSON.stringify({ type: 'youtubeSample', version, videoId, at, position, corrections, trimMs, correcting, outputMs, ready }))
  }, [])
  const [room, setRoom] = useState<RoomSnapshot | null>(null)
  const [role, setRole] = useState<Role>('guest')
  const [access, setAccess] = useState<RoomAccess | null>(null)
  const [connected, setConnected] = useState(false)
  const [participants, setParticipants] = useState(0)

  const [readyCount, setReadyCount] = useState(0)
  const [participantId, setParticipantId] = useState('')
  const [roster, setRoster] = useState<RosterEntry[]>([])
  const [participantSamples, setParticipantSamples] = useState<Map<string, StoredSample>>(new Map())
  const localReady = useRef<{ fileId: string; ready: boolean } | null>(null)
  const [rtt, setRtt] = useState<number | null>(null)
  const [clockReady, setClockReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recovery, setRecovery] = useState<'room' | 'audio' | null>(null)
  const [queue,setQueue] = useState<QueueItem[]>([])
  const [party,setParty] = useState<Party>({repeat:'off', suggestions:false, voting:false, pending:[]})
  const [commandPending, setCommandPending] = useState(false)
  const clock = useRef(new SessionClock())
  const socket = useRef<WebSocket | null>(null)
  const snapshot = useRef<RoomSnapshot | null>(null)
  const canControl = useRef(false)
  const name = useRef('')
  const pending = useRef<{ requestId: string; version: number; timeout: number } | null>(null)

  const serverNow = useCallback(() => clock.current.now(performance.now()), [])
  const sampleAge = useCallback((ms: number) => clock.current.sampleAge(ms), [])
  const reportFileReady = useCallback((fileId: string, ready: boolean) => {
    if (snapshot.current && snapshot.current.file?.id !== fileId) return
    localReady.current = { fileId, ready }
    if (snapshot.current?.file?.id === fileId && socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify({ type: 'fileReady', fileId, ready }))
    }
  }, [])
  const reportPlaybackSample = useCallback((payload: PlaybackSamplePayload) => {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) return
    if (snapshot.current?.file?.id !== payload.fileId || snapshot.current?.version !== payload.version) return
    ws.send(JSON.stringify({ type: 'playbackSample', ...payload }))
  }, [])
  const clearCommand = useCallback(() => {
    if (pending.current) window.clearTimeout(pending.current.timeout)
    pending.current = null
    setCommandPending(false)
  }, [])

  useEffect(() => {
    let disposed = false
    let terminal = false
    let pageInactive = false
    let retry: number | undefined
    let joinDeadline: number | undefined
    let attempts = 0
    let resumeKey: string | undefined
    const backup = hostBackup(roomId, hostToken)
    let hostJoined = false
    let locked = false
    let tracks: QueueItem[] = []
    let recoveringSince = 0
    function checkpoint() {
      if (hostJoined && snapshot.current) backup.save(snapshot.current, locked, tracks, serverNow())
    }
    const saveTimer = hostToken ? window.setInterval(checkpoint, 5000) : undefined
    let sampleTimer: number | undefined
    let probeNow: (() => void) | null = null

    function resetConnection() {
      snapshot.current = null
      localReady.current = null
      canControl.current = false
      clock.current.reset()
      setConnected(false)
      setClockReady(false)
      setRtt(null)
      setParticipants(0)
      setReadyCount(0)
      setParticipantId('')
      setRoster([])
      setParticipantSamples(new Map())
      clearCommand()
    }

    function acceptSnapshot(value: RoomSnapshot) {
      if (value.id !== roomId || (snapshot.current && value.version < snapshot.current.version)) return
      if (snapshot.current?.file?.id !== value.file?.id) {
        setReadyCount(0)
        setParticipantSamples(new Map())
        }
      if (localReady.current && localReady.current.fileId !== value.file?.id) localReady.current = null
      const start = value.playing && value.videoId && value.version !== snapshot.current?.version
      snapshot.current = value
      if (start && value.anchorServerMs > (serverNow() ?? Infinity)) probeNow?.()
      checkpoint()
      setRoom(value)
      if (pending.current && value.version > pending.current.version) clearCommand()
    }

    function applyRoster(entries: RosterEntry[]) {
      setRoster(entries)
      setParticipantSamples(prev => {
        const ids = new Set(entries.map(e => e.participantId))
        let changed = false
        const next = new Map(prev)
        for (const key of prev.keys()) {
          if (!ids.has(key)) {
            next.delete(key)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }

    function connect() {
      if (disposed || terminal || pageInactive || socket.current || !roomId) return
      window.clearTimeout(retry)
      let ws: WebSocket
      try {
        ws = new WebSocket(roomSocketUrl())
      } catch {
        setError('ოთახის სერვერთან კავშირი ვერ შეიქმნა. გადაამოწმე სერვერის მისამართი.')
        return
      }
      socket.current = ws
      // A stalled upgrade or missing welcome must not leave the page connecting forever.
      joinDeadline = window.setTimeout(() => {
        if (ws === socket.current) ws.close(4002, 'Join timeout')
      }, 15_000)
      const probes = new Map<string, number>()
      let seq = 0
      let lastReply = performance.now()

      function ping() {
        if (ws.readyState !== WebSocket.OPEN || ws !== socket.current) return
        const t1 = performance.now()
        if (t1 - lastReply >= 30_000 && probes.size >= 3) {
          ws.close(4000, 'No clock replies')
          return
        }
        const id = String(++seq)
        for (const [key, sent] of probes) if (t1 - sent > 20_000) probes.delete(key)
        probes.set(id, t1)
        const fresh = clock.current.now(t1) !== null
        setClockReady(fresh)
        if (!fresh && localReady.current?.ready) {
          const fileId = localReady.current.fileId
          localReady.current = { fileId, ready: false }
          if (snapshot.current?.file?.id === fileId) {
            ws.send(JSON.stringify({ type: 'fileReady', fileId, ready: false }))
          }
        }
        ws.send(JSON.stringify({ type: 'ping', id, t1 }))
        window.clearTimeout(sampleTimer)
        const room = snapshot.current
        const countdown = room?.videoId && room.playing && room.anchorServerMs > (clock.current.now(t1) ?? Infinity)
        sampleTimer = window.setTimeout(ping, seq < 7 || !fresh || countdown ? 300 : 2500)
      }

      ws.onopen = () => {
        if (disposed || ws !== socket.current) return
        ws.send(JSON.stringify({ type: 'join', roomId, hostToken: hostToken || undefined, resumeKey,
          name: name.current, device: deviceType() }))
        lastReply = performance.now()
        probeNow = ping
        ping()
      }
      ws.onmessage = async event => {
        const received = performance.now()
        if (disposed || ws !== socket.current) return
        let message: ServerMessage
        try { message = JSON.parse(event.data) as ServerMessage } catch { return }
        switch (message.type) {
          case 'youtubeJoinHint':
            if (message.version === snapshot.current?.version) joinHint.current = message
            break
          case 'youtubePrepare':
            if (message.version === snapshot.current?.version) startShift.current = message
            break
          case 'youtubeGroup':
            if (message.version === snapshot.current?.version) setGroup(message)
            break
          case 'queue':
            setParty(message.party)
            tracks = message.queue
            setQueue(tracks)
            checkpoint()
            break
          case 'access':
            locked = message.locked
            checkpoint()
            setAccess(old => old && { ...old, locked: message.locked })
            break
          case 'permissions':
            canControl.current = message.permissions.control
            setAccess(old => old && { ...old, permissions: message.permissions })
            break
          case 'welcome':
            setParty(message.party)
            window.clearTimeout(joinDeadline)
            resumeKey = message.resumeKey
            setAccess(message.access)
            recoveringSince = 0
            hostJoined = message.role === 'host'
            locked = message.access.locked
            tracks = message.queue || []
            setQueue(tracks)
            attempts = 0
            acceptSnapshot(message.room)
            canControl.current = message.role === 'host' && message.access.permissions.control
            setRole(message.role)

            setParticipants(message.participants)
            setParticipantId(message.participantId)
            applyRoster(message.roster)
            setConnected(true)
            setError(null)
            if (localReady.current?.fileId === message.room.file?.id && localReady.current) {
              ws.send(JSON.stringify({ type: 'fileReady', ...localReady.current }))
            }
            break
          case 'state':
            setRecovery(null)
            acceptSnapshot(message.room)
            break
          case 'presence':
            setParticipants(message.participants)
            applyRoster(message.roster)
            break
          case 'readiness':
            if (message.fileId === snapshot.current?.file?.id) setReadyCount(message.ready)
            break
          case 'participantSample':
            if (message.sample.fileId !== snapshot.current?.file?.id) break
            setParticipantSamples(prev => {
              const next = new Map(prev)
              next.set(message.participantId, {
                participantId: message.participantId,
                role: message.role,
                receivedAt: message.receivedAt,
                payload: message.sample,
                sampleServerMs: message.sample.serverMs,
              })
              return next
            })
            break
          case 'participantGone':
            setParticipantSamples(prev => {
              if (!prev.has(message.participantId)) return prev
              const next = new Map(prev)
              next.delete(message.participantId)
              return next
            })
            break
          case 'pong': {
            const sent = probes.get(message.id)
            if (sent === undefined || sent !== message.t1) return
            probes.delete(message.id)
            lastReply = received
            const roundTrip = clock.current.add(sent, message.t2, message.t3, received)
            if (roundTrip !== null) setRtt(roundTrip)
            const fresh = clock.current.now(received) !== null
            setClockReady(fresh)
            if (!fresh && localReady.current?.ready) {
              const fileId = localReady.current.fileId
              localReady.current = { fileId, ready: false }
              if (snapshot.current?.file?.id === fileId) {
                ws.send(JSON.stringify({ type: 'fileReady', fileId, ready: false }))
              }
            }
            break
          }
          case 'error':
            if (message.code === 'room_not_found' && (backup.available() || resumeKey)) {
              recoveringSince ||= Date.now()
              if (Date.now() - recoveringSince < 90000) {
                setRoom(null)
                setError('ოთახის აღდგენას ველოდებით…')
                if (backup.available()) {
                  const result = await backup.restore().catch(() => 'retry' as const)
                  if (disposed || ws !== socket.current) return
                  if (result === 'room' || result === 'audio') setRecovery(result)
                  if (!result) terminal = true
                }
                if (!terminal) { ws.close(); return }
              }
            }
            if (message.room) acceptSnapshot(message.room)
            if (!message.requestId || message.requestId === pending.current?.requestId) clearCommand()
            setError(explainError(message.code))
            if (['room_not_found','room_full','room_locked','removed'].includes(message.code)) {
              terminal = true
              setRoom(null)
              setQueue([])
              setRole('guest')
              setAccess(null)
              ws.close()
            }
            break
        }
      }
      ws.onclose = () => {
        if (disposed || ws !== socket.current) return
        window.clearTimeout(joinDeadline)
        socket.current = null
        probeNow = null
        window.clearTimeout(sampleTimer)
        resetConnection()
        if (!terminal && !pageInactive) {
          setError(recoveringSince ? 'ოთახის აღდგენას ველოდებით…' : 'სერვერთან კავშირი გაწყდა. ვცდილობთ აღდგენას.')
          const backoff = Math.min(8000, 500 * 2 ** Math.min(4, attempts++))
          retry = window.setTimeout(connect, backoff + Math.random() * 200)
        }
      }
    }

    function wake() {
      if (document.visibilityState === 'hidden') return
      pageInactive = false
      if (socket.current) probeNow?.()
      else connect()
    }
    function hidePage() {
      checkpoint()
      pageInactive = true
      window.clearTimeout(retry)
      socket.current?.close()
    }

    setRoom(null)
    setRole('guest')
    setError(null)
    resetConnection()
    connect()
    window.addEventListener('online', wake)
    window.addEventListener('pageshow', wake)
    window.addEventListener('pagehide', hidePage)
    document.addEventListener('visibilitychange', wake)
    return () => {
      disposed = true
      window.clearInterval(saveTimer)
      window.clearTimeout(joinDeadline)
      window.clearTimeout(retry)
      window.clearTimeout(sampleTimer)
      if (pending.current) window.clearTimeout(pending.current.timeout)
      pending.current = null
      window.removeEventListener('online', wake)
      window.removeEventListener('pageshow', wake)
      window.removeEventListener('pagehide', hidePage)
      document.removeEventListener('visibilitychange', wake)
      socket.current?.close()
      socket.current = null
    }
  }, [roomId, hostToken, clearCommand, serverNow])

  const sendCommand = useCallback((action: RoomAction, videoId?: string, options?: { startPolicy?: StartPolicy; version?: number; audioUrl?: string; queueKey?: string; title?: string }) => {
    const ws = socket.current
    const state = snapshot.current
    if (!ws || ws.readyState !== WebSocket.OPEN || !state || !canControl.current || pending.current) return false
    const requestId = crypto.randomUUID()
    const timeout = window.setTimeout(() => {
      clearCommand()
      setError('სერვერის დასტური არ მიგვიღია. ოთახის მდგომარეობას თავიდან ვიღებთ.')
      ws.close(4001, 'Command acknowledgment timeout')
    }, 8000)
    pending.current = { requestId, version: state.version, timeout }
    setCommandPending(true)
    setError(null)
    ws.send(JSON.stringify({
      type: 'command',
      action,
      title: options?.title, queueKey: options?.queueKey,
      videoId,
      ...(action === 'https' ? { audioUrl: options?.audioUrl } : {}),

      version: options?.version ?? state.version,
      requestId,
      ...(action === 'play' && state.file ? { startPolicy: options?.startPolicy ?? 'together' } : {}),
    }))
    return true
  }, [clearCommand])

  function editQueue(op: 'add'|'clear'|'remove'|'up', key?: string, songs: Song[] = []) {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN || !canControl.current || !access?.permissions.editQueue) return
    if (op === 'add' && queue.length + songs.length > access.queueLimit) return setError(explainError('bad_queue'))
    setError(null)
    if (op !== 'add') ws.send(JSON.stringify({type:'queue',op,key}))
    for (let i=0; i<songs.length; i+=5) {
      const tracks = songs.slice(i,i+5).map(({id,title,artist})=>({id,title,artist}))
      ws.send(JSON.stringify({type:'queue',op,tracks}))
    }
  }
  function lockRoom(locked: boolean) {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN && canControl.current && access?.permissions.lock)
      ws.send(JSON.stringify({type: 'lock', locked}))
  }
  function partyAction(action: PartyAction) {
    const ws = socket.current
    if (connected && ws?.readyState === WebSocket.OPEN) {
      setError(null)
      ws.send(JSON.stringify({ type:'party', ...action }))
    }
  }
  function rename(value: string) {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) return
    name.current = value.trim()
    ws.send(JSON.stringify({ type: 'rename', name: name.current }))
  }
  function manage(participantId: string, op: 'grant' | 'revoke' | 'remove') {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN && access?.permissions.manage)
      ws.send(JSON.stringify({ type:'member', participantId, op }))
  }
  return {
    group, startShift, joinHint, reportYoutube, suspendYoutube, queue, editQueue, access, lockRoom, recovery, manage, rename, party, partyAction,
    room,
    role,
    connected,
    participants,
    sampleAge, readyCount,
    participantId,
    roster,
    participantSamples,
    reportFileReady,
    reportPlaybackSample,
    rtt,
    clockReady,
    serverNow,
    error,
    sendCommand,
    commandPending,
  }
}
