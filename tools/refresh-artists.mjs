import { writeFile } from 'node:fs/promises'

// Metadata only. Fetch the selected track from its artist at playback time.
async function get(url) {
  const response=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{'User-Agent':'Beatroom/1.0 (https://github.com/vatia24/beat)'}})
  if (!response.ok) throw Error(String(response.status))
  return response
}
const josh='https://www.joshwoodward.com'
const scott='https://www.scottbuckley.com.au/library/'
const html=await (await get(josh+'/')).text()
const payload=[...html.matchAll(/self\.__next_f\.push\((\[1,.*?\])\)<\/script>/gs)].map(m=>JSON.parse(m[1])[1]).join('')
const names=new Map([...payload.matchAll(/\{"song_id":(\d+),"name":("(?:\\.|[^"\\])*"),"logdate":\d+,"num_plays":(?:null|\d+),"genre":"([^"]*)"/g)].map(([,id,name,genre])=>[id,[JSON.parse(name),genre]]))
const jw=new Map()
for(const [,id,path] of payload.matchAll(/\{"song_id":(\d+),"type":"Primary","url":"(\/mp3\/[\w./%-]+\.mp3)"\}/g)){
  if (!names.has(id)||path.includes('..')) continue
  const [name,genre]=names.get(id)
  if (/cover|traditional/i.test(name)) continue
  jw.set(id,['jw:'+id,name,genre,josh+path,josh+'/'])
}
const sb=[]
for(let page=1;page<=10;page++){
  const r=await get(scott+'wp-json/wp/v2/posts?per_page=100&_fields=id,link,title,content&page='+page)
  for(const p of await r.json()){
    const body=p.content.rendered
    const url=body.match(/href="(https?:\/\/www\.scottbuckley\.com\.au\/library\/wp-content\/uploads\/[^"]+\.mp3)"/i)?.[1]
    if(!url || !body.includes('creativecommons.org/licenses/by/4.0/') || !p.link.startsWith(scott)) continue
    const name=p.title.rendered.replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))).replaceAll('&amp;','&')
    sb.push(['sb:'+p.id,name,'cinematic soundtrack instrumental',url.replace(/^http:/,'https:'),p.link])
  }
  if(page>=Number(r.headers.get('x-wp-totalpages'))) break
}
console.log('Josh Woodward',jw.size,'Scott Buckley',sb.length)
if(jw.size<120 || sb.length<80) throw Error('Check upstream catalog format')
await writeFile(new URL('../server/artists.json',import.meta.url),'[\n'+[...jw.values(),...sb].map(t=>JSON.stringify(t)).join(',\n')+'\n]\n')
