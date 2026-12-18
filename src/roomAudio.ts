// Reuse the context unlocked by a user gesture across track changes in this room.
let output: AudioContext | undefined
export function roomAudio() {
  if (!output || output.state === 'closed') output = new AudioContext({latencyHint:'interactive'})
  return output
}
// Called directly from the existing Play / Join gesture. Never block the iframe.
export function enableOutputEstimate() {
  try { void roomAudio().resume().catch(() => {}) } catch { /* Unsupported Web Audio. */ }
}

export function outputDelayMs() {
  if (output?.state !== 'running') return null
  return output.outputLatency * 1000
}

export function audioUnlocked() { return output?.state === 'running' }
export function closeRoomAudio() {
  void output?.close().catch(()=>{})
  output = undefined
}
