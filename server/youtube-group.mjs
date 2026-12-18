function median(points, select = p => p.youtube.offset) {
  const values = points.map(select).sort((a,b) => a-b)
  const n = values.length
  return n ? (values[Math.floor((n-1)/2)] + values[Math.floor(n/2)]) / 2 : null
}

export function youtubeGroup(room, socket, msg, now) {
  const s = room.state
  if (!s.videoId || !s.playing || msg.version !== s.version || msg.videoId !== s.videoId) return
  const { at, position } = msg
  const outputMs = Number.isInteger(msg.outputMs) && msg.outputMs >= 1 && msg.outputMs <= 100
    ? msg.outputMs : null
  // During countdown only the host is a reference. No invented playhead samples.
  if (position === null && now < s.anchorServerMs) {
    if (now - (socket.lastPrepareAt ?? -Infinity) < 150) return
    socket.lastPrepareAt = now
    socket.youtubePrepare = { version:s.version, outputMs }
    const host = [...room.members].find(p => room.sockets.get(p)?.role === 'host')
    const ref = host?.youtubePrepare
    if (host === socket || ref?.version !== s.version || outputMs == null) return
    return { type:'youtubePrepare', version:s.version, outputMs,
      shiftMs:ref.outputMs == null ? 0 : Math.max(-60, Math.min(60,outputMs-ref.outputMs)) }
  }
  const age = now - s.anchorServerMs
  const interval = age < 1500 ? 75 : age < 6000 ? 145 : 220
  if (now - (socket.lastYoutubeAt ?? -Infinity) < interval) return
  socket.lastYoutubeAt = now
  if (!Number.isFinite(at) || now - at > 1500 || at - now > 250 || at < s.anchorServerMs ||
      !Number.isFinite(position) || position < 0) return
  // Compare signed offsets at each client's measurement time, never receipt time.
  const trim = msg.trimMs ?? 0
  if (!Number.isFinite(trim) || Math.abs(trim)>1000) return
  // Compare estimated output positions so automatic sync preserves local adjustments.
  const offset = position - trim/1000 - (s.anchorMediaSec + (at - s.anchorServerMs) / 1000)
  // A stalled device can request a reference even if its own sample is unusable.
  const correcting = msg.correcting === true || Math.abs(offset) > 30
  socket.youtube = { version: s.version, offset, at, correcting, outputMs, trim }
  const active = []
  for (const peer of room.members) {
    const point = peer.youtube
    if (point?.version === s.version && !point.correcting && now - point.at <= 1600) active.push(peer)
  }
  const n = active.length
  const peers = active.filter(p => p !== socket)
  // Project each peer onto the receiver's output path. Positive means the
  // receiver must play ahead. Never interpret an unknown delay as zero.
  const shift = p => outputMs == null || p.youtube.outputMs == null ? 0
    : Math.max(-60, Math.min(60, outputMs - p.youtube.outputMs))
  const projected = p => p.youtube.offset + shift(p)/1000
  const center = median(active, projected)
  const peerReference = median(peers, projected)
  const rawPeer = median(peers, p => p.youtube.offset + p.youtube.trim/1000)
  const comparable = peers.filter(p => p.youtube.outputMs != null)
  const outputShiftMs = outputMs == null ? null : median(comparable, shift)
  const peerAt = peers.reduce((time,p)=>Math.max(time,p.youtube.at), -Infinity)
  // With two clients only one should seek. Prefer the host, then first joined.
  const leader = active.find(p => room.sockets.get(p)?.role === 'host') ?? active[0]
  const reference = (n === 2 ? projected(leader) : center) ?? 0
  return { type:'youtubeGroup', version:s.version, at:now, count:n, median:median(active) ?? 0, outputShiftMs,
    rawDeltaMs:rawPeer === null ? null : Math.round((offset + trim/1000 - rawPeer)*1000),
    reference, peerReference, peerAt:peers.length ? peerAt : null,
    deltaMs:peerReference === null ? null : Math.round((offset-peerReference)*1000),
    follow: n > 2 || (n === 2 && socket !== leader) || (correcting && n>0) }
}
