import { useEffect, useState } from 'react'
import { openSearch } from './openverse'
import { hits, videoSong } from './hits'
import { musicUrl, youtubeSearchUrl } from './endpoints'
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

export function Credit({song,action,disabled}:{song:Song;action?:()=>void;disabled?:boolean}) {
  return <div className="credit">
    {action ? <button className="song-title" disabled={disabled} onClick={action}>{song.title}</button> :
      !song.playable && song.link && song.playable!==undefined ? <a className="song-title" href={song.link} target="_blank" rel="noreferrer">{song.title} ↗</a> :
      <strong>{song.title}</strong>}
    <small>{song.artist && song.artist+' · '}
      {song.link ? <a href={song.link} target="_blank" rel="noreferrer">{song.source} ↗</a> : song.source}
      {song.license && song.playable!==false && <> · <a href={song.license} target="_blank" rel="noreferrer">
        {song.license.includes('/zero/') ? 'CC0' : 'CC BY'} · Opus</a></>}
      {song.preview && ' · პირველი MP3'}
      {!!song.seconds && ' · '+Math.floor(song.seconds/60)+':'+String(song.seconds%60).padStart(2,'0')}
    </small>
  </div>
}

export function Queue({session, play, busy}:{session:Session;play:(t:QueueItem)=>void;busy:boolean}) {
  const {queue,editQueue,role} = session
  if (!queue.length) return null
  const host = role==='host'
  return <section className="panel library">
    <div className="music-row"><strong>რიგი · {queue.length}</strong>
      {host && <><button disabled={busy} onClick={()=>play(queue[0])}>შემდეგი ▶</button>
        <button disabled={busy} onClick={()=>editQueue('clear')}>გასუფთავება</button></>}
    </div>
    <ol className="songs">{queue.map((t,i)=><li key={t.key} className="music-row">
      <div className="credit">{i+1}. {t.title}<small>{t.artist}</small></div>
      {host && <>{i>0 && <button disabled={busy} aria-label={'აწევა '+t.title} onClick={()=>editQueue('up',t.key)}>↑</button>}
        <button disabled={busy} aria-label={'ამოღება '+t.title} onClick={()=>editQueue('remove',t.key)}>×</button></>}
    </li>)}</ol>
  </section>
}

export default function Library({session,play,busy}:{session:Session;play:(t:Song)=>void;busy:boolean}) {
  const [lists,setLists] = useState(readLists)
  const [idx,select] = useState(0)
  const [name,setName] = useState('')
  const [notice,notify] = useState('')
  const [tab,setTab] = useState<'search'|'lists'>('search')
  const [term,setTerm] = useState('')
  const [query,submit] = useState({q:'',page:1})
  const [more,setMore] = useState(false)
  const [loading,setLoading] = useState(false)
  const [onlyPlayable,togglePlayable] = useState(false)
  const [source,setSource] = useState('')
  const [results,setResults] = useState<Song[]>([])
  const [status,setStatus] = useState('')
  const list = lists[idx]
  const [videos,setVideos] = useState(hits)
  const [videoStatus,setVideoStatus] = useState('')
  const [showVideos,show] = useState(false)
  const searchText = query.q
  const [retry,repeat] = useState(0)
  useEffect(()=>{
    const words = searchText.toLowerCase().split(/\s+/)
    const matches = hits.filter(t=>words.every(w=>(t.artist+' '+t.title).toLowerCase().includes(w)))
    setVideos(matches)
    setVideoStatus('')
    if (searchText.length<2) return
    const cancel = new AbortController()
    setVideoStatus('ვეძებ…')
    fetch(youtubeSearchUrl(searchText)+'&music=1',{signal:cancel.signal}).then(async r=>{
      if (!r.ok) throw Error()
      const {results} = await r.json()
      if (cancel.signal.aborted) return
      const decode = (s:string)=>s.replaceAll('&amp;','&').replaceAll('&#39;',"'").replaceAll('&quot;','"')
      const found = results.map((t:{id:string;channel:string;title:string})=>videoSong(t.id,decode(t.channel),decode(t.title)))
      const unique = new Map<string,Song>()
      for (const song of [...found,...matches]) unique.set(song.id,song)
      setVideos([...unique.values()])
      setVideoStatus(unique.size ? '' : 'ვიდეო ვერ მოიძებნა.')
    }).catch(()=>{if (!cancel.signal.aborted) setVideoStatus('YouTube ძიება დროებით მიუწვდომელია. შეგიძლია ჩასვა ვიდეოს ბმული YouTube ჩანართში.')})
    return ()=>cancel.abort()
  },[searchText,retry])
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
          const key=s.link || s.id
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
  function save(next:Playlist[]) {
    try { localStorage.setItem(storage,JSON.stringify(next)); setLists(next); notify(''); return true }
    catch { notify('შენახვა ვერ მოხერხდა. შეამოწმე ბრაუზერის საცავი.'); return false }
  }
  function change(songs:Song[]) {
    return save(lists.map((l,i)=>i===idx ? {...l,songs} : l))
  }
  const filtered = results.filter(s=>!source || s.source===source)
  const songs = tab==='search' ? filtered.filter(s=>!onlyPlayable || s.playable) : list?.songs || []
  const playable = songs.filter(s=>s.playable)
  function alternatives(song:Song) {
    const q = (song.title.toLowerCase().includes(song.artist.toLowerCase()) ? song.title : song.artist+' '+song.title).slice(0,80)
    setTerm(q)
    setTab('search')
    show(true)
    if (q===searchText) repeat(n=>n+1)
    submit({q,page:1})
  }
  function addSong(song:Song) {
    const target = list || {name:'ჩემი მუსიკა',songs:[]}
    if (list ? change([...list.songs,song]) : save([{...target,songs:[song]}])) notify('შენახულია · '+target.name)
  }
  return <div className="library">
    <div className="music-row">
      <button aria-pressed={tab==='search'} onClick={()=>setTab('search')}>ძიება</button>
      <button aria-pressed={tab==='lists'} onClick={()=>setTab('lists')}>ფლეილისტები · {lists.length}</button>
    </div>
    {tab==='search' ? <form className="music-row" onSubmit={e=>{e.preventDefault();if(term.trim()===searchText) repeat(n=>n+1);show(!!term.trim());submit({q:term.trim(),page:1})}}>
      <input type="search" maxLength={80} value={term} onChange={e=>setTerm(e.target.value)} placeholder="სიმღერა ან არტისტი" aria-label="სიმღერა ან არტისტი"/>
      <button type="submit">მოძებნა</button>
    </form> : <>
      <form className="music-row" onSubmit={e=>{
        e.preventDefault()
        if (!name.trim() || lists.some(l=>l.name===name.trim())) return notify('აირჩიე განსხვავებული სახელი.')
        if (save([...lists,{name:name.trim(),songs:[]}])) {select(lists.length);setName('')}
      }}>
        <input required maxLength={60} placeholder="ახალი ფლეილისტი" aria-label="ახალი ფლეილისტი" value={name} onChange={e=>setName(e.target.value)}/>
        <button>შექმნა</button>
      </form>
      <small>ფლეილისტები ამ ბრაუზერში ინახება.</small>
    </>}
    {list && <div className="music-row">
      <select aria-label="ფლეილისტი" value={idx} onChange={e=>select(Number(e.target.value))}>
        {lists.map((l,i)=><option key={l.name} value={i}>{l.name} ({l.songs.length})</option>)}
      </select>
      {tab==='lists' && <><button disabled={busy || !playable.length} onClick={()=>session.editQueue('add',undefined,playable)}>რიგში დამატება ({playable.length})</button>
        <button onClick={()=>{if (confirm('წავშალო „'+list.name+'“?') && save(lists.filter((_,i)=>idx!==i))) select(0)}}>წაშლა</button></>}
    </div>}
    {notice && <small role="alert">{notice}</small>}
    {tab==='search' && <div className="music-row">
      <button aria-expanded={showVideos} onClick={()=>show(!showVideos)}>{showVideos?'▾':'▸'} YouTube · {searchText?'მუსიკა':'ჰიტები'} ({videos.length})</button>
      {videoStatus && <small role="status">{videoStatus}</small>}
    </div>}
    {tab==='search' && showVideos && videos.length>0 && <>
      <small>ხილული YouTube პლეერი · მიახლოებითი სინქრონი. ზოგ ვიდეოზე შეიძლება დაგჭირდეს პლეერზე შეხება.</small>
      <ul className="songs" aria-label="YouTube მუსიკა" key={searchText}>{videos.map(video=><li key={video.id}>
        <Credit song={video} action={()=>play(video)} disabled={busy}/>
        <div className="music-row">
          <button disabled={busy} onClick={()=>play(video)}>▶ YouTube-ზე დაკვრა</button>
          <button onClick={()=>alternatives(video)}>სხვა ვერსიები</button>
          <button disabled={list?.songs.some(s=>s.id===video.id)} onClick={()=>addSong(video)}>
            {list?.songs.some(s=>s.id===video.id)?'✓ შენახულია':'+ ფლეილისტში'}</button>
        </div>
      </li>)}</ul>
    </>}
    {tab==='search' && <strong>სინქრონული აუდიო</strong>}
    {tab==='search' && results.length>0 && <div className="music-row">
      <button aria-pressed={onlyPlayable} onClick={()=>togglePlayable(!onlyPlayable)}>მხოლოდ დასაკრავი</button>
      <select aria-label="კატალოგი" value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">ყველა წყარო</option>
        {[...new Set(results.map(s=>s.source))].map(name=><option key={name}>{name}</option>)}
      </select>
    </div>}
    <small role="status">{tab==='search' ? <>
      {results.length>0 && <>ოთახში დაკვრა · {playable.length} / {filtered.length}</>}
      {loading ? ' ვეძებ…' : !songs.length && ' შესაბამისი ტრეკი ვერ მოიძებნა.'}
      {status && <span> {status}</span>}
    </> : !songs.length ? 'ძიებიდან დაამატე ტრეკები ფლეილისტში.' : ''}</small>
    {!!songs.length && !playable.length && !songs.some(t=>t.id.startsWith('yt:')) && <small>ამ ჩანაწერებს ოთახში ვერ დავუკრავთ. შეგიძლია გახსნა წყაროს გვერდი ან შეინახო ბმული ფლეილისტში.</small>}
    <ul className="songs">{songs.map((s,i)=>{
      const saved = list?.songs.some(t=>t.id===s.id)
      return <li key={s.id}>
        <Credit song={s} action={s.playable || s.id.startsWith('yt:') ? ()=>play(s) : undefined} disabled={busy}/>
        <div className="music-row">
          {s.id.startsWith('yt:') ? <><button disabled={busy} onClick={()=>play(s)}>▶ YouTube-ზე დაკვრა</button><button onClick={()=>alternatives(s)}>სხვა ვერსიები</button></> : s.playable ? <>
            <button disabled={busy} onClick={()=>play(s)}>▶ დაკვრა</button>
            <button disabled={busy} onClick={()=>session.editQueue('add',undefined,[s])}>+ რიგში</button>
          </> : s.link && <a className="source-open" href={s.link} target="_blank" rel="noreferrer">წყაროზე გახსნა ↗</a>}
          {tab==='lists' ? <button onClick={()=>change(songs.filter((_,j)=>i!==j))}>ამოღება</button> :
            <button disabled={!!saved} onClick={()=>addSong(s)}>{saved ? '✓ შენახულია' : '+ ფლეილისტში'}</button>}
        </div>
        {s.id.startsWith('yt:') ? <small>YouTube · მიახლოებითი სინქრონი · ხელით დაკვრა</small> : !s.playable && <small>მხოლოდ ბმული · ოთახში არ ირთვება</small>}
      </li>
    })}</ul>
    {tab==='search' && more && <button className="btn btn-secondary" disabled={loading}
      onClick={()=>submit({...query,page:query.page+1})}>მეტი შედეგი</button>}
  </div>
}
