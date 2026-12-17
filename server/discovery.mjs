const agent='Beatroom/1.0 (https://github.com/vatia24/beat)'
export const discovery={dz:'Deezer',mb:'MusicBrainz',ht:'hearthis.at'}
export const oml='https://audius.org/open-music-license.pdf'
const code=s=>typeof s==='string' && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s)?s:undefined
const clean=s=>String(s||'').trim().slice(0,160)
export function edition(title){
  if(/\b(cover|tribute|karaoke)\b/i.test(title)) return 'cover'
  if(/\b(remix|rmx|rework|bootleg|mashup|flip)\b/i.test(title)) return 'remix'
  if(/\b(live|concert)\b/i.test(title)) return 'live'
  if(/\b(acoustic|unplugged)\b/i.test(title)) return 'acoustic'
  if(/\b(remaster(ed)?|edit|instrumental|version)\b/i.test(title)) return 'version'
}

export function audiusTrack(t,item){
  const verified=t.user?.is_verified===true
  const path=String(t.permalink||'')
  const link=/^\/[\w.-]+\/[^/]+$/.test(path)?'https://audius.co'+path:undefined
  const license=String(t.license||'').replace(/^http:/,'https:')
  const cc=/^https:\/\/creativecommons\.org\/(licenses\/by(-sa)?|publicdomain\/zero)\/[1-4]\.0\/$/.test(license)
  const eligible=link && /^[\w-]{1,32}$/.test(t.id) && t.is_streamable===true &&
    t.is_available===true && t.access?.stream===true && t.is_stream_gated===false &&
    !t.is_delete && !t.is_unlisted && !t.is_scheduled_release && (t.allowed_api_keys==null || (Array.isArray(t.allowed_api_keys) && !t.allowed_api_keys.length)) &&
    !t.stream_conditions && !t.stem_of && !t.ddex_app && !t.ddex_release_ids?.length
  const licensed=cc || (verified && license==='All rights reserved')
  const url=eligible && licensed ? 'https://api.audius.co/v1/tracks/'+t.id+'/stream?app_name=Beatroom':undefined
  return {...item,source:'Audius',link,verified,isrc:code(t.isrc),url,
    license:url?(cc?license:oml):undefined,
    copyright:url?clean(t.copyright_line?.text || t.copyright_line || t.user?.name):undefined}
}

function row(provider,t){
  const title=clean(t.title)
  if(!title) return []
  const base={id:provider+':'+t.id,title,source:discovery[provider],seconds:Math.round(Number(t.duration))||0}
  if(provider==='dz' && /^\d+$/.test(t.id) && t.artist?.name)
    return [{...base,artist:clean(t.artist.name),album:clean(t.album?.title),isrc:code(t.isrc),link:'https://www.deezer.com/track/'+t.id}]
  if(provider==='mb' && /^[a-f0-9-]{36}$/.test(t.id) && !t.video){
    const artist=clean(t['artist-credit']?.map(a=>a.name+(a.joinphrase||'')).join(''))
    if(!artist) return []
    return [{...base,artist,seconds:Math.round(Number(t.length)/1000)||0,album:clean(t.releases?.[0]?.title),
      isrc:t.isrcs?.map(code).find(Boolean),link:'https://musicbrainz.org/recording/'+t.id}]
  }
  if(provider==='ht' && /^\d+$/.test(t.id) && String(t.private)==='0' &&
     /^https:\/\/(www\.)?hearthis\.at\//.test(t.permalink_url)){
    const track={...base,artist:clean(t.user?.username),link:t.permalink_url}
    // Never infer distribution rights from an anonymous listen URL.
    if(/^https:\/\/creativecommons\.org\/(licenses\/by(-sa)|licenses\/by|publicdomain\/zero)\/[1-4]\.0\/$/.test(t.license_url) &&
       /^https:\/\/hearthis\.(app|at)\//.test(t.stream_url) && t.streamable!==false && String(t.streamable)!=='0'){
      track.url=t.stream_url
      track.license=t.license_url
    }
    return [track]
  }
  return []
}

export function discover(fetcher){
  let nextRequest=0
  return async (provider,q,id,page)=>{
    const offset=(page-1)*20
    const text=encodeURIComponent(q)
    if(provider==='mb'){
      const wait=Math.max(0,nextRequest-Date.now())
      if(wait>1800) throw Error('quota')
      nextRequest=Date.now()+wait+1100
      if(wait) await new Promise(done=>setTimeout(done,wait))
    }
    const terms=q.match(/[\p{L}\p{N}]+/gu)?.map(w=>'("'+w+'" OR artist:"'+w+'")').join(' AND ')
    if(provider==='mb' && !terms) return []
    const url=provider==='dz'?'https://api.deezer.com/search?q='+text+'&limit=20&index='+offset:
      provider==='mb'?'https://musicbrainz.org/ws/2/recording/?fmt=json&limit=20&offset='+offset+'&query='+encodeURIComponent(terms):
      'https://api-v2.hearthis.at/'+(id?id+'/':'search/?t='+text+'&count=20&page='+page)
    const r=await fetcher(url,{signal:AbortSignal.timeout(5000),headers:{'User-Agent':agent}})
    if(!r.ok) throw Error('provider')
    const data=await r.json()
    if(data.error||data.success===false) throw Error('provider')
    const entries=provider==='dz'?data.data:provider==='mb'?data.recordings:id?[data]:data
    return Array.isArray(entries)?entries.flatMap(t=>row(provider,t)):[]
  }
}
