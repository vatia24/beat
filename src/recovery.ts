import { roomApiUrl } from './endpoints'
import type { QueueItem, RoomSnapshot } from './protocol'

interface Checkpoint {
  version: number
  videoId: string | null
  title: string
  position: number
  savedAt: number
  locked: boolean
  hadAudio: boolean
  queue: QueueItem[]
  history?: QueueItem[]
}

export function hostBackup(id: string, token: string | null) {
  const key = 'beatroom.snapshot.' + id
  let saved: Checkpoint | null = null
  if (token) {
    try { saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') } catch { /* page memory only */ }
  }
  return {
    save(room: RoomSnapshot, locked: boolean, queue: QueueItem[], serverTime: number | null) {
      if (!token) return
      const elapsed = room.playing && serverTime !== null ? Math.max(0, serverTime - room.anchorServerMs) / 1000 : 0
      const position = room.playing && serverTime === null && saved?.version === room.version
        ? saved.position : room.anchorMediaSec + elapsed
      saved = { version: room.version, videoId: room.videoId, title: room.videoTitle ?? '',
        position: Math.min(position, 86400), savedAt: Date.now(), locked, history: room.history,
        queue: queue.map(({key,id,title,artist}) => ({key,id,title,artist})), hadAudio: !!room.file }
      try { sessionStorage.setItem(key, JSON.stringify(saved)) } catch { /* page memory only */ }
    },
    available() {
      return !!token && !!saved && Math.abs(Date.now() - saved.savedAt) < 6 * 3600000
    },
    async restore() {
      if (!saved || !token) return null
      let code = ''
      try { code = sessionStorage.getItem('beatroom.beta.'+id) || '' } catch { /* no session storage */ }
      const response = await fetch(roomApiUrl() + '/' + id + '/restore', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { ...(code ? {'X-Beatroom-Beta':code} : {}), 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(saved),
      })
      if (response.status === 409) return 'existing'
      if (response.status === 429 || response.status >= 500) throw new Error('retry')
      return response.status === 201 ? (saved.hadAudio ? 'audio' : 'room') : null
    },
  }
}
