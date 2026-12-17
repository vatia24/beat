import OpusScript from 'opusscript'

// Continuous 20 ms Opus frames. A segment carries 80 ms of decoder history
// and one packet of lookahead so a late join can trim the codec delay exactly.
export function opusSegments() {
  const encoder = new OpusScript(48000, 2, OpusScript.Application.AUDIO)
  encoder.setBitrate(160000)
  encoder.encoderCTL(4010, 5) // OPUS_SET_COMPLEXITY
  let history = []
  let pending = null

  function pack(next) {
    const header = Buffer.alloc(4)
    header.writeUInt16LE(pending.frames, 0)
    header.writeUInt16LE(history.length * 960 + 312, 2)
    const parts = [header]
    for (const packet of [...history, ...pending.packets, next]) {
      const size = Buffer.alloc(2)
      size.writeUInt16LE(packet.length)
      parts.push(size, packet)
    }
    history = pending.packets.slice(-4)
    return Buffer.concat(parts)
  }

  return {
    push(pcm) {
      const packets = []
      for (let at = 0; at < pcm.length; at += 3840) {
        let frame = pcm.subarray(at, at + 3840)
        if (frame.length < 3840) {
          const padded = Buffer.alloc(3840)
          frame.copy(padded)
          frame = padded
        }
        packets.push(encoder.encode(frame, 960))
      }
      const previous = pending && pack(packets[0])
      pending = { frames: pcm.length / 4, packets }
      return previous
    },
    finish() {
      return pending && pack(encoder.encode(Buffer.alloc(3840), 960))
    },
    close() { encoder.delete() },
  }
}
