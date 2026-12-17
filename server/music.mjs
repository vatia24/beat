import { audioUrl } from './https-audio.mjs'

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
const permitted = url => /^https:\/\/creativecommons\.org\/(licenses\/by|publicdomain\/zero)\/[1-4]\.0\/$/.test(url)
function normalize(provider, t) {
  const item = { id: provider+':'+t.id, title: String(t.title || t.name || '').slice(0,160),
    artist: String(t.creator || t.artist_name || t.user?.name || '').slice(0,100),
    seconds: Math.round(Number(t.duration)/(provider === 'ov' ? 1000 : 1)) || 0 }
  if (provider === 'ov') {
    item.source = 'Openverse · '+t.source
    item.link = secure(t.foreign_landing_url)
    item.license = secure(t.license_url)
    if (['by','cc0'].includes(t.license) && item.link && permitted(item.license)) item.url = secure(t.url)
  } else if (provider === 'au') {
    item.source = 'Audius'
    item.link = secure('https://audius.co/'+String(t.permalink || '').replace(/^\/+/, ''))
    item.license = secure(t.license)
    if (t.is_streamable && !t.is_stream_gated && permitted(item.license))
      item.url = au+'/'+encodeURIComponent(t.id)+'/stream?app_name=Beatroom'
  } else {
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

async function archiveSearch(fetcher, q, id) {
  const api = 'https://archive.org/'
  const load = async path => {
    const r = await fetcher(api+path,{signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Beatroom/1.0'}})
    if (!r.ok) throw Error('archive')
    return r.json()
  }
  function entry(t) {
    const license = secure(t.licenseurl?.replace(/^http:/,'https:'))
    if (!/^jamendo-\d+$/.test(t.identifier) || !permitted(license)) return []
    return [{id:'ia:'+t.identifier, source:'Internet Archive · Jamendo',artist:String(t.creator || '').slice(0,100),
      title:String(t.title).slice(0,160),link:api+'details/'+t.identifier,license,preview:true}]
  }
  if (id) {
    const data = await load('metadata/'+id)
    const [track] = entry(data.metadata)
    const file = data.files.find(f=>f.source==='original' && /\.mp3$/i.test(f.name) && !f.name.includes('/') &&
      !f.private && Number(f.size)<128*1024*1024)
    if (!track || !file || data.metadata.identifier!==id || data.metadata['access-restricted-item']) return []
    return [{...track,preview:false,title:String(file.title || track.title).slice(0,160),
      seconds:Math.round(Number(file.length)) || 0,url:api+'download/'+id+'/'+encodeURIComponent(file.name)}]
  }
  const term = q.replace(/[^\p{L}\p{N} ]/gu,' ').trim()
  if (!term) return []
  const licenses = ['http://creativecommons.org/licenses/by/3.0/','https://creativecommons.org/licenses/by/4.0/',
    'https://creativecommons.org/publicdomain/zero/1.0/'].map(url=>'licenseurl:"'+url+'"').join(' OR ')
  const query = 'identifier:jamendo-* AND ('+licenses+') AND format:"VBR MP3" AND (title:"'+term+'" OR creator:"'+term+'")'
  const data = await load('advancedsearch.php?q='+encodeURIComponent(query)+'&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=licenseurl&rows=20&output=json')
  return data.response.docs.flatMap(entry)
}

export function musicLibrary(catalog, fetcher = fetch, key = process.env.JAMENDO_CLIENT_ID) {
  let retryOpenverse = 0
  const items = new Map(), searches = new Map()
  const local = () => [...catalog.values()].map(({file}) => ({
    id:'local:'+file.id, title:file.name, artist:'', source:'Beatroom', catalogId:file.id,
  }))
  const providers = {ia:'Internet Archive',ov:'Openverse',au:'Audius',...(key ? {jm:'Jamendo'} : {})}
  async function query(provider, q, id) {
    if (provider==='ia') return archiveSearch(fetcher,q,id)
    if (!id && provider==='ov' && Date.now()<retryOpenverse) throw Error('quota')
    const value = encodeURIComponent(id || q)
    const url = provider === 'ov' ? ov+(id ? value+'/' : '?category=music&license=by,cc0&page_size=20&q='+value)
      : provider === 'au' ? au+(id ? '/'+value+'?' : '/search?limit=15&query='+value+'&')+'app_name=Beatroom'
      : jm+'?client_id='+encodeURIComponent(key)+'&format=json&audioformat=mp32&limit=15&'+(id?'id=':'search=')+value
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
    const {url, ...publicInfo} = track
    return {...publicInfo, playable:!!(url || track.catalogId || track.preview)}
  }
  function lookup(id) {
    if (typeof id !== 'string') return
    if (id.startsWith('local:')) return local().find(t=>t.id===id)
    const item = items.get(id)
    return samples.find(t=>t.id===id) || (item?.until > Date.now() ? item.track : undefined)
  }
  async function resolve(id) {
    let track = lookup(id)
    if ((!track || track.preview) && /^(ia:jamendo-\d{1,15}|ov:[a-f0-9-]{36}|au:[\w-]{1,32}|jm:\d{1,15})$/.test(id)) {
      track = undefined
      const [provider, token] = id.split(':')
      if (providers[provider]) track = (await query(provider,'',token)).find(t=>t.id===id)
    }
    return track ? remember(track) : null
  }
  async function search(q) {
    const term = q.toLowerCase()
    const cached = searches.get(term)
    if (cached?.until > Date.now()) return cached.promise
    if (searches.size >= 100) searches.delete(searches.keys().next().value)
    const promise = (async () => {
      const names = q ? Object.keys(providers) : []
      const responses = await Promise.allSettled(names.map(p=>query(p,q)))
      const tracks = [...local(), ...samples].filter(t=>(t.artist+' '+t.title).toLowerCase().includes(term)).slice(0,20)
      const failed = []
      responses.forEach((r,i)=>r.status==='fulfilled' ? tracks.push(...r.value) : failed.push(providers[names[i]]))
      const seen = new Set()
      const results = tracks.filter(t=>{
        const token = t.link || t.id
        if (seen.has(token)) return false
        seen.add(token)
        return true
      }).map(remember).sort((a,b)=>Number(b.playable)-Number(a.playable))
      return {results,failed,jamendo:!!key}
    })()
    searches.set(term,{promise,until:Date.now()+60000})
    return promise
  }
  return {search,resolve,lookup}
}
