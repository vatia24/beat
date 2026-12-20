// Keep optional playbackStats windows short so a new route never inherits
// the session-long latency average of an old Bluetooth device.
type Stats = {averageLatency:number; minimumLatency:number; maximumLatency:number; resetLatency():void}
export class BrowserLatency {
  private start = -Infinity
  private previous: number | null = null
  source: 'outputLatency' | 'playbackStats' | null = null
  reset() {
    this.start = -Infinity
    this.previous = null
    this.source = null
  }
  read(ctx: AudioContext, now: number): number | null {
    try {
      const direct = ctx.outputLatency
      if (Number.isFinite(direct) && direct > 0 && direct <= 2) {
        this.reset()
        this.source = 'outputLatency'
        return direct
      }
    } catch { /* Try the statistics API. */ }
    try {
      const stats = (ctx as AudioContext & {playbackStats?: Stats}).playbackStats
      if (stats && typeof stats.resetLatency === 'function') {
        const elapsed = now - this.start
        if (elapsed >= 180 || elapsed < 0) {
          const {averageLatency:avg,minimumLatency:min,maximumLatency:max} = stats
          stats.resetLatency()
          this.start = now
          this.previous = elapsed >= 180 && elapsed <= 650 && min > 0 && min <= avg &&
            avg <= max && max <= 2 && max - min <= 0.012 ? avg : null
        }
        this.source = this.previous == null ? null : 'playbackStats'
        return this.previous
      }
    } catch { /* Missing data does not mean zero latency. */ }
    this.reset()
    return null
  }
}

// Map the audio output stream clock back to the browser's monotonic clock.
// A timestamp and a latency estimate are alternative mappings. Neither sees
// unreported device DSP or the acoustic path from speaker to listener.
export class OutputClock {
  private latency = new BrowserLatency()
  private previous: AudioTimestamp | null = null
  private advancing = false
  usingTimestamp = false
  method: 'timestamp' | 'latency' | 'unavailable' = 'unavailable'

  read(ctx: AudioContext, nowMs: number): number {
    let stamp: AudioTimestamp | undefined
    try { stamp = ctx.getOutputTimestamp?.() } catch { /* use the latency fallback */ }
    if (stamp && typeof stamp.contextTime === 'number' && typeof stamp.performanceTime === 'number') {
      const age = nowMs - stamp.performanceTime
      const valid = stamp.contextTime > 0 && stamp.performanceTime > 0 && age >= -25 && age < 250
      if (valid && this.previous) {
        if (stamp.contextTime > this.previous.contextTime! && stamp.performanceTime > this.previous.performanceTime!)
          this.advancing = true
        if (stamp.contextTime < this.previous.contextTime! || stamp.performanceTime < this.previous.performanceTime!)
          this.advancing = false
      }
      if (!valid) this.advancing = false
      this.previous = valid ? stamp : null
      const estimated = stamp.contextTime + age / 1000
      if (this.advancing && estimated >= 0 && estimated < ctx.currentTime + 0.03) {
        this.usingTimestamp = true
        this.method = 'timestamp'
        return estimated
      }
    }
    this.usingTimestamp = false
    const delay = this.latency.read(ctx,nowMs)
    this.method = delay != null ? 'latency' : 'unavailable'
    const latency = (v: number) => Number.isFinite(v) && v >= 0 && v <= 2 ? v : 0
    return ctx.currentTime - latency(ctx.baseLatency) - (delay ?? 0)
  }
}

export function startPoint(
  anchorMs: number,
  anchorSec: number,
  serverMs: number,
  outputSec: number,
  renderSec: number,
) {
  // A late participant starts a little in the future at the position the room
  // will reach then. A start announced sufficiently far ahead keeps offset zero.
  const delaySec = Math.max((anchorMs - serverMs) / 1000, renderSec - outputSec + 0.08)
  return {
    when: outputSec + delaySec,
    offset: anchorSec + Math.max(0, (serverMs - anchorMs) / 1000 + delaySec),
  }
}

export function voiceAction(i: {
  canRender: boolean; roomPlaying: boolean; roomVersion: number;
  appliedVersion: number; clockFresh: boolean; force: boolean
}): 'keep' | 'stop' | 'schedule' | 'wait' {
  if (!i.canRender || !i.roomPlaying) return 'stop'
  if (i.roomVersion === i.appliedVersion && !i.force) return 'keep'
  return i.clockFresh ? 'schedule' : 'wait'
}

// Changes take effect on the render clock. Position at the estimated output
// time can still refer to an older rate while those samples are in flight.
export class RateHistory {
  private segments: { time: number; position: number; rate: number }[]
  constructor(time: number, position: number) {
    this.segments = [{ time, position, rate: 1 }]
  }
  position(time: number): number {
    let i = this.segments.length - 1
    while (i > 0 && this.segments[i].time > time) i--
    const segment = this.segments[i]
    return segment.position + Math.max(0, time - segment.time) * segment.rate
  }
  change(time: number, rate: number) {
    this.segments.push({ time, position: this.position(time), rate })
    while (this.segments.length > 2 && this.segments[1].time < time - 5) this.segments.shift()
  }
}

export class DriftController {
  private phase = 0
  private largeSince = 0
  private direction = 0
  private rate = 1
  private lastUpdate = -Infinity
  update(errorSec: number, nowMs: number): { rate: number; restart: boolean } | null {
    if (nowMs - this.lastUpdate < 450) return null
    this.lastUpdate = nowMs
    this.phase += (errorSec - this.phase) * 0.3
    const direction = Math.abs(errorSec) >= 0.10 ? Math.sign(errorSec) : 0
    if (!direction || direction !== this.direction) this.largeSince = nowMs
    this.direction = direction
    const desired = 1 + (Math.abs(this.phase) < 0.003 ? 0 : Math.max(-0.003, Math.min(0.003, this.phase / 6)))
    this.rate += 0.35 * (desired - this.rate)
    return { rate: this.rate, restart: !!direction && nowMs - this.largeSince >= 1500 }
  }
}
