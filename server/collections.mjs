import { readFileSync } from 'node:fs'

const tracks=JSON.parse(readFileSync(new URL('./artists.json',import.meta.url),'utf8'))
export const artists=new Map(tracks.map(([id,title,tags,url,link])=>{
  const artist=id.startsWith('jw:')?'Josh Woodward':'Scott Buckley'
  return [id,{id,title,artist,source:artist+' Music',tags,url,link,license:'https://creativecommons.org/licenses/by/4.0/'}]
}))

export function artistSearch(q,page) {
  const words=q.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
  const groups=[[],[]]
  for(const t of artists.values()){
    const text=(t.title+' '+t.artist+' '+t.tags).toLowerCase()
    if(words.every(w=>text.includes(w))) groups[Number(t.id.startsWith('sb:'))].push(t)
  }
  const all=[]
  for(let i=0;i<Math.max(...groups.map(g=>g.length));i++)
    for(const g of groups) if(g[i]) all.push(g[i])
  return {rows:all.slice((page-1)*40,page*40),more:all.length>page*40}
}

export async function commons(fetcher,q,id,page) {
  const term=q.replace(/[^\p{L}\p{N} ]/gu,' ').trim()
  if(!id && !term) return []
  const params=new URLSearchParams({action:'query',format:'json',prop:'imageinfo',
    iiprop:'url|extmetadata|size|mime',iiextmetadatafilter:'Artist|LicenseUrl|LicenseShortName',
    ...(id?{pageids:id}:{generator:'search',gsrnamespace:'6',gsrsearch:'filetype:audio '+term,
      gsrlimit:'40',gsroffset:String((page-1)*40)})})
  const load=async()=>{
    const response=await fetcher('https://commons.wikimedia.org/w/api.php?'+params,{
      signal:AbortSignal.timeout(5500),headers:{'User-Agent':'Beatroom/1.0 (https://github.com/vatia24/beat)'}})
    if(!response.ok) throw Error('commons')
    return response.json()
  }
  let data=await load()
  if(data.error?.code==='cirrussearch-too-busy-error'){
    await new Promise(resolve=>setTimeout(resolve,400))
    data=await load()
  }
  if(data.error) throw Error('commons')
  const rows=Object.values(data.query?.pages||{}).sort((a,b)=>a.index-b.index).flatMap(p=>{
    const f=p.imageinfo?.[0], meta=f?.extmetadata
    if(!meta || !(f.duration>=60 && f.size>0 && f.size<128*1024*1024) ||
      !/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/.+\.(ogg|oga|mp3|flac|wav|m4a)$/i.test(f.url?.split("?")[0]) ||
      !/^(audio\/|application\/ogg$)/.test(f.mime)) return []
    const license=meta.LicenseUrl?.value?.replace(/^http:/,'https:').replace(/\/deed\.\w+$/,'').replace(/\/?$/,'/')
    if(!/^https:\/\/creativecommons\.org\/(licenses\/by(-sa)?|publicdomain\/zero)\/[1-4]\.[05]\/([a-z]{2}\/)?$/.test(license)) return []
    const artist=String(meta.Artist?.value||'').replace(/<[^>]*>/g,'').replaceAll('&amp;','&').replace(/\s+/g,' ').trim()
    if(!artist || artist.length>150) return []
    return [{id:'wm:'+p.pageid,source:'Wikimedia Commons',artist,license,
      title:p.title.replace(/^File:/,'').replace(/\.\w+$/,'').slice(0,160),
      seconds:Math.round(f.duration),url:f.url,link:'https://commons.wikimedia.org/?curid='+p.pageid}]
  })
  rows.more=!!data.continue
  return rows
}
