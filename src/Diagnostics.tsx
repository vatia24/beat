import { tr } from './locale'
import { useEffect, useRef, useState } from 'react'
import type { RoomSnapshot } from './protocol'

export interface Telemetry {
  underruns?: number
  recoveries?: number
  transportBytes?: number
  goal?: number
  state: string
  position: number | null
  rate?: number
  bufferAhead?: number | null
  outputSource?: string
  resyncCount?: number
  scheduledAt?: number | null
  estimatedOutputAt?: number | null
}

type Click = { version: number; at: number } | null
interface Props {
  room: RoomSnapshot
  sample: { v: number; data: Telemetry; localMs: number; serverMs: number | null; target: number | null }
  rtt: number | null
  age: number | null
  role: string
  playClick: Click
  selection: Click
}

function makeRow({ room, sample, rtt, age, role, playClick, selection }: Props,
                 generation: number, firstOutput: number | null) {
  const { localMs, serverMs, data, target } = sample
  const playing = room.playing && data.state === 'PLAYING' &&
    serverMs !== null && serverMs >= room.anchorServerMs
  const elapsed = (click: Click, version: number) =>
    click?.version === version && firstOutput !== null ? firstOutput - click.at : null
  return {
    localMs, serverMs, role, roomVersion: room.version, trackGeneration: generation,
    source: room.file?.direct ? 'https' : room.file?.stream ? 'stream' : room.file ? 'file' : room.videoId ? 'youtube' : 'empty',
    state: data.state, rttMs: rtt, clockAgeMs: age,
    clockOffsetMs: serverMs === null ? null : serverMs - localMs,
    targetSec: target, playerSec: data.position,
    estimatedOffsetMs: playing && data.position !== null && target !== null
      ? (data.position - target) * 1000 : null,
    bufferAheadSec: data.bufferAhead ?? null,
    playbackRate: data.rate ?? null, outputSource: data.outputSource ?? null,
    resyncCount: data.resyncCount ?? 0,
    // Stream underruns count scheduling gaps, not hardware xruns.
    underruns: data.underruns ?? null,
    recoveries: data.recoveries ?? null, transportBytes: data.transportBytes ?? null,
    targetBufferSec: data.goal ?? null,
    scheduledAtMs: data.scheduledAt ?? null, firstEstimatedOutputMs: firstOutput,
    playToOutputMs: elapsed(playClick, room.version),
    selectionToOutputMs: elapsed(selection, generation),
  }
}

type Row = ReturnType<typeof makeRow>

function Graph({ rows }: { rows: Row[] }) {
  const end = rows.at(-1)?.localMs ?? 0
  let first = rows.length
  while (first > 0 && rows[first - 1].localMs > end - 60000) first--
  const recent = rows.slice(first)
  const limit = Math.max(10, ...recent.map(r => Math.ceil(Math.abs(r.estimatedOffsetMs ?? 0))))
  let path = ''
  let previous: Row | undefined
  for (const row of recent) {
    if (row.estimatedOffsetMs !== null) {
      const connect = previous && previous.estimatedOffsetMs !== null &&
        previous.roomVersion === row.roomVersion && row.localMs - previous.localMs < 1200
      const x = 300 - (end - row.localMs) / 200
      const y = 45 - 40 * row.estimatedOffsetMs / limit
      path += (connect ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2)
    }
    previous = row
  }
  return <>
    <p className="status-note">{tr("ბოლო 60 წამი · ±")}{limit} ms</p>
    <svg viewBox="0 0 300 90" width="100%" role="img" aria-label={tr("პლეერის შეფასებული აცდენა")}>
      <path d="M0 45H300" stroke="#acb5a6" strokeDasharray="4 3" />
      <path d={path} stroke="#d2ff59" fill="none" strokeWidth="2" />
    </svg>
  </>
}

export default function Diagnostics(props: Props) {
  const [recording, setRecording] = useState(false)
  const [count, setCount] = useState(0)
  const rows = useRef<Row[]>([])
  const runId = useRef('')
  const track = useRef({ key: '', generation: 0 })
  const start = useRef<{ version: number; output: number | null }>({ version: -1, output: null })
  const { room, sample } = props
  useEffect(() => {
    if (sample.v !== room.version) return
    const key = room.file?.id ?? room.videoId ?? ''
    if (key !== track.current.key || props.selection?.version === room.version)
      track.current = { key, generation: room.version }
    if (start.current.version !== room.version) start.current = { version: room.version, output: null }
    if (room.playing && sample.data.state === 'PLAYING' && start.current.output === null &&
        sample.serverMs !== null && sample.serverMs >= room.anchorServerMs)
      start.current.output = sample.data.estimatedOutputAt ?? sample.localMs
    const log = rows.current
    if (!recording || log.at(-1)?.localMs === sample.localMs) return
    log.push(makeRow(props, track.current.generation, start.current.output))
    setCount(log.length)
    if (log.length >= 18000) setRecording(false)
  }, [sample, recording, room.version])

  function download() {
    const data = JSON.stringify({ schema: 1, runId: runId.current, samples: rows.current })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    link.download = 'beatroom-' + runId.current + '.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  const last = rows.current.at(-1)
  const ms = (v: number | null) => v === null ? '—' : Math.round(v) + ' ms'
  return <div className="baseline">
    <button className="btn btn-secondary" onClick={() => {
      if (!recording) {
        runId.current = crypto.randomUUID()
        rows.current = []
        setCount(0)
      }
      setRecording(!recording)
    }}>{recording ? tr("გაზომვის შეჩერება") : count ? tr("ახალი გაზომვა") : tr("გაზომვის დაწყება")}</button>
    {last && <>
      <Graph rows={rows.current} />
      <dl>
        <div><dt>{tr("საათების სხვაობა")}</dt><dd>{ms(last.clockOffsetMs)}</dd></div>
        <div><dt>{tr("ბოლო გაზომვის ასაკი")}</dt><dd>{ms(last.clockAgeMs)}</dd></div>
        <div><dt>{tr("აუდიო ბუფერში")}</dt><dd>{last.bufferAheadSec == null ? '—' : last.bufferAheadSec.toFixed(1) + tr(" წმ")}</dd></div>
        <div><dt>{tr("სიჩქარე")}</dt><dd>{last.playbackRate?.toFixed(5) ?? '—'}</dd></div>
        <div><dt>{tr("სინქრონიზაციის ცდები")}</dt><dd>{last.resyncCount}</dd></div>
        <div><dt>{last.source === 'file' ? tr("ატვირთვიდან დაკვრამდე") : tr("არჩევიდან დაკვრამდე")}</dt><dd>{ms(last.selectionToOutputMs)}</dd></div>
        <div><dt>{tr("Play-დან დაკვრამდე")}</dt><dd>{ms(last.playToOutputMs)}</dd></div>
      </dl>
      <button className="btn btn-secondary" onClick={download}>{tr("JSON ექსპორტი (")}{count})</button>
      <p className="status-note">{tr("ახალი გაზომვა წინას წაშლის. სტარტის დრო მასპინძელზე ფასდება. YouTube-ზე ვიყენებთ პირველ PLAYING მოვლენას.")}</p>
    </>}
  </div>
}
