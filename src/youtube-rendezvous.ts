// A paused iframe can be positioned in advance. The play command itself
// takes time; destination already includes the estimated command latency.
export class ScheduledSeek {
  private sought = false
  readonly playAt: number
  readonly position: number

  constructor(readonly version: number, serverNow: number, readonly started: number,
              destination: number, waitMs = 260) {
    this.playAt = serverNow + waitMs
    this.position = destination + waitMs / 1000
  }

  step(serverNow: number | null, local: number, state: number, actual: number) {
    const elapsed = local - this.started
    const remaining = serverNow == null ? 0 : this.playAt - serverNow
    if (!this.sought && state === 2 && remaining > 75 && elapsed < 400) {
      this.sought = true
      return { kind:'seek', position:this.position } as const
    }
    const landing = (actual - this.position)*1000
    const valid = this.sought && state === 2 && Number.isFinite(landing) && Math.abs(landing) <= 35
    const wait = remaining + (valid ? landing : 0)
    if (wait > 0 && elapsed < 420)
      return { kind:'wait', ms:Math.max(1, Math.min(this.sought ? 24 : 8, Math.ceil(wait))) } as const
    if (valid && wait >= -35 && serverNow != null)
      return { kind:'play', position:actual } as const
    // Missed deadline, slow pause or keyframe mismatch: do not wait in silence.
    return { kind:'fallback' } as const
  }
}
