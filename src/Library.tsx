import { useEffect, useState } from 'react'
import { openSearch } from './openverse'
import { musicUrl } from './endpoints'
import type { QueueItem, Song } from './protocol'
import type { useRoom } from './useRoom'

type Playlist = {name:string; songs:Song[]}
type Session = ReturnType<typeof useRoom>
const storage = 'beatroom:playlists:1'

function readLists(): Playlist[] {
  try {
    const value = JSON.parse(localStorage.getItem(storage) || '[]')
    return Array.isArray(value) ? value.filter(l=>l?.name && Array.isArray(l.songs)) : []
  } catch { return [] }
}

const editions={cover:'ქავერი',remix:'რემიქსი',live:'ლაივი',acoustic:'აკუსტიკური',version:'სხვა ვერსია'}

export function Credit({song,action,disabled}:{song:Song;action?:()=>void;disabled?:boolean}) {
  return <div className="credit">
    {action ? <button className="song-title" disabled={disabled} onClick={action}>{song.title}</button> :
      !song.playable && song.link && song.playable!==undefined ? <a className="song-title" href={song.link} target="_blank" rel="noreferrer">{song.title} ↗</a> :
      <strong>{song.title}</strong>}
    <small>{song.artist && song.artist+' · '}
      {song.link ? <a href={song.link} target="_blank" rel="noreferrer">{song.source} ↗</a> : song.source}
      {song.verified && ' · დადასტურებული პროფილი'}
      {song.edition && ' · '+editions[song.edition]}
      {song.album && ' · '+song.album}
      {song.copyright && ' · © '+song.copyright}
      {song.license && song.playable!==false && <> · <a href={song.license} target="_blank" rel="noreferrer">
        {song.license.includes('open-music-license') ? 'Audius OML' : song.license.includes('/zero/') ? 'CC0' : song.license.includes('/by-sa/') ? 'CC BY-SA' : 'CC BY'} · Opus</a></>}
      {song.preview && ' · პირველი MP3'}
      {!!song.seconds && ' · '+Math.floor(song.seconds/60)+':'+String(song.seconds%60).padStart(2,'0')}
    </small>
  </div>
}

export function Queue({session, play, busy}:{session:Session;play:(t:QueueItem)=>void;busy:boolean}) {
  const {queue,editQueue,role} = session
  if (!queue.length) return null
  const host = role==='host'
  return <section className="panel library room-queue">
    <div className="queue-title"><h2>რიგი <span>{queue.length}</span></h2>
      {host && <button disabled={busy} onClick={()=>editQueue('clear')}>გასუფთავება</button>}
    </div>
    <div className="music-row queue-next">
      <small>{session.room?.playing ? 'შემდეგი ტრეკი' : 'პირველი ტრეკი'}</small>
      {host && <button disabled={busy} onClick={()=>play(queue[0])}>{session.room?.playing ? 'შემდეგი ▶' : 'რიგის დაწყება ▶'}</button>}
    </div>
    <ol className="songs">{queue.map((t,i)=><li key={t.key} className="music-row">
      <span className="ordinal">{i+1}</span>
      {t.id.startsWith('yt:') && <img src={'https://i.ytimg.com/vi/'+t.id.slice(3)+'/default.jpg'} alt="" width="48" height="36"/>}
      <div className="credit"><strong>{t.title}</strong><small>{t.artist || (t.id.startsWith('yt:') ? 'YouTube' : '')}</small></div>
      {host && <>{i>0 && <button disabled={busy} aria-label={'აწევა '+t.title} onClick={()=>editQueue('up',t.key)}>↑</button>}
        <button disabled={busy} aria-label={'ამოღება '+t.title} onClick={()=>editQueue('remove',t.key)}>×</button></>}
    </li>)}</ol>
  </section>
}

export function usePlaylists() {
  const [lists,setLists] = useState(readLists)
  const [idx,select] = useState(0)
  const [name,setName] = useState('')
  const [notice,notify] = useState('')
  const list = lists[idx]
  function save(next:Playlist[]) {
    try { localStorage.setItem(storage,JSON.stringify(next)); setLists(next); notify(''); return true }
    catch { notify('შენახვა ვერ მოხერხდა. შეამოწმე ბრაუზერის საცავი.'); return false }
  }
  function change(songs:Song[]) {
    return save(lists.map((l,i)=>i===idx ? {...l,songs} : l))
  }
  function addSong(song:Song) {
    const target = list || {name:'ჩემი მუსიკა',songs:[]}
    if (list ? change([...list.songs,song]) : save([{...target,songs:[song]}])) notify('შენახულია · '+target.name)
  }
  function create() {
    if (!name.trim() || lists.some(l=>l.name===name.trim())) return notify('აირჩიე განსხვავებული სახელი.')
    if (save([...lists,{name:name.trim(),songs:[]}])) {select(lists.length);notify('შეიქმნა · '+name.trim());setName('')}
  }
  return {lists,list,idx,select,name,setName,notice,notify,save,change,addSong,create}
}
export type Playlists = ReturnType<typeof usePlaylists>

export function PlaylistSelect({store}:{store:Playlists}) {
  const {lists,idx,select,notify} = store
  return lists.length ? <select aria-label="ფლეილისტი" value={idx} onChange={e=>{select(Number(e.target.value));notify('')}}>
    {lists.map((l,i)=><option key={l.name} value={i}>{l.name} ({l.songs.length})</option>)}
  </select> : null
}

export default function Library({session,play,busy,store,tab}:{session:Session;play:(t:Song)=>void;busy:boolean;store:Playlists;tab:'lists'|'search'}) {
  const {list,lists,idx,select,name,setName,notice,save,change,addSong,create}=store
  const [term,setTerm] = useState('')
  const [query,submit] = useState({q:'',page:1})
  const [more,setMore] = useState(false)
  const [loading,setLoading] = useState(false)
  const [onlyPlayable,togglePlayable] = useState(false)
  const [source,setSource] = useState('')
  const [results,setResults] = useState<Song[]>([])
  const [status,setStatus] = useState('')
  useEffect(()=>{
    const cancel = new AbortController()
    setLoading(true)
    setStatus('')
    if (query.page===1) {
      setResults([])
      setSource('')
      setMore(false)
    }
    fetch(musicUrl(query.q,undefined,query.page),{signal:cancel.signal}).then(async r=>{
      if (!r.ok) throw Error()
      const data = await r.json()
      if (cancel.signal.aborted) return
      if (data.failed.includes('Openverse')) {
        try {
          const extra = await openSearch(query.q,AbortSignal.any([cancel.signal,AbortSignal.timeout(6500)]))
          const links = new Set(data.results.map((s:Song)=>s.link))
          data.results.push(...extra.filter(t=>!links.has(t.link)))
          data.results.sort((a:Song,b:Song)=>Number(b.playable)-Number(a.playable))
          data.failed = data.failed.filter((name:string)=>name!=='Openverse')
        } catch { /* Keep the remaining providers usable. */ }
      }
      if (cancel.signal.aborted) return
      setResults(previous=>{
        const entries = new Map<string,Song>()
        for (const s of [...previous,...data.results] as Song[]) {
          const key=s.id.startsWith('jw:') ? s.id : s.link || s.id
          if (!entries.has(key) || (!entries.get(key)?.playable && s.playable)) entries.set(key,s)
        }
        const rank = (s:Song)=>s.playable ? s.preview ? 1 : 0 : 2
        return [...entries.values()].sort((a,b)=>rank(a)-rank(b))
      })
      setMore(data.more)
      setStatus(data.failed.length ? 'დროებით მიუწვდომელია '+data.failed.join(', ') : '')
    }).catch(()=>{if (!cancel.signal.aborted) setStatus('ძიება ვერ მოხერხდა. ხელახლა სცადე.')})
      .finally(()=>{if (!cancel.signal.aborted) setLoading(false)})
    return ()=>cancel.abort()
  },[query])
  const filtered = results.filter(s=>!source || s.source===source)
  const matches = new Map(results.filter(t=>t.playable).map(t=>[t.id,t]))
  const canPlay=(s:Song)=>s.playable || (tab==='search' && !!s.matchId && matches.has(s.matchId))
  const songs = tab==='search' ? filtered.filter(s=>!onlyPlayable || canPlay(s)) : list?.songs || []
  const playable = songs.filter(canPlay)
  return <div className="library">
    {tab==='search' ? <form className="music-row" onSubmit={e=>{e.preventDefault();submit({q:term.trim(),page:1})}}>
      <input type="search" maxLength={80} value={term} onChange={e=>setTerm(e.target.value)} placeholder="სიმღერა ან არტისტი" aria-label="სიმღერა ან არტისტი"/>
      <button type="submit">მოძებნა</button>
    </form> : <>
      <form className="music-row" onSubmit={e=>{
        e.preventDefault(); create()
      }}>
        <input required maxLength={60} placeholder="ახალი ფლეილისტი" aria-label="ახალი ფლეილისტი" value={name} onChange={e=>setName(e.target.value)}/>
        <button type="submit">შექმნა</button>
      </form>
      <small>ფლეილისტები ამ ბრაუზერში ინახება. ტრეკების დასამატებლად გახსენი YouTube ან მუსიკა.</small>
    </>}
    {tab==='search' && <div className="music-row" aria-label="კოლექციები">
      {['','Skrillex','Diplo','Pink Floyd','Radiohead','King Crimson','House','Techno','Jazz','Rock','Pop','Hip Hop','Beethoven','Josh Woodward','Scott Buckley'].map(q=>
        <button key={q} aria-pressed={query.q===q} onClick={()=>{setTerm(q);submit({q,page:1})}}>{q||'კოლექცია'}</button>)}
    </div>}
    {list && <div className="music-row">
      <PlaylistSelect store={store}/>
      {tab==='lists' && <><button disabled={busy || !playable.length} onClick={()=>session.editQueue('add',undefined,playable)}>რიგში დამატება ({playable.length})</button>
        <button onClick={()=>{if (confirm('წავშალო „'+list.name+'“?') && save(lists.filter((_,i)=>idx!==i))) select(0)}}>წაშლა</button></>}
    </div>}
    {notice && <small role="alert">{notice}</small>}
    {tab==='search' && results.length>0 && <div className="music-row">
      <button aria-pressed={onlyPlayable} onClick={()=>togglePlayable(!onlyPlayable)}>მხოლოდ დასაკრავი</button>
      <select aria-label="კატალოგი" value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">ყველა წყარო</option>
        {[...new Set(results.map(s=>s.source))].map(name=><option key={name}>{name}</option>)}
      </select>
    </div>}
    <small role="status">{tab==='search' ? <>
      {results.length>0 && <>ოთახში დაკვრა · {playable.length} / {filtered.length}</>}
      {loading ? ' ვეძებ…' : !songs.length && (onlyPlayable && filtered.length ? ' მხოლოდ ბმულები მოიძებნა. მათ სანახავად გამორთე ფილტრი.' : ' შესაბამისი ტრეკი ვერ მოიძებნა.')}
      {status && <span> {status}</span>}
    </> : !songs.length ? 'ძიებიდან დაამატე ტრეკები ფლეილისტში.' : ''}</small>
    {!!songs.length && !playable.length && <small>ამ ჩანაწერებს ოთახში ვერ დავუკრავთ. შეგიძლია გახსნა წყაროს გვერდი ან შეინახო ბმული ფლეილისტში.</small>}
    <ul className="songs">{songs.map((s,i)=>{
      const match=tab==='search' && s.matchId ? matches.get(s.matchId) : undefined
      const track=match || s
      const saved = list?.songs.some(t=>t.id===track.id)
      return <li key={s.id}>
        <Credit song={s} action={track.playable ? ()=>play(track) : undefined} disabled={busy}/>
        <div className="music-row">
          {track.playable ? <>
            <button disabled={busy} onClick={()=>play(track)}>▶ დაკვრა{match && " · "+match.source}</button>
            <button disabled={busy} onClick={()=>session.editQueue('add',undefined,[track])}>+ რიგში</button>
          </> : s.link && <a className="source-open" href={s.link} target="_blank" rel="noreferrer">წყაროზე გახსნა ↗</a>}
          {tab==='lists' ? <>
            {i>0 && <button aria-label={'ფლეილისტში აწევა '+s.title} onClick={()=>{
              const ordered = [...songs]
              ordered.splice(i-1,0,...ordered.splice(i,1))
              change(ordered)
            }}>↑</button>}
            <button onClick={()=>change(songs.filter((_,j)=>i!==j))}>ამოღება</button>
          </> :
            <button disabled={!!saved} onClick={()=>addSong(track)}>{saved ? '✓ შენახულია' : '+ ფლეილისტში'}</button>}
        </div>
        {match && <small>იგივე ISRC · დაკვრა და შენახვა {match.source}-დან</small>}
        {!track.playable && <small>მხოლოდ კატალოგი · ოთახში არ ირთვება{s.isrc && ' · '+s.isrc}</small>}
      </li>
    })}</ul>
    {tab==='search' && more && <button className="btn btn-secondary" disabled={loading}
      onClick={()=>submit({...query,page:query.page+1})}>მეტი შედეგი</button>}
  </div>
}
