import { createHash, randomBytes } from 'node:crypto'
import { beta } from './access.mjs'
import { newParty, track } from './party.mjs'

// Bind the public address to a random 256-bit host credential. This lets a
// replacement process check ownership without persisting the credential.
export function roomAddress(token) {
  return createHash('sha256').update('beatroom:v1:' + token).digest('hex').slice(0, 32)
}

export function newRoom(hostToken, at, saved) {
  const id = roomAddress(hostToken)
  const state = { id, version: 0, videoId: null, file: null, playing: false, anchorServerMs: at, anchorMediaSec: 0 }
  const room = { state, queue: [], party: newParty(), hostToken, locked: false, returning: new Map(), members: new Set(),
    readyMembers: new Set(), audio: null, seen: new Set(), emptySince: at, sockets: new Map() }
  if (!saved) return room
  if (typeof saved.locked !== 'boolean' || !Array.isArray(saved.queue) || saved.queue.length > beta.queueLimit ||
      !Number.isSafeInteger(saved.version) || saved.version < 0 || saved.version >= 1e12 ||
      !Number.isFinite(saved.position) || saved.position < 0 || saved.position > 86400 ||
      !Number.isFinite(saved.savedAt) || Math.abs(Date.now() - saved.savedAt) > 6 * 3600000) return null
  room.locked = saved.locked
  state.version = saved.version + 1
  if (saved.videoId !== null) {
    if (typeof saved.videoId !== 'string' || !/^[\w-]{11}$/.test(saved.videoId) ||
        typeof saved.title !== 'string') return null
    state.videoId = saved.videoId
    state.videoTitle = saved.title.slice(0, 160)
    state.videoSequence = state.version
    state.anchorMediaSec = saved.position
  }
  for (const song of saved.queue) {
    const item = track(song)
    if (!item) return null
    room.queue.push(item)
  }
  if (saved.history && state.videoId) {
    if (!Array.isArray(saved.history) || saved.history.length > 20) return null
    state.history = saved.history.map(track)
    if (state.history.includes(null)) return null
  }
  return room
}

export async function readSnapshot(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 128 * 1024) return null
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}
