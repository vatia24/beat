import { OpusDecoder } from 'opus-decoder'

export async function decodeSegment(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  const frames = view.getUint16(0, true)
  const skip = view.getUint16(2, true)
  if (!frames || frames > 24000 || skip > 4152) throw Error('Invalid Opus segment')
  const packets = []
  for (let pos = 4; pos < bytes.byteLength;) {
    const size = view.getUint16(pos, true)
    if (!size || packets.length >= 30) throw Error('Invalid Opus packet')
    packets.push(new Uint8Array(bytes, pos + 2, size))
    pos += size + 2
  }
  const decoder = new OpusDecoder({ channels: 2 })
  await decoder.ready
  try {
    const audio = decoder.decodeFrames(packets)
    if (audio.errors.length || audio.samplesDecoded < skip + frames) throw Error('Incomplete Opus segment')
    return audio.channelData.map(channel => channel.slice(skip, skip + frames))
  } finally {
    decoder.free()
  }
}
