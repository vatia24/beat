type Kind = 'start' | 'resume' | 'seek'
type Probe = {kind:Kind; version:number; time:number; requested:number; samples:number[]}
const key = 'beatroom.yt.latency.v1'

// Estimate the settled media offset from a command, not event dispatch latency.
export class YouTubeTiming {
  private history: Record<Kind, number[]> = { start: [], resume: [], seek: [] }
  private probe?: Probe
  constructor(){
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}')
      if (Date.now() - saved.updated < 86400000) {
        for (const kind of ['start','resume','seek'] as const) {
          const values = saved[kind]
          if (Array.isArray(values)) this.history[kind] = values.filter(v =>
            Number.isFinite(v) && v >= 0 && v <= (kind === 'seek' ? 350 : 950)).slice(-5)
        }
      }
    } catch { /* Private browsing may disable storage. */ }
  }

  lead(kind: Kind) {
    const a = [...this.history[kind]].sort((a,b)=>a-b)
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
    if (elapsed < 1100) return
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

export class RatePulse {
  private samples:number[] = []
  private next = 0
  reset(){ this.samples = [] }
  plan(now:number, errorMs:number, rates:number[]){
    if (!Number.isFinite(errorMs) || now < this.next || Math.abs(errorMs)<24 || Math.abs(errorMs)>=120) {
      this.reset()
      return
    }
    this.samples.push(errorMs)
    if (this.samples.length < 5) return
    const a = this.samples.slice(-5).sort((x,y)=>x-y)
    this.samples = this.samples.slice(-4)
    if (a[4]-a[0] > 22) return
    const rate = rates.filter(r => r >= 0.75 && r <= 1.25 && (1-r)*a[2]>0)
      .sort((x,y)=>Math.abs(x-1)-Math.abs(y-1))[0]
    if (!rate) return
    this.next = now + 8000
    this.reset()
    return {rate, duration:Math.min(280, Math.round(0.68*Math.abs(a[2]/(1-rate))))}
  }
}
