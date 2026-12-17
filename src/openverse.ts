import type { Song } from './protocol'

const endpoint = 'https://api.openverse.org/v1/audio/'
type RecordInfo = {
  id:string; title:string; creator:string; source:string; duration:number
  license:string; license_url:string; foreign_landing_url:string; url:string
}

// Keep temporary media URLs out of saved playlists and queue messages.
const records = new Map<string,{record:RecordInfo,until:number}>()
function parse(raw: RecordInfo) {
  if (!/^[a-f0-9-]{36}$/.test(raw.id) || !['by','by-sa','cc0'].includes(raw.license) ||
      !/^https:\/\/creativecommons\.org\/(licenses\/by(-sa)?|publicdomain\/zero)\/[1-4]\.0\/$/.test(raw.license_url) ||
      !raw.url?.startsWith('https://') || !raw.foreign_landing_url?.startsWith('https://')) return
  const record = {id:raw.id,title:String(raw.title || '').slice(0,160),creator:String(raw.creator || '').slice(0,100),
    duration:Number(raw.duration),source:String(raw.source).slice(0,40),license:raw.license,license_url:raw.license_url,
    url:raw.url,foreign_landing_url:raw.foreign_landing_url}
  if (record.url.length>3200 || record.foreign_landing_url.length>800) return
  if (records.size>=200) records.delete(records.keys().next().value!)
  records.set('ov:'+record.id,{record,until:Date.now()+300000})
  return record
}

export async function openSearch(q:string, signal:AbortSignal):Promise<Song[]> {
  const key='beatroom:ov:'+q.toLowerCase()
  try {
    const cached=JSON.parse(sessionStorage.getItem(key) || 'null')
    if (cached?.until>Date.now()) return cached.songs
  } catch { /* Optional cache */ }
  let retry = 0
  try { retry=Number(sessionStorage.getItem('beatroom:ov-retry')) } catch { /* No storage */ }
  if (retry>Date.now()) throw Error('quota')
  const r=await fetch(endpoint+'?category=music&license=by,by-sa,cc0&page_size=40&q='+encodeURIComponent(q),{signal})
  if (r.status===429) {
    try { sessionStorage.setItem('beatroom:ov-retry',String(Date.now()+1000*(Number(r.headers.get('retry-after')) || 60))) } catch { /* No storage */ }
  }
  if (!r.ok) throw Error()
  const rows:RecordInfo[]=(await r.json()).results
  const songs = rows.flatMap(raw=>{
    const row=parse(raw)
    return row ? [{id:'ov:'+row.id,title:row.title,artist:row.creator,source:'Openverse · '+row.source,
      link:row.foreign_landing_url,license:row.license_url,seconds:Math.round(row.duration/1000),playable:true}] : []
  })
  try { sessionStorage.setItem(key,JSON.stringify({songs,until:Date.now()+600000})) } catch { /* Optional cache */ }
  return songs
}

export async function openRecord(id:string) {
  if (!/^ov:[a-f0-9-]{36}$/.test(id)) return
  const cached=records.get(id)
  if (cached && cached.until>Date.now()) return cached.record
  const r=await fetch(endpoint+id.slice(3)+'/',{signal:AbortSignal.timeout(6000)})
  if (r.ok) return parse(await r.json())
}
