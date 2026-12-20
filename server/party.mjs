import { randomBytes, randomInt } from 'node:crypto'
import { beta } from './access.mjs'

export function newParty() {
  return { repeat: 'off', suggestions: false, voting: false, pending: [], votes: new Map(), forward: new Set() }
}

export function track(song) {
  if (typeof song?.id !== 'string' || !/^yt:[\w-]{11}$/.test(song.id) ||
      typeof song.title !== 'string' || typeof song.artist !== 'string') return null
  return { key: randomBytes(8).toString('hex'), id: song.id, title: song.title.slice(0,160), artist: song.artist.slice(0,100) }
}

// Preserve manual order as a tie-breaker and when voting is switched off.
export function upcoming(room) {
  const { voting, votes, forward } = room.party
  if (!voting) return room.queue
  const score = key => forward.has(key) ? Infinity : votes.get(key)?.size ?? 0
  return [...room.queue].sort((a,b) => score(b.key) - score(a.key))
}

export function queueView(room, socket) {
  const { suggestions, voting, votes, pending } = room.party
  const host = room.sockets.get(socket)?.role === 'host'
  return {
    queue: upcoming(room).map(item => {
      const voters = votes.get(item.key)
      return voters?.size ? { ...item, votes: voters.size, voted: voters.has(socket.participantId) } : item
    }),
    party: { repeat: room.party.repeat, suggestions, voting, pending: pending.filter(p => host || p.by === socket.participantId) },
  }
}

export function forgetTrack(room, key) {
  room.party.votes.delete(key)
  room.party.forward.delete(key)
}

export function forgetVotes(room, socket) {
  let changed = false
  for (const voters of room.party.votes.values()) if (voters.delete(socket.participantId)) changed = true
  return changed
}

export function partyAction(room, socket, msg) {
  const party = room.party
  const author = socket.participantId
  const host = room.sockets.get(socket)?.role === 'host'
  if (msg.op === 'suggest') {
    if (host || !party.suggestions) return 'forbidden'
    const song = track(msg.song)
    if (!song) return 'invalid_video'
    if (party.pending.some(p => p.id === song.id) || room.queue.some(t => t.id === song.id)) return 'duplicate_song'
    if (party.pending.length >= 20 || party.pending.filter(p => p.by === author).length >= 3) return 'suggestion_limit'
    party.pending.push({ ...song, by: author })
    return
  }
  if (msg.op === 'vote') {
    if (!party.voting || typeof msg.enabled !== 'boolean') return 'forbidden'
    if (!room.queue.some(t => t.key === msg.key)) return 'queue_changed'
    const voters = party.votes.get(msg.key) ?? new Set()
    if (msg.enabled) voters.add(author)
    else voters.delete(author)
    party.votes.set(msg.key, voters)
    return
  }
  if (!host) return 'forbidden'
  if (msg.op === 'suggestions' || msg.op === 'voting') {
    if (typeof msg.enabled !== 'boolean') return 'invalid_message'
    party[msg.op] = msg.enabled
    if (!party.voting) party.votes.clear()
    return
  }
  if (msg.op === 'repeat') {
    if (!['off','one','all'].includes(msg.mode)) return 'invalid_message'
    party.repeat = msg.mode
    return
  }
  if (msg.op === 'shuffle') {
    if (party.voting) return 'forbidden'
    party.forward.clear()
    for (let i = room.queue.length - 1; i > 0; i--) {
      const j = randomInt(i + 1)
      ;[room.queue[i], room.queue[j]] = [room.queue[j], room.queue[i]]
    }
    return
  }
  if (msg.op !== 'accept' && msg.op !== 'reject') return 'invalid_message'
  const index = party.pending.findIndex(p => p.key === msg.key)
  if (index < 0) return 'queue_changed'
  if (msg.op === 'accept') {
    if (room.queue.length >= beta.queueLimit) return 'bad_queue'
    room.queue.push(track(party.pending[index]))
  }
  party.pending.splice(index, 1)
}
