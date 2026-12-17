import { readFileSync } from 'node:fs'
import { discovery, discover, edition, audiusTrack } from './discovery.mjs'
import { artists, artistSearch, commons } from './collections.mjs'
import { audioUrl } from './https-audio.mjs'

const rock=JSON.parse(readFileSync(new URL('./rock.json',import.meta.url),'utf8')).map(
  ([id,artist,title,album,seconds,isrc])=>({id:'dz:'+id,artist,title,album,seconds,isrc,
    link:'https://www.deezer.com/track/'+id,source:'Deezer · ინდექსი'}))
function indexed(q,page){
  const words=q.match(/[\p{L}\p{N}]+/gu)||[]
  if(!words.length) return []
  const hits=rock.filter(t=>{
    const text=[t.artist,t.title,t.album,t.isrc].join(' ').toLowerCase()
    return words.every(word=>text.includes(word))
  })
  return hits.slice((page-1)*50,page*50).map(t=>({...t}))
}

const ov = 'https://api.openverse.org/v1/audio/'
const au = 'https://api.audius.co/v1/tracks'
const jm = 'https://api.jamendo.com/v3.0/tracks/'
const by = 'https://creativecommons.org/licenses/by/3.0/'
const samples = [
  ['215753', 'Josh Woodward', 'House in My Head', 225],
  ['1212705', 'Hasenchat', '26 Spyhnx ( House Mix )', 394],
  ['366912', 'Felixjd', "Club’s House DJ", 396],
].map(([id, artist, title, seconds]) => ({
  id: 'sample:'+id, artist, title, seconds, source: 'Jamendo', license: by,
  link: 'https://www.jamendo.com/track/'+id, url: 'https://prod-1.storage.jamendo.com/?trackid='+id+'&format=mp32',
}))

const secure = url => audioUrl(url)?.href
const permitted = url => /^https:\/\/creativecommons\.org\/(licenses\/by(-sa)?|publicdomain\/zero)\/[1-4]\.0\/$/.test(url)
function normalize(provider, t) {
  const item = { id: provider+':'+t.id, title: String(t.title || t.name || '').slice(0,160),
    artist: String(t.creator || t.artist_name || t.user?.name || '').slice(0,100),
    seconds: Math.round(Number(t.duration)/(provider === 'ov' ? 1000 : 1)) || 0 }
  if (provider === 'ov') {
    item.source = 'Openverse · '+t.source
    item.link = secure(t.foreign_landing_url)
    item.license = secure(t.license_url)
    if (['by','by-sa','cc0'].includes(t.license) && item.link && permitted(item.license)) item.url = secure(t.url)
  } else if (provider === 'au') {
    return audiusTrack(t,item)
  } else {
    item.tags = Object.values(t.musicinfo?.tags || {}).flat().join(' ')
    item.source = 'Jamendo'
    item.link = 'https://www.jamendo.com/track/'+t.id
    item.license = secure(t.license_ccurl?.replace(/^http:/,'https:'))
    if (permitted(item.license)) item.url = secure(t.audio)
  }
  return item
}

// Treat a browser-supplied result like a host HTTPS link. Never put it in
// the server's shared cache or let it override another room's metadata.
export function hostRecord(id, raw) {
  if (!raw || typeof raw.id !== 'string' || !/^[a-f0-9-]{36}$/.test(raw.id) ||
      id !== 'ov:'+raw.id || typeof raw.source !== 'string' || raw.source.length>40 ||
      typeof raw.title !== 'string' || typeof raw.creator !== 'string' ||
      typeof raw.duration !== 'number' || !raw.title || typeof raw.license_url !== 'string') return
  const track = normalize('ov', {...raw,user:undefined,artist_name:undefined})
  if (track.url) return track
}

const pageSizes = {mb:20,dz:20,ht:20,ia:30,net:25,ov:40,au:20,jm:50,cc:2}
const collections = ['netlabels','freemusicarchive','blocsonic','musicforprogramming']

async function mixter(fetcher,q,id,page) {
  const params = id ? 'ids='+id : 'search='+encodeURIComponent(q)+'&lic=by&limit=2&offset='+((page-1)*2)
  const r = await fetcher('https://ccmixter.org/api/query?f=json&'+params,
    {signal:AbortSignal.timeout(5500),headers:{'User-Agent':'Beatroom/1.0'}})
  if (!r.ok) throw Error('ccMixter')
  const rows = await r.json()
  return rows.flatMap(t=>{
    const license = secure(t.license_url?.replace(/^http:/,'https:'))
    const link = secure(t.file_page_url)
    if (!link || !/^\d+$/.test(t.upload_id)) return []
    // Direct media requests return HTTP 403. Keep the public artist page.
    const [min,sec] = String(t.files?.[0]?.file_format_info?.ps || '').split(':').map(Number)
    return [{id:'cc:'+t.upload_id,artist:String(t.user_real_name || t.user_name || '').slice(0,100),
      title:String(t.upload_name).slice(0,160),source:'ccMixter',tags:t.upload_tags,license,link,seconds:min*60+sec || 0}]
  })
}

async function archiveSearch(fetcher, q, id, provider, page) {
  const indie = provider==='net'
  const api = 'https://archive.org/'
  const load = async path => {
    const r = await fetcher(api+path,{signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Beatroom/1.0'}})
    if (!r.ok) throw Error('archive')
    return r.json()
  }
  function entry(t) {
    const license = secure(t.licenseurl?.replace(/^http:/,'https:'))
    if (!permitted(license) || t['access-restricted-item']) return []
    if (indie) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(t.identifier) ||
          !collections.some(name=>[t.collection].flat().includes(name))) return []
    } else if (!/^jamendo-\d+$/.test(t.identifier)) return []
    return [{id:provider+':'+t.identifier, source:indie?'Internet Archive · Indie':'Internet Archive · Jamendo',artist:String(t.creator || '').slice(0,100),
      title:String(t.title).slice(0,160),link:api+'details/'+t.identifier,license,preview:true}]
  }
  if (id) {
    const data = await load('metadata/'+id)
    const [track] = entry(data.metadata)
    const files = data.files.filter(f=>/\.mp3$/i.test(f.name) && !f.name.includes('/') &&
      !f.private && Number(f.size)>0 && Number(f.size)<128*1024*1024)
    const file = files.find(f=>f.source==='original') || files[0]
    if (!track || !file || data.metadata.identifier!==id || data.metadata['access-restricted-item']) return []
    return [{...track,preview:false,title:String(file.title || track.title).slice(0,160),
      seconds:Math.round(Number(file.length)) || 0,url:api+'download/'+id+'/'+encodeURIComponent(file.name)}]
  }
  const term = q.replace(/[^\p{L}\p{N} ]/gu,' ').trim()
  if (!term) return []
  const licenses = ['http://creativecommons.org/licenses/by/3.0/','https://creativecommons.org/licenses/by/4.0/',
    'https://creativecommons.org/licenses/by-sa/4.0/','http://creativecommons.org/licenses/by-sa/3.0/','https://creativecommons.org/publicdomain/zero/1.0/'].map(url=>'licenseurl:"'+url+'"').join(' OR ')
  const scope = indie ? 'mediatype:audio AND ('+collections.map(c=>'collection:'+c).join(' OR ')+') AND NOT identifier:jamendo-*' : 'identifier:jamendo-*'
  const query = scope+' AND ('+licenses+') AND (format:"VBR MP3" OR format:"128Kbps MP3") AND (title:"'+term+'" OR creator:"'+term+'" OR subject:"'+term+'")'
  const data = await load('advancedsearch.php?q='+encodeURIComponent(query)+'&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=collection&fl[]=licenseurl&rows='+pageSizes[provider]+'&page='+page+'&output=json')
  return data.response.docs.flatMap(entry)
}

export function musicLibrary(catalog, fetcher = fetch, key = process.env.JAMENDO_CLIENT_ID) {
  let retryOpenverse = 0
  const items = new Map(), searches = new Map()
  const local = () => [...catalog.values()].map(({file}) => ({
    id:'local:'+file.id, title:file.name, artist:'', source:'Beatroom', catalogId:file.id,
  }))
  const lookupExtra=discover(fetcher)
  const providers = {...discovery,wm:'Wikimedia Commons',cc:'ccMixter',net:'IA Indie',ia:'Internet Archive',ov:'Openverse',au:'Audius',...(key ? {jm:'Jamendo'} : {})}
  async function query(provider, q, id, page=1) {
    if (Object.hasOwn(discovery,provider)) return lookupExtra(provider,q,id,page)
    if (provider==='wm') return commons(fetcher,q,id,page)
    if (provider==='ia' || provider==='net') return archiveSearch(fetcher,q,id,provider,page)
    if (provider==='cc') return mixter(fetcher,q,id,page)
    const size = pageSizes[provider]
    const paging = 'limit='+size+'&offset='+(page-1)*size
    if (!id && provider==='ov' && Date.now()<retryOpenverse) throw Error('quota')
    const value = encodeURIComponent(id || q)
    const url = provider === 'ov' ? ov+(id ? value+'/' : '?category=music&license=by,by-sa,cc0&page_size='+size+'&page='+page+'&q='+value)
      : provider === 'au' ? au+(id ? '/'+value+'?' : '/search?'+paging+'&query='+value+'&')+'app_name=Beatroom'
      : jm+'?client_id='+encodeURIComponent(key)+'&format=json&audioformat=mp32&'+(id?'id=':paging+'&include=musicinfo&ccnc=false&ccnd=false&search=')+value
    const r = await fetcher(url,{headers:{'User-Agent':'Beatroom/1.0'},signal:AbortSignal.timeout(5500)})
    if (r.status===429 && provider==='ov' && !id)
      retryOpenverse=Date.now()+1000*(Number(r.headers.get('retry-after')) || 60)
    if (!r.ok) throw Error('provider')
    const data = await r.json()
    if (data.headers?.status === 'failed') throw Error('provider')
    const rows = provider === 'au' ? data.data : id && provider === 'ov' ? data : data.results
    return (Array.isArray(rows) ? rows : [rows]).filter(t=>t?.id).map(t=>normalize(provider,t))
  }
  function remember(track) {
    if (track.preview && items.get(track.id)?.track.url) return {...track,playable:true}
    if (items.size >= 2000) items.delete(items.keys().next().value)
    items.set(track.id, {track, until:Date.now()+600000})
    const {url, tags, ...publicInfo} = track
    return {...publicInfo, playable:!!(url || track.catalogId || track.preview)}
  }
  function lookup(id) {
    if (typeof id !== 'string') return
    if (id.startsWith('local:')) return local().find(t=>t.id===id)
    if (artists.has(id)) return artists.get(id)
    const item = items.get(id)
    return samples.find(t=>t.id===id) || (item?.until > Date.now() ? item.track : undefined)
  }
  async function resolve(id) {
    let track = lookup(id)
    if ((!track || track.preview || /^(au|ht):/.test(id)) && /^(ht:\d{1,15}|wm:\d{1,12}|cc:\d{1,15}|net:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}|ia:jamendo-\d{1,15}|ov:[a-f0-9-]{36}|au:[\w-]{1,32}|jm:\d{1,15})$/.test(id)) {
      if (/^(au|ht):/.test(id)) items.delete(id)
      track = undefined
      const [provider, token] = id.split(':')
      if (providers[provider]) track = (await query(provider,'',token)).find(t=>t.id===id)
    }
    return track ? remember(track) : null
  }
  async function search(q,page=1) {
    const term = q.toLowerCase()
    const cacheKey = page+':'+term
    const cached = searches.get(cacheKey)
    if (cached?.until > Date.now()) return cached.promise
    if (searches.size >= 100) searches.delete(searches.keys().next().value)
    const promise = (async () => {
      const selected=artistSearch(q,page)
      const names = q && !['josh woodward','scott buckley'].includes(term) ? Object.keys(providers).filter(p=>p!=='ov'||page===1) : []
      const responses = await Promise.allSettled(names.map(p=>query(p,q,null,page)))
      const localMatches = [...local(), ...samples].filter(t=>(t.artist+' '+t.title).toLowerCase().includes(term))
      const tracks = [...selected.rows,...localMatches.slice((page-1)*30,page*30)]
      const failed = []
      responses.forEach((r,i)=>r.status==='fulfilled' ? tracks.push(...r.value) : failed.push(providers[names[i]]))
      if(failed.includes('Deezer') || !tracks.some(t=>t.id.startsWith('dz:')))
        tracks.push(...indexed(term,page))
      // Rank direct playback above album candidates, then links. Exact matches
      // win within each tier, regardless of which upstream returned first.
      function score(t) {
        const title = t.title.toLowerCase()
        const artist = t.artist.toLowerCase()
        const tier = t.url || t.catalogId ? 200 : t.preview ? 100 : 0
        return tier + (t.verified?5:0) + (t.edition?0:2) + (!term ? 0 : artist+' '+title===term ? 50 : title===term || artist===term ? 30 :
          title.startsWith(term) ? 20 : (artist+' '+title).includes(term) ? 10 : 0)
      }
      for(const t of tracks) t.edition=edition(t.title)
      tracks.sort((a,b)=>score(b)-score(a))
      const seen = new Set()
      const words = term.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []
      const results = tracks.filter(t=>{
        if (words.length>1 && /^(jm|cc):/.test(t.id)) {
          const text = [t.artist,t.title,t.tags].join(' ').normalize('NFKC').toLowerCase()
          if (!words.every(w=>text.includes(w))) return false
        }
        const token = t.id.startsWith('jw:') ? t.id : t.link || t.id
        if (seen.has(token)) return false
        seen.add(token)
        return true
      }).map(remember).sort((a,b)=>Number(b.playable)-Number(a.playable))
      const more = page<50 && (selected.more || localMatches.length>page*30 || responses.some((r,i)=>
        r.status==='fulfilled' && names[i]!=='ov' && (r.value.more || r.value.length>=pageSizes[names[i]])))
      const available=new Map(results.filter(t=>t.playable && t.isrc && !t.edition).map(t=>[t.isrc,t]))
      for(const t of results){
        const match=available.get(t.isrc)
        if(!t.playable && match && !t.edition && t.seconds && match.seconds && Math.abs(t.seconds-match.seconds)<=3)
          t.matchId=match.id
      }
      return {results,failed,jamendo:!!key,more,page}
    })()
    searches.set(cacheKey,{promise,until:Date.now()+60000})
    return promise
  }
  return {search,resolve,lookup}
}
