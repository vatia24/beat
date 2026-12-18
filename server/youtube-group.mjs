export function youtubeGroup(room, socket, msg, now) {
  const s = room.state
  if (!s.videoId || !s.playing || msg.version !== s.version || msg.videoId !== s.videoId ||
      now - (socket.lastYoutubeAt ?? -Infinity) < 450) return
  socket.lastYoutubeAt = now
  const { at, position } = msg
  if (!Number.isFinite(at) || now - at > 1500 || at - now > 250 || at < s.anchorServerMs ||
      !Number.isFinite(position) || position < 0) return
  // Compare signed offsets at each client's measurement time, never receipt time.
  const offset = position - (s.anchorMediaSec + (at - s.anchorServerMs) / 1000)
  if (Math.abs(offset) > 30) return
  socket.youtube = { version: s.version, offset, at }
  const active = []
  for (const peer of room.members) {
    const point = peer.youtube
    if (point?.version === s.version && now - point.at <= 2000) active.push(peer)
  }
  const sorted = active.map(p => p.youtube.offset).sort((a,b) => a-b)
  const n = sorted.length
  const median = (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2
  // With two clients only one should seek. Prefer the host, then first joined.
  const leader = active.find(p => room.sockets.get(p)?.role === 'host') ?? active[0]
  const reference = n === 2 ? leader.youtube.offset : median
  return { type:'youtubeGroup', version:s.version, at:now, count:n, median, reference,
    follow: n > 2 || (n === 2 && socket !== leader) }
}
