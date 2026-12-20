// Only compare positions projected onto the same room clock. A single delayed
// iframe update, a buffering gap or one stale group reply must never trigger a seek.
export class YouTubeAutoSync {
  private readings: { at: number; error: number; referenceAt: number }[] = []
  private plateau: { at: number; ms: number; ref: number }[] = []
  private fineAttempts = 0
  private lastFine = -Infinity
  private track?: string | number
  get refinements() { return this.fineAttempts }
  private quietUntil = -Infinity
  private finePause = false
  get usedFinePause() { return this.finePause }


  // Keep this budget across player resets, room pause/resume and manual sync.
  interrupted(at: number) {
    this.plateau = []
    this.quietUntil = at + 4500
  }

  private stable(at: number, ref: number, error: number, precise: boolean, startup: boolean) {
    const ms = Math.round(error * 1000)
    if (at < this.quietUntil || !Number.isFinite(ms) ||
        Math.abs(ms) < 1 || Math.abs(ms) > 34) {
      this.plateau = []
      return false
    }
    const last = this.plateau.at(-1)
    if (last && (at - last.at > 900 || ref < last.ref || ref - last.ref > 900 ||
        Math.sign(ms) !== Math.sign(last.ms))) this.plateau = []
    if (this.plateau.at(-1)?.ref === ref) return false
    // Only shorten the initial window for an audible, repeatable bias.
    // Count independent observations, adapting to the actual peer update cadence.
    const early = startup && this.fineAttempts === 0 && Math.abs(ms) >= 12
    const span = early ? 1700 : precise ? 3500 : 4500
    this.plateau.push({ at, ms, ref })
    this.plateau = this.plateau.filter(p => at - p.at <= span + 900)
    const first = this.plateau[0]
    if (this.plateau.length < 5 || at - first.at < span || ref - first.ref < span - 500) return false
    const gaps = this.plateau.slice(1).map((p,i)=>p.ref-this.plateau[i].ref).sort((a,b)=>a-b)
    const cadence = Math.max(1,gaps[Math.floor(gaps.length/2)])
    const required = Math.max(5, Math.min(10, Math.floor(span/cadence)+1))
    if (this.plateau.length < required) return false
    const values = this.plateau.map(p => Math.abs(p.ms)).sort((a,b) => a-b)
    const mid = Math.floor(values.length / 2)
    const median = (values[mid] + values[Math.floor((values.length-1)/2)]) / 2
    // Near the target, reject jitter and allow more time between pauses.
    const spread = values[values.length-2] - values[1]
    const interval = median < 12 ? 30000 : 12000
    const cooldown = Math.min(60000, interval * 2 ** Math.max(0,Math.min(3,this.fineAttempts-1)))
    return median > 5 && median <= 26 && (!early || median >= 12) && spread <= Math.min(early ? 6 : 8,median) &&
      Math.abs(Math.abs(ms) - median) <= 4 && at - this.lastFine >= cooldown
  }

  private waiting = false
  private version = -1
  private seeks = 0
  private lastLead = 0
  private scheduled = false
  get usePause() { return this.scheduled }
  private lastSeek = -Infinity
  private lockedAt: number | null = null
  private previousError = Infinity
  get holding() { return this.waiting }

  restart() {
    this.reset()
    this.lastSeek = -Infinity
    this.lockedAt = null
    this.previousError = Infinity
    this.waiting = false
    this.scheduled = false
    this.seeks = 0
  }

  reset() { this.plateau = []; this.readings = []; this.lockedAt = null }

  sample(at: number, target: number, position: number, duration: number,
         version = 0, referenceAt = at, threshold = 0.12, startup = false, leadSec = 0, scheduledLead?: number,
         track?: string | number, buffered = false, groupMs?: number): number | null {
    if (track !== this.track) {
      this.track = track
      this.fineAttempts = 0
      this.restart()
    }
    if (version !== this.version) {
      this.version = version
      this.restart()
    }
    const error = position - target
    if (!Number.isFinite(error) || !Number.isFinite(referenceAt) || target < 0 || (duration > 0 && target >= duration - 2)) {
      this.reset()
      return null
    }
    const magnitude = Math.abs(error)
    this.finePause = this.waiting = false
    if (track != null && scheduledLead != null) {
      const measured = groupMs == null ? error : groupMs / 1000
      if (buffered && duration > target + 6 && this.stable(at,referenceAt,measured,threshold < .025,startup) &&
          Math.abs(error - measured) <= .008 && Math.sign(error) === Math.sign(measured) &&
          magnitude > .005 + 1e-9 && magnitude < .030) {
        this.fineAttempts++
        this.lastFine = at
        return this.command(at,target,measured,scheduledLead,true,true)
      }
      if (!buffered || duration <= target + 6) this.plateau = []
      if (magnitude < .020) {
        this.readings = []
        if (magnitude <= .005 && Math.abs(measured) <= .005) {
          this.lockedAt ??= at
          if (at - this.lockedAt >= 900) this.restart()
        } else this.lockedAt = null
        return null
      }
    }
    // Re-arm after sustained agreement.
    if (magnitude <= Math.min(0.018,threshold*0.6)) {
      this.lockedAt ??= at
      if (at-this.lockedAt >= 550) this.restart()
      this.readings = []
      return null
    }
    this.lockedAt = null
    const band = track == null ? threshold : .025
    if (magnitude < band - .009) {
      this.readings = []
      return null
    }
    const last = this.readings.at(-1)
    if (last && (at - last.at > 850 || Math.sign(error) !== Math.sign(last.error))) this.reset()
    this.readings.push({ at, error, referenceAt })
    const fine = magnitude < 0.030
    const urgent = magnitude >= 0.075
    this.readings = this.readings.filter(r => at - r.at <= 2100).slice(fine ? -16 : startup ? -10 : -15)
    const span = fine ? 580 : urgent ? (startup ? 145 : 400) : startup ? 245 : 620
    if (this.readings.length < (fine ? 5 : 4) || at - this.readings[0].at < span ||
        referenceAt <= this.readings[0].referenceAt) return null
    if (fine && new Set(this.readings.map(r=>r.referenceAt)).size < 3) return null
    const errors = this.readings.map(r => r.error).sort((a,b)=>a-b)
    if (errors.length >= 8) { errors.shift(); errors.pop() }
    if (Math.max(...errors) - Math.min(...errors) > (fine ? 0.010 : magnitude < 0.15 ? 0.022 : 0.060)) return null
    const residual = (errors[Math.floor((errors.length-1)/2)] + errors[Math.floor(errors.length/2)])/2
    const size = Math.abs(residual)
    if (size + 1e-9 < band || magnitude < band - .004) return null
    // Back off on repeated misses without permanently disabling correction.
    const improved = size < this.previousError - .005
    const urgentChange = size > this.previousError + .1
    const base = size >= .075 ? 2500 : 5500
    const interval = urgentChange ? 1500 : improved && this.seeks === 1 ? 850 :
      Math.min(size >= .075 ? 12000 : 30000, base * 2 ** Math.min(3,this.seeks-1))
    if (at - this.lastSeek < interval) {
      this.waiting = true
      return null
    }
    const pause = scheduledLead != null && (size >= .075 || (this.seeks >= 2 && buffered))
    return this.command(at,target,residual,pause ? scheduledLead : leadSec,pause,false)
  }

  private command(at:number,target:number,residual:number,baseline:number,pause:boolean,fine:boolean) {
    // Blend a prediction from the last result with the device's learned latency.
    // Different seek paths have distinct latency. Never mix their feedback.
    const size = Math.abs(residual)
    const related = this.seeks > 0 && pause === this.scheduled && at-this.lastSeek < 65000 &&
      size < .25 && size <= this.previousError + .075
    const estimate = this.lastLead - residual
    const limit = fine ? .012 : .055
    const adjustment = related ? Math.max(-limit, Math.min(limit,(estimate-baseline)*.65)) : 0
    const lead = Math.max(0,Math.min(.45,baseline + adjustment))
    this.seeks = size < this.previousError * .6 || size > this.previousError + .1 ? 1 : this.seeks + 1
    this.scheduled = pause
    this.finePause = fine
    this.lastLead = lead
    this.previousError = size
    this.interrupted(at)
    this.lastSeek = at
    this.reset()
    return target + lead
  }
}
