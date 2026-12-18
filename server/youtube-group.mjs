function median(points) {
  const values = points.map(p => p.youtube.offset).sort((a,b) => a-b)
  const n = values.length
  return n ? (values[Math.floor((n-1)/2)] + values[Math.floor(n/2)]) / 2 : null
}

export function youtubeGroup(room, socket, msg, now) {
  const s = room.state
  if (!s.videoId || !s.playing || msg.version !== s.version || msg.videoId !== s.videoId ||
      now - (socket.lastYoutubeAt ?? -Infinity) < 450) return
  socket.lastYoutubeAt = now
  const { at, position } = msg
  if (!Number.isFinite(at) || now - at > 1500 || at - now > 250 || at < s.anchorServerMs ||
      !Number.isFinite(position) || position < 0) return
  // Compare signed offsets at each client's measurement time, never receipt time.
  const trim = msg.trimMs ?? 0
  if (!Number.isFinite(trim) || Math.abs(trim)>1000) return
  // Compare estimated output positions so automatic sync preserves local adjustments.
  const offset = position - trim/1000 - (s.anchorMediaSec + (at - s.anchorServerMs) / 1000)
  // A stalled device can request a reference even if its own sample is unusable.
  const correcting = msg.correcting === true || Math.abs(offset) > 30
  socket.youtube = { version: s.version, offset, at, correcting }
  const active = []
  for (const peer of room.members) {
    const point = peer.youtube
    if (point?.version === s.version && !point.correcting && now - point.at <= 1600) active.push(peer)
  }
  const n = active.length
  const center = median(active)
  const peers = active.filter(p => p !== socket)
  const peerReference = median(peers)
  const peerAt = peers.reduce((time,p)=>Math.max(time,p.youtube.at), -Infinity)
  // With two clients only one should seek. Prefer the host, then first joined.
  const leader = active.find(p => room.sockets.get(p)?.role === 'host') ?? active[0]
  const reference = (n === 2 ? leader.youtube.offset : center) ?? 0
  return { type:'youtubeGroup', version:s.version, at:now, count:n, median:center ?? 0,
    reference, peerReference, peerAt:peers.length ? peerAt : null,
    deltaMs:peerReference === null ? null : Math.round((offset-peerReference)*1000),
    follow: n > 2 || (n === 2 && socket !== leader) || (correcting && n>0) }

}
