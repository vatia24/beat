import { tr, noticeText } from './locale'
import { useState } from 'react'
import { Heart, Shuffle } from 'lucide-react'
import type { QueueItem, Song } from './protocol'
import type { useRoom } from './useRoom'

type Playlist = { name: string; songs: Song[] }
type Session = ReturnType<typeof useRoom>
const storage = 'beatroom:playlists:1'

function readLists(): Playlist[] {
  try {
    const value = JSON.parse(localStorage.getItem(storage) || '[]')
    return Array.isArray(value) ? value.filter((l) => l?.name && Array.isArray(l.songs)) : []
  } catch {
    return []
  }
}

export function Queue({
  session,
  play,
  busy,
}: {
  session: Session
  play: (t: QueueItem) => void
  busy: boolean
}) {
  const { queue, editQueue, party, partyAction } = session
  if (!queue.length) return null
  const host = session.access?.permissions.editQueue
  return (
    <section className="panel library room-queue">
      <div className="queue-title">
        <h2>
          {tr('რიგი')} <span>{queue.length}</span>
        </h2>
        {session.role === 'host' && !party.voting && queue.length > 1 &&
          <button disabled={busy} aria-label={tr('რიგის არევა')} onClick={() => partyAction({op:'shuffle'})}><Shuffle size={18}/></button>}
        {host && (
          <button disabled={busy} onClick={() => editQueue('clear')}>
            {tr('გასუფთავება')}
          </button>
        )}
      </div>
      {party.voting && <p className="status-note">{tr('ხმა მიეცი სიმღერას. მეტი ხმა მას წინ გადმოიტანს.')}</p>}
      <div className="music-row queue-next">
        <small>{session.room?.playing ? tr('შემდეგი ტრეკი') : tr('პირველი ტრეკი')}</small>
        {host && (
          <button disabled={busy || (session.role !== 'host' && !!session.room?.file)} onClick={() => play(queue[0])}>
            {session.room?.playing ? tr('შემდეგი ▶') : tr('რიგის დაწყება ▶')}
          </button>
        )}
      </div>
      <ol className="songs">
        {queue.map((t, i) => (
          <li key={t.key} className="music-row">
            <span className="ordinal">{i + 1}</span>
            {t.id.startsWith('yt:') && (
              <img
                src={'https://i.ytimg.com/vi/' + t.id.slice(3) + '/default.jpg'}
                alt=""
                width="48"
                height="36"
              />
            )}
            <div className="credit">
              <strong>{t.title}</strong>
              <small>{t.artist || (t.id.startsWith('yt:') ? 'YouTube' : '')}</small>
            </div>
            {party.voting && <button className="vote" aria-label={tr('ხმის მიცემა') + ' · ' + t.title}
              aria-pressed={!!t.voted} disabled={!session.connected}
              onClick={() => partyAction({op:'vote', key:t.key, enabled:!t.voted})}>
              <Heart size={16} fill={t.voted ? 'currentColor' : 'none'}/> {t.votes ?? 0}
            </button>}
            {host && (
              <>
                {i > 0 && !party.voting && (
                  <button
                    disabled={busy}
                    aria-label={tr('აწევა ') + t.title}
                    onClick={() => editQueue('up', t.key)}
                  >
                    ↑
                  </button>
                )}
                <button
                  disabled={busy}
                  aria-label={tr('ამოღება ') + t.title}
                  onClick={() => editQueue('remove', t.key)}
                >
                  ×
                </button>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

export function usePlaylists() {
  const [lists, setLists] = useState(readLists)
  const [idx, select] = useState(0)
  const [name, setName] = useState('')
  const [notice, notify] = useState('')
  const list = lists[idx]
  function save(next: Playlist[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setLists(next)
      notify('')
      return true
    } catch {
      notify(tr('შენახვა ვერ მოხერხდა. შეამოწმე ბრაუზერის საცავი.'))
      return false
    }
  }
  function change(songs: Song[]) {
    return save(lists.map((l, i) => (i === idx ? { ...l, songs } : l)))
  }
  function addSong(song: Song) {
    const target = list || { name: tr('ჩემი მუსიკა'), songs: [] }
    if (list ? change([...list.songs, song]) : save([{ ...target, songs: [song] }]))
      notify(tr('შენახულია · ') + target.name)
  }
  function create() {
    if (!name.trim() || lists.some((l) => l.name === name.trim()))
      return notify(tr('აირჩიე განსხვავებული სახელი.'))
    if (save([...lists, { name: name.trim(), songs: [] }])) {
      select(lists.length)
      notify(tr('შეიქმნა · ') + name.trim())
      setName('')
    }
  }
  return { lists, list, idx, select, name, setName, notice, notify, save, change, addSong, create }
}
export type Playlists = ReturnType<typeof usePlaylists>

export function PlaylistSelect({ store }: { store: Playlists }) {
  const { lists, idx, select, notify } = store
  return lists.length ? (
    <select
      aria-label={tr('ფლეილისტი')}
      value={idx}
      onChange={(e) => {
        select(Number(e.target.value))
        notify('')
      }}
    >
      {lists.map((l, i) => (
        <option key={l.name} value={i}>
          {l.name} ({l.songs.length})
        </option>
      ))}
    </select>
  ) : null
}

export default function Library({
  session,
  play,
  busy,
  store,
}: {
  session: Session
  play: (t: Song) => void
  busy: boolean
  store: Playlists
}) {
  const { list, lists, idx, select, name, setName, notice, save, change, create } = store
  const songs = list?.songs ?? []
  const playable = songs.filter((s) => s.id.startsWith('yt:'))
  return (
    <div className="library">
      <form
        className="input-line"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <input
          id="playlist-name"
          required
          maxLength={60}
          placeholder={tr('ახალი ფლეილისტი')}
          aria-label={tr('ახალი ფლეილისტი')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn btn-primary" type="submit">
          {tr('შექმნა')}
        </button>
      </form>
      <small>{tr('ფლეილისტები ამ ბრაუზერში ინახება. სიმღერები YouTube-ის ძიებიდან დაამატე.')}</small>
      {notice && <small role="status">{noticeText(notice)}</small>}
      {list && (
        <div className="music-row">
          <PlaylistSelect store={store} />
          <button
            disabled={busy || !playable.length}
            onClick={() => session.editQueue('add', undefined, playable)}
          >
            {tr('რიგში დამატება (')}
            {playable.length})
          </button>
          <button
            onClick={() => {
              if (confirm(tr('წავშალო „') + list.name + '“?') && save(lists.filter((_, i) => idx !== i)))
                select(0)
            }}
          >
            {tr('წაშლა')}
          </button>
        </div>
      )}
      <ul className="songs">
        {songs.map((s, i) => (
          <li key={s.id}>
            <div className="credit">
              <strong>{s.title}</strong>
              <small>{s.artist}</small>
            </div>
            <div className="music-row">
              {s.id.startsWith('yt:') ? (
                <>
                  <button disabled={busy} onClick={() => play(s)}>
                    {tr('▶ დაკვრა')}
                  </button>
                  <button disabled={busy} onClick={() => session.editQueue('add', undefined, [s])}>
                    {tr('+ რიგში')}
                  </button>
                </>
              ) : (
                <small>{tr('წყარო მიუწვდომელია')}</small>
              )}
              {i > 0 && (
                <button
                  aria-label={tr('აწევა ') + s.title}
                  onClick={() => {
                    const ordered = [...songs]
                    ordered.splice(i - 1, 0, ...ordered.splice(i, 1))
                    change(ordered)
                  }}
                >
                  ↑
                </button>
              )}
              <button onClick={() => change(songs.filter((_, j) => i !== j))}>{tr('ამოღება')}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
