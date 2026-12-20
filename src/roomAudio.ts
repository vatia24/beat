import { BrowserLatency } from './file-clock'
const latency = new BrowserLatency()
const listeners = new Set<() => void>()
function invalidate() {
  latency.reset()
  for (const listener of listeners) listener()
}
export function watchOutput(listener: () => void) {
  listeners.add(listener)
  navigator.mediaDevices?.addEventListener?.('devicechange', invalidate)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) navigator.mediaDevices?.removeEventListener?.('devicechange', invalidate)
  }
}

// Reuse the context unlocked by a user gesture across track changes in this room.
let output: AudioContext | undefined
export function roomAudio() {
  if (!output || output.state === 'closed') {
    latency.reset()
    output = new AudioContext({latencyHint:'interactive'})
    output.addEventListener('sinkchange', invalidate)
    output.addEventListener('statechange', invalidate)
  }
  return output
}
// Called directly from the existing Play / Join gesture. Never block the iframe.
export function enableOutputEstimate() {
  try { void roomAudio().resume().catch(() => {}) } catch { /* Unsupported Web Audio. */ }
}

export function outputDelayMs() {
  if (output?.state !== 'running') return null
  const seconds = latency.read(output, performance.now())
  return seconds == null ? null : seconds * 1000
}
export const latencySource = () => latency.source

export function audioUnlocked() { return output?.state === 'running' }
export function closeRoomAudio() {
  output?.removeEventListener('sinkchange', invalidate)
  output?.removeEventListener('statechange', invalidate)
  latency.reset()
  void output?.close().catch(()=>{})
  output = undefined
}
