// Reuse the context unlocked by a user gesture across track changes in this room.
let output: AudioContext | undefined
export function roomAudio() {
  if (!output || output.state === 'closed') output = new AudioContext({latencyHint:'interactive'})
  return output
}
export function audioUnlocked() { return output?.state === 'running' }
export function closeRoomAudio() {
  void output?.close().catch(()=>{})
  output = undefined
}
