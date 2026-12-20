// Same sign convention for countdown and steady state: a slower sink leads.
const differential = (local, peer) => Math.max(-500, Math.min(500, local - peer))

function median(points, select = p => p.youtube.offset) {
  const values = points.map(select).sort((a,b) => a-b)
  const n = values.length
  return n ? (values[Math.floor((n-1)/2)] + values[Math.floor(n/2)]) / 2 : null
}

export function youtubeGroup(room, socket, msg, now) {
  const s = room.state
  if (!s.videoId || !s.playing || msg.version !== s.version || msg.videoId !== s.videoId) return
  const { at, position } = msg
  const outputMs = Number.isInteger(msg.outputMs) && msg.outputMs >= 1 && msg.outputMs <= 1000
    ? msg.outputMs : null
  // During countdown only the host is a reference. No invented playhead samples.
  if (position === null && now < s.anchorServerMs) {
    if (now - (socket.lastPrepareAt ?? -Infinity) < 150) return
    socket.lastPrepareAt = now
    socket.youtubePrepare = { version:s.version, outputMs, at:now, ready:msg.ready }
    const host = [...room.members].find(p => room.sockets.get(p)?.role === 'host')
    const ref = host?.youtubePrepare
    if (host === socket || ref?.version !== s.version || now-ref.at > 1000 || outputMs == null) return
    return { type:'youtubePrepare', version:s.version, outputMs, at:now,
      shiftMs:ref.outputMs == null ? 0 : differential(outputMs,ref.outputMs) }
  }
  // A waiting listener can fetch a recent room position without becoming
  // a clock reference or fabricating a sample before the first play gesture.
  if (position === null) {
    if (now - (socket.lastHintAt ?? -Infinity) < 450) return
    socket.lastHintAt = now
    const peers = [...room.members].filter(p => p !== socket && p.youtube?.version === s.version &&
      !p.youtube.correcting && now - p.youtube.at <= 1000 && Math.abs(p.youtube.offset) < 3)
    if (!peers.length) return
    const {center,shift} = referenceFor(room,peers,now,false)
    if (center == null) return
    return { type:'youtubeJoinHint', version:s.version, at:now, outputMs,
      reference:center+shift({youtube:{outputMs}}), unadjusted:center }
  }
  const age = now - s.anchorServerMs
  const interval = age < 1500 ? 75 : age < 6000 ? 145 : 220
  const prior = socket.youtube?.version === s.version ? socket.youtube : null
  if (!Number.isFinite(at) || now - at > 1500 || at - now > 250 || at < s.anchorServerMs ||
      !Number.isFinite(position) || position < 0 || (prior && at < prior.at)) return
  const trim = msg.trimMs ?? 0
  if (!Number.isFinite(trim) || Math.abs(trim)>1000) return
  // Invalidation is a control transition. Never discard it behind a rate-limited sample.
  if (msg.correcting === true && prior && !prior.correcting) suspendYoutube(room,socket,msg)
  if (prior && now - socket.lastYoutubeAt < interval) return
  socket.lastYoutubeAt = now
  const offset = position - trim/1000 - (s.anchorMediaSec + (at - s.anchorServerMs) / 1000)
  const correcting = msg.correcting === true || Math.abs(offset) > 30
  const jump = prior && Math.abs(prior.offset - offset) > .12
  const interrupted = prior && (prior.correcting || jump || at-prior.at > 1600)
  const probation = interrupted ? now+650 : prior?.probation ?? 0
  const jitter = !prior || interrupted ? 0 : .8*prior.jitter + .2*Math.abs(offset-prior.offset)
  socket.youtube = {version:s.version,offset,at,correcting,outputMs,trim,probation,jitter}
  const active = [...room.members].filter(p=>p.youtube?.version===s.version &&
    !p.youtube.correcting && now-p.youtube.at<=1600)
  const n = active.length
  const peers = active.filter(p=>p!==socket)
  const {pool, leader, normalized, shift, center} = referenceFor(room,active,now)
  const sources = pool.filter(p=>p!==socket)
  const rawPeer = median(peers,p=>p.youtube.offset+p.youtube.trim/1000)
  const outputShiftMs = outputMs == null ? null : median(peers.filter(p=>p.youtube.outputMs!=null),
    p=>Math.round((shift(socket)-shift(p))*1000))
  const reference = center == null ? 0 : center + shift(socket)
  const follow = sources.length>0 && socket!==leader
  // The leader's own zero residual is not evidence that the pair is aligned.
  const pairGapMs = peers.length===1 ? Math.round((normalized(socket)-normalized(peers[0]))*1000) : null
  const peerAt = sources.length ? Math.max(...sources.map(p=>p.youtube.at)) : null
  return {type:'youtubeGroup',version:s.version,at:now,count:n,median:median(active) ?? 0,outputShiftMs,
    rawDeltaMs:rawPeer===null ? null : Math.round((offset+trim/1000-rawPeer)*1000),
    reference, peerReference:peerAt==null ? null : reference, peerAt,
    deltaMs:peerAt==null ? null : Math.round((offset-reference)*1000),pairGapMs,follow}
}

export function suspendYoutube(room,socket,msg) {
  const s=room.state
  if (!s.playing || !s.videoId || msg.version!==s.version || msg.videoId!==s.videoId) return
  if (socket.youtube?.version===s.version) socket.youtube.correcting=true
  if (room.youtubeLeader===socket) room.youtubeLeader=null
}

export function startupExtension(room,now) {
  const s = room.state
  if (!s.playing || !s.videoId || s.anchorMediaSec !== 0 || s.anchorServerMs-now < 1400) return 0
  const preparing = [...room.members].filter(p => {
    const status = p.youtubePrepare
    return status?.version===s.version && now-status.at<=800 && typeof status.ready==='boolean'
  })
  // One bounded grace period for players that opted in. Silent guests never block playback.
  return preparing.length>=2 && preparing.some(p=>!p.youtubePrepare.ready) ? 1100 : 0
}

// Unknown routes can follow but never pull a measured pair toward raw iframe time.
function referenceFor(room,active,now,remember=true) {
  const host = active.find(p=>room.sockets.get(p)?.role==='host')
  const fresh = active.filter(p=>now-p.youtube.at<=900 && now>=p.youtube.probation)
  const stable = fresh.filter(p=>p.youtube.jitter<.035)
  let pool = stable.length ? stable : fresh
  const measured = pool.filter(p=>p.youtube.outputMs!=null)
  if (measured.length>=2) pool=measured
  const base = host?.youtube.outputMs ?? median(pool.filter(p=>p.youtube.outputMs!=null),p=>p.youtube.outputMs)
  const shift = p=>base==null || p.youtube.outputMs==null ? 0 : differential(p.youtube.outputMs,base)/1000
  const normalized = p=>p.youtube.offset-shift(p)
  let leader=null
  if (pool.length===2) {
    // Prefer continuity over authority. A stalled host should follow the healthy peer.
    const [a,b]=pool
    const score = p=>Math.abs(normalized(p)) + p.youtube.jitter*3 + Math.max(0,now-p.youtube.at-500)/1000
    const incumbent = room.leaderVersion===room.state.version && pool.includes(room.youtubeLeader)
      ? room.youtubeLeader : pool.includes(host) ? host : a
    const challenger = incumbent===a ? b : a
    leader = score(incumbent)>score(challenger)+.32 ? challenger : incumbent
    if (remember) { room.youtubeLeader=leader; room.leaderVersion=room.state.version }
  } else if (pool.length===1) {
    leader=pool[0]
    if (remember && (active.length>1 || room.youtubeLeader?.youtube?.correcting)) {
      room.youtubeLeader=leader
      room.leaderVersion=room.state.version
    }
  }
  return {pool,leader,normalized,shift,center:leader ? normalized(leader) : median(pool,normalized)}
}
