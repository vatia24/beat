// Only compare positions projected onto the same room clock. A single delayed
// iframe update, a buffering gap or one stale group reply must never trigger a seek.
export class YouTubeAutoSync {
  private readings: { at: number; error: number; referenceAt: number }[] = []
  private nextSeek = -Infinity
  private version = -1
  private seeks = 0

  reset() { this.readings = [] }

  sample(at: number, target: number, position: number, duration: number,
         version = 0, referenceAt = at, threshold = 0.12, startup = false): number | null {
    if (version !== this.version) {
      this.version = version
      this.seeks = 0
      this.nextSeek = -Infinity
      this.reset()
    }
    const error = position - target
    if (at < this.nextSeek || !Number.isFinite(error) || target < 0 ||
        Math.abs(error) < threshold || (duration > 0 && target >= duration - 2)) {
      this.reset()
      return null
    }
    const last = this.readings.at(-1)
    if (last && (at - last.at > 850 || Math.sign(error) !== Math.sign(last.error))) this.reset()
    this.readings.push({ at, error, referenceAt })
    this.readings = this.readings.slice(startup ? -8 : -5)
    if (this.readings.length < 4 || at - this.readings[0].at < (startup ? 245 : 950) ||
        referenceAt <= this.readings[0].referenceAt) return null
    const errors = this.readings.map(r => r.error)
    if (Math.max(...errors) - Math.min(...errors) > 0.08) return null
    // Allow one early follow-up, then avoid repeated glitches on a bad source.
    this.nextSeek = at + (this.seeks++ === 0 ? 8000 : 30000)
    this.reset()
    return target
  }
}
