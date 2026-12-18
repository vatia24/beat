// Only compare positions projected onto the same room clock. A single delayed
// iframe update, a buffering gap or one stale group reply must never trigger a seek.
export class YouTubeAutoSync {
  private readings: { at: number; error: number; referenceAt: number }[] = []
  private plateau: { at: number; ms: number; ref: number }[] = []
  private attempted?: string | number
  private lastFine = -Infinity
  private quietUntil = -Infinity
  private finePause = false
  get usedFinePause() { return this.finePause }
  attemptedFor(track: string | number) { return this.attempted === track }

  // Keep this budget across player resets, room pause/resume and manual sync.
  interrupted(at: number) {
    this.plateau = []
    this.quietUntil = at + 12000
  }

  private stable(at: number, ref: number, error: number, track: string | number, precise: boolean) {
    const ms = Math.round(error * 1000)
    if (this.attemptedFor(track) || at < this.quietUntil || at - this.lastFine < 60000 ||
        Math.abs(ms) < 9 || Math.abs(ms) > 27) {
      this.plateau = []
      return false
    }
    const last = this.plateau.at(-1)
    if (last && (at - last.at > 900 || ref < last.ref || ref - last.ref > 900 ||
        Math.sign(ms) !== Math.sign(last.ms))) this.plateau = []
    if (this.plateau.at(-1)?.ref === ref) return false
    const span = precise ? 3500 : 4500
    this.plateau.push({ at, ms, ref })
    this.plateau = this.plateau.filter(p => at - p.at <= span + 650)
    const first = this.plateau[0]
    if (this.plateau.length < 10 || at - first.at < span || ref - first.ref < span - 500) return false
    const values = this.plateau.map(p => Math.abs(p.ms)).sort((a,b) => a-b)
    const mid = Math.floor(values.length / 2)
    const median = (values[mid] + values[Math.floor((values.length-1)/2)]) / 2
    // Discard one outlier at either end of the window.
    return median >= 15 && median <= 20 && values[values.length-2] - values[1] <= 8 &&
      Math.abs(Math.abs(ms) - median) <= 3
  }

  private nextSeek = -Infinity
  private version = -1
  private seeks = 0
  private lastLead = 0
  private scheduled = false
  get usePause() { return this.scheduled }
  private lastSeek = -Infinity
  private lockedAt: number | null = null
  private previousError = Infinity
  private heldOffset: number | null = null

  get holding() { return this.heldOffset !== null }

  restart() {
    this.reset()
    this.nextSeek = this.lastSeek = -Infinity
    this.lockedAt = null
    this.previousError = Infinity
    this.heldOffset = null
    this.scheduled = false
    this.seeks = 0
  }

  reset() { this.plateau = []; this.readings = []; this.lockedAt = null }

  sample(at: number, target: number, position: number, duration: number,
         version = 0, referenceAt = at, threshold = 0.12, startup = false, leadSec = 0, scheduledLead?: number,
         track?: string | number, buffered = false, groupMs?: number): number | null {
    if (version !== this.version) {
      this.version = version
      this.restart()
    }
    const error = position - target
    if (!Number.isFinite(error) || target < 0 || (duration > 0 && target >= duration - 2)) {
      this.reset()
      return null
    }
    const magnitude = Math.abs(error)
    this.finePause = false
    if (track != null && scheduledLead != null) {
      const measured = groupMs == null ? error : groupMs / 1000
      if (buffered && duration > target + 6 && this.stable(at,referenceAt,measured,track,threshold < .025) &&
          Math.abs(error - measured) <= .008 && magnitude >= .012 && magnitude < .025) {
        this.restart()
        this.lastFine = at
        this.attempted = track
        this.scheduled = this.finePause = true
        this.nextSeek = at + 1000
        return target + scheduledLead
      }
      if (!buffered || duration <= target + 6) this.plateau = []
      // Avoid chasing a small residual with another disruptive seek.
      if (magnitude < .025 || (at - this.lastFine < 15000 && magnitude < .050)) {
        this.readings = []
        if (magnitude < .012) {
          this.lockedAt ??= at
          if (at - this.lockedAt >= 550 && this.plateau.length === 0) this.restart()
        } else this.lockedAt = null
        return null
      }
    }
    // Re-arm only after sustained agreement, or a new major interruption.
    if (magnitude <= Math.min(0.018,threshold*0.6)) {
      this.lockedAt ??= at
      if (at-this.lockedAt >= 550) this.restart()
      this.readings = []
      return null
    }
    this.lockedAt = null
    if (magnitude > Math.max(0.5, this.previousError+0.3) && at-this.lastSeek > 3000) this.restart()
    let retry = this.seeks === 1 && at - this.lastSeek < 6000
    // Test the band on the window median. A single reading near the
    // boundary should not delay an otherwise stable decision by seconds.
    const band = retry ? Math.min(0.020, threshold) : threshold
    if (at < this.nextSeek || magnitude < band - 0.009) {
      this.reset()
      return null
    }
    const last = this.readings.at(-1)
    if (last && (at - last.at > 850 || Math.sign(error) !== Math.sign(last.error))) this.reset()
    this.readings.push({ at, error, referenceAt })
    const fine = magnitude < 0.030
    const urgent = magnitude >= 0.075
    this.readings = this.readings.slice(fine ? -14 : startup ? -8 : -5)
    const span = fine ? 580 : urgent ? (startup ? 145 : 400) : startup ? 245 : 620
    if (this.readings.length < (fine ? 5 : 4) || at - this.readings[0].at < span ||
        referenceAt <= this.readings[0].referenceAt) return null
    if (fine && new Set(this.readings.map(r=>r.referenceAt)).size < 3) return null
    const errors = this.readings.map(r => r.error)
    if (Math.max(...errors) - Math.min(...errors) > (fine ? 0.010 : magnitude < 0.15 ? 0.022 : 0.060)) return null
    errors.sort((a,b)=>a-b)
    const residual = (errors[Math.floor((errors.length-1)/2)] + errors[Math.floor(errors.length/2)])/2
    // Reconstruct the previous seek's latency from the settled residual.
    // Don't add this bias to the separately learned timing estimate twice.
    if (Math.abs(residual) < band) return null
    // Two attempts per stable offset. Do not keep disturbing the same
    // playback, but recover if a new interruption changes that offset.
    if (this.seeks >= 2) {
      this.heldOffset ??= residual
      if (Math.abs(residual - this.heldOffset) > 0.075 && at - this.lastSeek > 4000) this.restart()
      return null
    }
    if (retry && Math.abs(residual) > this.previousError + 0.1 && at-this.lastSeek >= 2000) {
      // A distinct interruption after a small adjustment. Give it the
      // remaining command without learning an unrelated latency from it.
      retry = false
    }
    const improved = Math.abs(residual) < this.previousError - 0.005
    if (retry && !improved) {
      this.nextSeek = this.lastSeek + (Math.abs(residual) > this.previousError + 0.1 ? 2000 : 8000)
      this.reset()
      return null
    }
    if (!retry) this.scheduled = scheduledLead != null && Math.abs(residual) >= 0.075
    const lead = retry && Math.abs(residual) <= 0.25
      ? Math.max(0, Math.min(0.45, this.lastLead - residual)) : this.scheduled ? scheduledLead ?? leadSec : leadSec
    this.lastLead = lead
    this.previousError = Math.abs(residual)
    this.interrupted(at)
    this.lastSeek = at
    this.seeks++
    // Don't continue a failed sequence on a timer. Re-arm on stable
    // agreement, a distinct interruption or an explicit user reset.
    this.nextSeek = at + 850
    this.reset()
    return target + lead
  }
}
