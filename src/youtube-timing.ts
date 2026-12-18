type Kind = 'warm' | 'start' | 'resume' | 'seek'
type Probe = {kind:Kind; version:number; time:number; requested:number; samples:number[]}
const key = 'beatroom.yt.latency.v1'

// Estimate the settled media offset from a command, not event dispatch latency.
export class YouTubeTiming {
  private history: Record<Kind, number[]> = { warm: [], start: [], resume: [], seek: [] }
  private probe?: Probe
  constructor(){
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}')
      if (Date.now() - saved.updated < 86400000) {
        for (const kind of ['warm','start','resume','seek'] as const) {
          const values = saved[kind]
          if (Array.isArray(values)) this.history[kind] = values.filter(v =>
            Number.isFinite(v) && v >= 0 && v <= (kind === 'seek' ? 350 : 950)).slice(-5)
        }
      }
    } catch { /* Private browsing may disable storage. */ }
  }

  lead(kind: Kind) {
    const a = [...this.history[kind]].sort((a,b)=>a-b)
    if (kind === 'warm') {
      // A paused, buffered player has a different launch path. Limit the
      // influence of outliers and don't train cold starts on a warm resume.
      if (a.length < 3) return 95
      return Math.max(60, Math.min(150, a[Math.floor(a.length/2)]))
    }
    if (!a.length) return kind === 'start' ? 500 : kind === 'resume' ? 250 : 90
    return (a[Math.floor(a.length/2)] + a[Math.floor((a.length-1)/2)]) / 2
  }

  begin(kind: Kind, version:number, time:number, requested:number){
    this.probe = {kind,version,time,requested,samples:[]}
  }
  cancel(){ this.probe = undefined }
  observe(version:number, now:number, position:number) {
    const p = this.probe
    if (!p) return
    const elapsed = now - p.time
    if (p.version !== version || elapsed > 4200) return this.cancel()
    if (elapsed < (p.kind === "seek" ? 1100 : 460)) return
    const delay = elapsed - 1000 * (position - p.requested)
    if (!Number.isFinite(delay) || delay < 0 || delay > (p.kind === 'seek' ? 350 : 950)) return this.cancel()
    p.samples.push(delay)
    if (p.samples.length < 4) return
    this.cancel()
    const a = p.samples.sort((x,y)=>x-y)
    if (a[3]-a[0] > 45) return
    this.history[p.kind] = [...this.history[p.kind].slice(-4), Math.round((a[1]+a[2])/2)]
    try { localStorage.setItem(key,JSON.stringify({...this.history,updated:Date.now()})) } catch {}
  }
}

// A proxy for the default output only. Do not add baseLatency or Web Audio
// render-queue depth: the iframe does not run through our AudioContext.
export class OutputEstimate {
  private readings: number[] = []
  private stable: number | null = null

  read(ms: number | null) {
    if (ms == null || !Number.isFinite(ms) || ms < 1 || ms > 100) {
      this.readings = []
      return this.stable = null
    }
    // Chrome can alternate between adjacent hardware buffer sizes (e.g.
    // 40/48 ms). Hold a lock across that jitter, but drop it on route jumps.
    if (this.stable != null && Math.abs(ms - this.stable) > 12) {
      this.stable = null
      this.readings = []
    }
    this.readings.push(ms)
    this.readings = this.readings.slice(-5)
    if (this.readings.length < 5) return null
    const a = [...this.readings].sort((a,b) => a-b)
    if (a[4]-a[0] > 10) return this.stable = null
    const center = Math.round((a[1]+a[2]+a[3])/3)
    if (this.stable == null || Math.abs(center-this.stable) > 8) this.stable = center
    return this.stable
  }
}

// The player can notify us well after the speed change. Bound the whole
// command from issue time, not from notification delivery.
export function pulseBudget(issued: number, duration: number, now: number) {
  return Math.max(0, Math.min(duration, issued + duration + 18 - now))
}

export class RatePulse {
  private samples:number[] = []
  private next = 0
  private startupAttempts = 0
  // Initial prior from paired Chrome trials. Re-estimate from settled progress
  // in media milliseconds, so an overshoot also informs the opposite direction.
  private switchLossMs = 20
  private brakeUntil = 0
  private reverseUntil = 0
  private previous = 0
  private firstReference = -Infinity
  private trial?: { at:number; error:number; rate:number; duration:number; after:number[] }
  private penalties = new Map<number,number>()
  private failures = 0

  reset(){
    this.samples = []
    this.trial = undefined
  }

  restart(){
    this.reset()
    this.next = 0
    this.startupAttempts = 0
    this.brakeUntil = this.reverseUntil = this.previous = 0
    this.failures = 0
    this.penalties.clear()
  }

  // Compare settled progress with the theoretical time gained at the requested
  // rate. Some iframe players lose time switching rates, especially on speed-up.
  braking(now:number) { return now < this.brakeUntil }

  private evaluate(now:number, errorMs:number) {
    const trial = this.trial
    if (!trial || now - trial.at < 620) return
    if (now - trial.at > 4000) {
      this.trial = undefined
      return
    }
    trial.after.push(errorMs)
    if (trial.after.length < 4) return
    this.trial = undefined
    const a = trial.after.sort((x,y)=>x-y)
    if (a[3]-a[0] > 22) return
    const after = (a[1]+a[2])/2
    const reversed = Math.sign(after) !== Math.sign(trial.error)
    if (Math.abs(after) > Math.abs(trial.error) + 16 ||
        (reversed && Math.abs(after) > Math.max(25, Math.abs(trial.error)*0.6))) {
      this.brakeUntil = now + 12000
      this.next = this.brakeUntil
      this.penalties.delete(trial.rate)
      return
    }
    const lost = trial.duration - (after-trial.error)/(trial.rate-1)
    this.penalties.set(trial.rate, Math.max(-80, Math.min(140, lost)))
    const lossMs = lost * (trial.rate-1)
    if (Math.abs(lossMs) <= 45) this.switchLossMs = Math.max(0, Math.min(28, lossMs))
    this.failures = Math.abs(after) > Math.abs(trial.error)-6 ? this.failures+1 : 0
    if (this.failures >= 2) {
      this.next = now + 45000
      this.failures = 0
    }
  }

  plan(now:number, errorMs:number, rates:number[], fine = false, startupReference?:number){
    if (!Number.isFinite(errorMs)) { this.reset(); return }
    this.evaluate(now,errorMs)
    if (now < this.next || this.trial || Math.abs(errorMs)<(fine ? 8 : 24) || Math.abs(errorMs)>=170 ||
        (now < this.reverseUntil && Math.sign(errorMs) !== this.previous && Math.abs(errorMs) < 35)) {
      this.samples = []
      return
    }
    const startup = startupReference != null && this.startupAttempts < 2
    if (startup && !this.samples.length) this.firstReference = startupReference
    this.samples.push(errorMs)
    this.samples = this.samples.slice(-9)
    const small = Math.abs(errorMs) < 24
    const n = startup ? (small ? 5 : 4) : (small ? 9 : 5)
    if (this.samples.length < n || (startup && startupReference <= this.firstReference)) return
    const a = this.samples.slice(-n).sort((x,y)=>x-y)
    if (a[n-1]-a[0] > (small ? 9 : 22)) return
    const midpoint = a[Math.floor(n/2)]
    // Gate on the median, not on the noisiest individual observation.
    if (small && Math.abs(midpoint) < (startup ? 12 : 14)) return
    // Switching itself costs time. Slowing down for tiny positive errors
    // can jump straight past the target.
    if (fine && midpoint > 0 && midpoint < this.switchLossMs + 2) return
    const rate = rates.filter(r => r >= 0.75 && r <= 1.25 && (1-r)*midpoint>0)
      .sort((x,y)=>Math.abs(x-1)-Math.abs(y-1))[0]
    if (!rate) return
    if (startup) this.startupAttempts++
    this.previous = Math.sign(midpoint)
    this.reverseUntil = now + 5000
    this.next = now + (startup && this.startupAttempts < 2 ? 1150 : 6000)
    this.samples = []
    const penalty = this.penalties.get(rate) ?? 0
    const idealMs = startup || fine
      ? ((startup ? 1 : 0.8)*midpoint - this.switchLossMs)/(1-rate)
      : 0.68*Math.abs(midpoint/(1-rate)) + penalty
    const duration = Math.max(40, Math.min(startup ? 320 : 280, Math.round(idealMs)))
    this.trial = {at:now,error:midpoint,rate,duration,after:[]}
    return {rate, duration}
  }
}
