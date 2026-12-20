type Kind = 'join' | 'scheduled' | 'tap' | 'warm' | 'start' | 'resume' | 'seek'
type Probe = {kind:Kind; version:number; time:number; requested:number; samples:number[]}
const key = 'beatroom.yt.latency.v1'

// Estimate the settled media offset from a command, not event dispatch latency.
export class YouTubeTiming {
  private history: Record<Kind, number[]> = { join: [], scheduled: [], tap: [], warm: [], start: [], resume: [], seek: [] }
  private probe?: Probe
  constructor(){
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}')
      if (Date.now() - saved.updated < 86400000) {
        for (const kind of ['join','scheduled','tap','warm','start','resume','seek'] as const) {
          const values = saved[kind]
          if (Array.isArray(values)) this.history[kind] = values.filter(v =>
            Number.isFinite(v) && v >= 0 && v <= (kind === 'seek' ? 350 : 950)).slice(-5)
        }
      }
    } catch { /* Private browsing may disable storage. */ }
  }

  lead(kind: Kind): number {
    const a = [...this.history[kind]].sort((a,b)=>a-b)
    // The initial seek on a cold, late-joining iframe includes network startup.
    // Learn it independently from seeks within an already buffered player.
    if (kind === 'join') {
      if (!a.length) return Math.min(600, this.lead('start'))
      return Math.max(90, Math.min(850, a[Math.floor(a.length / 2)]))
    }
    if (kind === 'scheduled') {
      return a.length ? Math.max(30,Math.min(230,a[Math.floor(a.length/2)])) : 82
    }
    if (kind === 'warm' || kind === 'tap') {
      // A paused, buffered player has a different launch path. Limit the
      // influence of outliers and don't train cold starts on a warm resume.
      const prior = kind === "tap" ? 110 : 95
      if (!a.length) return prior
      if (a.length < 3) {
        const delta = a.reduce((sum,v)=>sum+v,0)/a.length - prior
        return prior + Math.round(Math.max(-18, Math.min(18, delta * a.length / 3)))
      }
      return Math.max(60, Math.min(150, a[Math.floor(a.length/2)]))
    }
    if (!a.length) return kind === 'start' ? 500 : kind === 'resume' ? 250 : 90
    return (a[Math.floor(a.length/2)] + a[Math.floor((a.length-1)/2)]) / 2
  }

  // A small seek is worthwhile only on a device with repeatable latency.
  precisionSeek() {
    const a = this.history.seek.slice(-3)
    return a.length === 3 && Math.max(...a) - Math.min(...a) <= 9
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
    if (elapsed < (p.kind === "seek" ? 650 : 410)) return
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
    if (ms == null || !Number.isFinite(ms) || ms < 1 || ms > 1000) {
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
    // Require a longer window for large estimates before advancing a player.
    const count = this.readings.some(value => value > 100) ? 9 : 5
    this.readings = this.readings.slice(-9)
    if (this.readings.length < count) return null
    const a = this.readings.slice(-count).sort((a,b) => a-b)
    if (a[count-1]-a[0] > 12) return this.stable = null
    const center = Math.round(a.slice(1,-1).reduce((sum,n)=>sum+n,0)/(count-2))
    if (this.stable == null || Math.abs(center-this.stable) > 8) this.stable = center
    return this.stable
  }
}

// Keep the startup distribution separate from the most recent steady playback.
export class SyncWindow {
  version = -1
  private last = -Infinity
  private longest = 0
  private buckets: number[][] = [[], []]
  private labels = ['—','—']

  record(version:number, elapsed:number, error:number) {
    if (!Number.isFinite(error) || !Number.isFinite(elapsed) || elapsed < 0 || version < this.version) return
    if (version !== this.version) {
      this.version = version
      this.buckets = [[], []]
      this.labels = ['—','—']
      this.last = -Infinity
      this.longest = 0
    }
    if (elapsed <= this.last) return
    if (Number.isFinite(this.last)) this.longest = Math.max(this.longest, elapsed - this.last)
    this.last = elapsed
    const index = elapsed < 5000 ? 0 : 1
    const bucket = this.buckets[index]
    bucket.push(Math.abs(error))
    if (bucket.length > 600) bucket.shift()
    const ordered = [...bucket].sort((a,b)=>a-b)
    this.labels[index] = ordered[Math.ceil(.95*ordered.length)-1] + ' ms (n=' + ordered.length + ')'
  }

  read(elapsed:number) {
    return {start:this.labels[0], steady:this.labels[1],
      gap:Number.isFinite(this.last) ? Math.round(Math.max(this.longest,elapsed-this.last)) : 0}
  }
}
