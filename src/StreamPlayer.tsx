import { roomAudio, audioUnlocked } from './roomAudio'
import { useEffect, useRef, useState } from 'react'
import { mediaFileUrl } from './endpoints'
import type { Telemetry } from './Diagnostics'
import type { PlaybackSamplePayload } from './sync-diagnostics'
import type { RoomSnapshot } from './protocol'
import { DriftController, OutputClock, startPoint } from './file-clock'
import { decodeSegment } from './opus'

interface Props {
  previousId?: string
  boundary: {current:{id:string;until:number}|null}
  onPlaybackSample: (sample: PlaybackSamplePayload) => void
  room: RoomSnapshot
  serverNow: () => number | null
  connected: boolean
  onTelemetry: (data: Telemetry) => void
  onReadyChange: (id: string, ready: boolean) => void
}

interface Clip {
  node: AudioBufferSourceNode
  when: number
  until: number
  offset: number
  rate: number
}

async function decode(bytes: ArrayBuffer) {
  const channels = await decodeSegment(bytes)
  const audio = new AudioBuffer({ numberOfChannels: 2, length: channels[0].length, sampleRate: 48000 })
  channels.forEach((data, ch) => audio.getChannelData(ch).set(data))
  return audio
}

export default function StreamPlayer(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const id = props.room.file!.id
  const url = mediaFileUrl(props.room.id, id)
  const [failure, setFailure] = useState('')
  const [view, setView] = useState({ state: 'LOADING', seconds: 0, enabled: false, goal: 15 })
  const actions = useRef<{ enable(): void; reset(): void; tick(): void } | null>(null)

  useEffect(() => {
    const abort = new AbortController()
    const requests = new Set<AbortController>()
    const buffers = new Map<number, AudioBuffer>()
    const pending = new Set<number>()
    let context: AudioContext | undefined
    let clock = new OutputClock()
    let controller = new DriftController()
    let clips: Clip[] = []
    let rate = 1
    let version = -1
    let nextIndex = 0
    let available = 0
    let duration = Infinity
    let failed = false
    let syncing = false
    let manifestAt = -Infinity
    let lastResponse = performance.now()
    let lastReport = -Infinity
    let lastShared = -Infinity
    let lastState = ''
    let ready = false
    let underruns = 0
    let resyncCount = 0
    let goal = 15
    let stableSince = performance.now()
    let recovery: number | null = null
    let recoveryLead = 1.5
    let recoveries = 0
    let transportBytes = 0
    let retryAt = 0
    let retryDelay = 250
    let scheduledAt: number | null = null
    let estimatedOutputAt: number | null = null

    function stop() {
      if (latest.current.boundary.current?.id===id) latest.current.boundary.current=null
      for (const clip of clips) {
        clip.node.stop()
        clip.node.disconnect()
      }
      clips = []
      controller = new DriftController()
      rate = 1
    }

    async function fetchPart(part: string) {
      const now = performance.now()
      const timeout = new AbortController()
      requests.add(timeout)
      const cancel = () => timeout.abort()
      abort.signal.addEventListener('abort', cancel)
      const timer = window.setTimeout(cancel, 8000)
      try {
        const response = await fetch(url + '/' + part + '?codec=opus', { signal: timeout.signal })
        if (response.status === 404) failed = true
        if (response.status === 410 || response.status === 204 || response.status === 416) return
        if (response.status !== 200) throw Error('Segment request failed')
        if (part === 'manifest') {
          const info = await response.json()
          if (info.codec !== 'opus') { failed = true; setFailure('codec_mismatch'); return }
          available = info.next
          if (info.failed) {
            failed = true
            const details = info.diagnostics
            if (details) {
              const reason = details.processes.https?.error ?? details.processes['yt-dlp']?.error ?? details.processes.ffmpeg?.error ?? details.failure
              setFailure(reason + ' · ' + details.trace)
            }
          }
          if (info.endFrame !== null) duration = info.endFrame / 48000
        } else {
          const bytes = await response.arrayBuffer()
          transportBytes += bytes.byteLength
          const buffer = await decode(bytes)
          retryDelay = 250
          retryAt = 0
          if (performance.now() - now > 1200) increaseGoal()
          if (!abort.signal.aborted) buffers.set(Number(part), buffer)
        }
        lastResponse = performance.now()
      } catch {
        if (!abort.signal.aborted && requests.has(timeout)) {
          increaseGoal()
          if (part !== 'manifest' && performance.now() >= retryAt) {
            retryAt = performance.now() + retryDelay
            retryDelay = Math.min(2000, retryDelay * 2)
          }
        }
      } finally {
        requests.delete(timeout)
        clearTimeout(timer)
        abort.signal.removeEventListener('abort', cancel)
      }
    }

    function increaseGoal() {
      goal = Math.min(25, goal + 2)
      stableSince = performance.now()
    }

    function fill(index: number, now: number) {
      if (!syncing && duration === Infinity && now - manifestAt >= (available ? 900 : 250)) {
        syncing = true
        manifestAt = now
        void fetchPart('manifest').finally(() => { syncing = false })
      }
      for (const key of buffers.keys()) if (key < index - 3 || key > index + 52) buffers.delete(key)
      const limit = now < retryAt ? 0 : Math.min(available, index + goal * 2 + 1)
      for (let i = index; i < limit && pending.size < 5; i++) {
        if (buffers.has(i) || pending.has(i)) continue
        pending.add(i)
        void fetchPart(String(i)).finally(() => pending.delete(i))
      }
      let end = index
      while (buffers.has(end)) end++
      return Math.min(duration, end / 2)
    }

    function tick() {
      if (abort.signal.aborted) return
      const { room, connected, serverNow, onTelemetry, onReadyChange } = latest.current
      const now = performance.now()
      const server = connected ? serverNow() : null
      if (!context && audioUnlocked()) enable()
      const enabled = context?.state === 'running'
      if (version !== room.version) {
        stop()
        version = room.version
        recovery = null
        recoveryLead = 1.5
        scheduledAt = estimatedOutputAt = null
      }
      const output = enabled && context ? clock.read(context, now) : 0
      const current = clips.find(c => c.when <= output && c.until > output)
      const position = current ? current.offset + (output - current.when) * current.rate : null
      const target = room.anchorMediaSec + (room.playing && server !== null
        ? Math.max(0, (server - room.anchorServerMs) / 1000) : 0)
      const ended = clips.length > 0 && output >= clips[clips.length - 1].until && nextIndex / 2 >= duration
      if (!ended && clips.length && output >= clips[clips.length - 1].until) {
        stop()
        underruns++
        goal = 25
        stableSince = now
        recovery = target + recoveryLead < duration ? target + recoveryLead : target
      }
      // Pin a future segment while refilling instead of chasing the moving playhead.
      if (room.playing && server !== null && !clips.length && recovery === null &&
          target > room.anchorMediaSec + 0.5 && !buffers.has(Math.floor(target * 2))) {
        recovery = target + recoveryLead < duration ? target + recoveryLead : target
      }
      if (recovery !== null && server !== null && target >= recovery - 0.2) {
        recoveryLead = Math.min(6, recoveryLead * 1.5)
        recovery = target + recoveryLead < duration ? target + recoveryLead : target
      }
      const cursor = recovery ?? position ?? (clips.length ? clips[0].offset : target)
      const end = failed ? cursor : fill(Math.floor(cursor * 2), now)
      const seconds = Math.max(0, end - cursor)
      if (current && seconds < 4 && goal < 25) increaseGoal()
      if (current && seconds > 12 && goal > 15 && now - stableSince > 30000) {
        goal -= 2
        stableSince = now
      }
      const enough = seconds >= (recovery === null ? 5 : 2) || (end >= duration && seconds > 0)
      const canPlay = enabled && !document.hidden && !failed && server !== null && (enough || !!clips.length)
      if (!latest.current.previousId && ready !== canPlay) {
        ready = canPlay
        onReadyChange(id, ready)
      }
      function report(state: string, value: number | null = null) {
        if (lastState === state && now - lastReport < 240) return
        if (latest.current.previousId) {
          lastState = state
          lastReport = now
          setView({ state, seconds, enabled, goal })
          return
        }
        if (state !== lastState || now - lastShared >= 1000) {
          lastShared = now
          latest.current.onPlaybackSample({
            fileId: id, version, serverMs: server, mediaSec: value, playbackRate: current?.rate ?? rate,
            state, clockFresh: server !== null, timingMethod: clock.method, manualOffsetMs: 0,
            startReady: canPlay, waitFor: canPlay ? null : !enabled ? 'audio' : server === null ? 'clock' : 'decode',
          })
        }
        lastState = state
        lastReport = now
        setView({ state, seconds, enabled, goal })
        onTelemetry({ state, position: value, rate: current?.rate ?? rate, bufferAhead: seconds,
          scheduledAt, estimatedOutputAt, underruns, resyncCount, recoveries, transportBytes, goal,
          outputSource: enabled ? (clock.usingTimestamp ? 'getOutputTimestamp' : 'latencyFallback') : undefined })
      }
      if (failed) { stop(); return report('ERROR') }
      if (!enabled || document.hidden || !context) {
        stop()
        return report(document.hidden ? 'HIDDEN' : 'LOCKED')
      }
      if (!room.playing) {
        if (!enough && now - lastResponse > 10000) return report('RETRYING')
        return report(enough ? 'READY' : 'BUFFERING', room.anchorMediaSec)
      }
      if (ended) { stop(); return report('ENDED', duration) }
      while (clips.length && clips[0].until <= output) clips.shift()!.node.disconnect()
      if (!clips.length && target >= duration) return report('ENDED', duration)
      let when = clips.at(-1)?.until ?? 0
      let offset = nextIndex / 2
      if (!clips.length) {
        if (server === null) return report('WAITING')
        if (!enough) return report(recovery !== null || now - lastResponse > 10000 ? 'RETRYING' : 'BUFFERING')
        const {previousId,boundary} = latest.current
        const tail = boundary.current
        // Use the final rate-adjusted node end on this exact output timeline.
        // If the old stream stalled, fall back to the shared session anchor.
        const joinAt = previousId && tail?.id === previousId && tail.until > context.currentTime &&
          Math.abs(tail.until-output-(room.anchorServerMs-server)/1000)<0.12 ? tail.until : null
        if (previousId && !joinAt && room.anchorServerMs-server>300) return report('READY')
        const start = joinAt ? {when:joinAt,offset:0} : recovery === null
          ? startPoint(room.anchorServerMs, room.anchorMediaSec, server, output, context.currentTime)
          : startPoint(room.anchorServerMs + (recovery - room.anchorMediaSec) * 1000, recovery, server, output, context.currentTime)
        if (recovery !== null) {
          recoveries++
          recovery = null
          recoveryLead = 1.5
        }
        when = start.when
        offset = start.offset
        nextIndex = Math.floor(offset * 2)
        if (offset >= duration) return report('ENDED', duration)
        if (scheduledAt === null) {
          scheduledAt = now
          estimatedOutputAt = now + (when - output) * 1000
        }
      } else if (position !== null && server !== null) {
        const change = controller.update(target - position, now)
        if (change?.restart) { reset(); return }
        if (change) rate = change.rate
      }
      // Each boundary is the preceding node's end on the AudioContext timeline.
      // The timer only refills the scheduling horizon.
      while ((!clips.length || when < context.currentTime + 2) && offset < duration) {
        const buffer = buffers.get(nextIndex)
        if (!buffer || when < context.currentTime) break
        const skip = Math.max(0, offset - nextIndex / 2)
        const node = context.createBufferSource()
        node.buffer = buffer
        node.playbackRate.value = rate
        node.connect(context.destination)
        node.start(when, skip)
        const until = when + (buffer.duration - skip) / rate
        clips.push({ node, when, until, offset, rate })
        when = until
        offset = ++nextIndex / 2
        if (offset >= duration) latest.current.boundary.current = {id,until}
      }
      if (position === null) return report('SCHEDULED')
      report('PLAYING', position)
    }

    function reset() {
      stop()
      for (const request of requests) request.abort()
      requests.clear()
      retryAt = 0
      retryDelay = 250
      manifestAt = -Infinity
      recovery = null
      recoveryLead = 1.5
      clock = new OutputClock()
      enable()
      resyncCount++
      tick()
    }
    function enable() {
      if (!context) {
        context = roomAudio()
        context.addEventListener('statechange', () => {
          if (context?.state !== 'running') { stop(); clock = new OutputClock() }
          tick()
        },{signal:abort.signal})
      }
      void context.resume().then(tick, tick)
    }
    if (audioUnlocked()) enable()
    actions.current = { enable, reset, tick }
    const timer = window.setInterval(tick, 80)
    document.addEventListener('visibilitychange', tick)
    tick()
    return () => {
      clearInterval(timer)
      abort.abort()
      actions.current = null
      document.removeEventListener('visibilitychange', tick)
      stop()
      if (ready) latest.current.onReadyChange(id, false)

    }
  }, [url, id])
  useEffect(() => { actions.current?.tick() }, [props.room.version, props.connected])

  if (props.previousId) return <div className="status-note next-buffer" role="status">
    შემდეგი · {props.room.file?.name} · {view.state==='ERROR' ? 'ვერ ჩაიტვირთა' :
      ['READY','SCHEDULED','PLAYING'].includes(view.state) ? 'მზადაა' : 'იტვირთება'} ({view.seconds.toFixed(1)} წმ)
  </div>
  return <section className="panel player-panel">
    <h2 className="panel-title">{props.room.file?.direct ? 'HTTPS' : 'YouTube'} · აუდიოსტრიმი</h2>
    <p className="status-note">Opus · ბუფერშია {view.seconds.toFixed(1)} წმ · {props.room.playing ? 'სამიზნე ' + view.goal + ' წმ' : 'სტარტისთვის საჭიროა 5 წმ'}</p>
    <progress style={{ width: '100%', accentColor: '#20734c' }} max={5} value={Math.min(view.seconds, 5)} />
    {view.state === 'ERROR' ? <p role="alert" className="error">სტრიმი შეწყდა. {failure && <code>{failure}</code>} მასპინძელმა გადაამოწმოს ბმული ან აირჩიოს სხვა ტრეკი.</p> :
      <div className="player-controls">
        {!view.enabled && <button className="btn btn-primary" onClick={() => actions.current?.enable()}>ხმის ჩართვა ამ ტელეფონზე</button>}
        <button className="btn btn-secondary" disabled={!props.room.playing || !props.connected}
          onClick={() => actions.current?.reset()}>ხელახლა სინქრონიზაცია</button>
      </div>}
    <p className="status-note" role="status">{view.state === 'READY' ? 'მზადაა საერთო სტარტისთვის' :
      view.state === 'PLAYING' ? 'უკრავს ამ ტელეფონზე' : view.state === 'SCHEDULED' ? 'სტარტი დანიშნულია' :
      view.state === 'RETRYING' ? 'კავშირი შეფერხდა. ხელახლა ვცდილობთ…' : ''}</p>
  </section>
}
