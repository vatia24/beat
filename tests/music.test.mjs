import test from 'node:test'
import assert from 'node:assert/strict'
import { musicLibrary,hostRecord } from '../server/music.mjs'

test('isolates provider failure and only offers eligible HTTPS tracks for room playback', async () => {
  let calls=0
  const library=musicLibrary(new Map(), async url=>{
    if (url.includes('archive.org')) return Response.json({response:{docs:[]}})
    if (url.includes('ccmixter.org')) return Response.json([])
    if(url.includes('commons.wikimedia.org')) return Response.json({})
    if (/deezer|musicbrainz|hearthis/.test(url)) return Response.json([])
    calls++
    if (url.includes('audius')) throw Error('timeout')
    const track={title:'Demo', creator:'Artist', license:'by', license_url:'https://creativecommons.org/licenses/by/4.0/',
      foreign_landing_url:'https://example.org/original',url:'https://example.org/song.mp3?private=1'}
    return Response.json({results:[{...track,id:'a'},
      {...track,id:'b',license:'by-nc',foreign_landing_url:'https://example.org/b'},
      {...track,id:'c',url:'http://localhost',foreign_landing_url:'https://example.org/c'}]})
  },'')
  const result=await library.search('demo')
  assert.deepEqual(result.failed,['Audius'])
  assert.deepEqual(result.results.map(t=>t.playable),[true,false,false])
  assert.doesNotMatch(JSON.stringify(result),/private/)
  assert.match(library.lookup('ov:a').url,/private/)
  await library.search('Demo')
  assert.equal(calls,2)
  assert.equal(await library.resolve('ov:bad'),null)
})

test('Jamendo is optional and restricted Audius tracks stay external',async()=>{
  const lib=musicLibrary(new Map(), async url=>{
    if(url.includes('archive.org')) return Response.json({response:{docs:[]}})
    if(url.includes('jamendo')) return Response.json({results:[{id:123,name:'Test',audio:'https://example.org/test.mp3',
      license_ccurl:'http://creativecommons.org/licenses/by/3.0/'}]})
    if(url.includes('audius')) return Response.json({data:[{id:'abc',title:'Test',license:'All rights reserved',is_streamable:true,permalink:'/artist/test'}]})
    return Response.json({results:[]})
  },'secret')
  const result=await lib.search('test')
  assert.deepEqual(result.results.map(t=>[t.id,t.playable]),[['jm:123',true],['au:abc',false]])
  assert.doesNotMatch(JSON.stringify(result),/secret/)
})

test('browser fallback validates id, license and link without promoting it into the shared cache',()=>{
  const row={id:'52a7fb3f-2f46-40c9-b34b-6fed552a1b75',title:'House',creator:'Artist',duration:120000,
    source:'jamendo',license:'by',license_url:'https://creativecommons.org/licenses/by/3.0/',
    foreign_landing_url:'https://www.jamendo.com/track/1538439',url:'https://example.org/test.mp3'}
  const id='ov:'+row.id
  assert.equal(hostRecord(id,row).url,row.url)
  assert.equal(hostRecord(id,{...row,license:'by-nc'}),undefined)
  assert.equal(hostRecord(id,{...row,url:'http://localhost'}),undefined)
  assert.equal(hostRecord('ov:other',row),undefined)
  assert.equal(musicLibrary(new Map()).lookup(id),undefined)
})

test('archive resolves licensed Jamendo records to a playable MP3 and rejects restricted items',async()=>{
  let restricted=false
  const metadata={identifier:'jamendo-123',licenseurl:'http://creativecommons.org/licenses/by/3.0/',title:'Album'}
  const lib=musicLibrary(new Map(),async url=>{
    if (url.includes('advancedsearch')) return Response.json({response:{docs:[metadata]}})
    if (url.includes('metadata/')) return Response.json({metadata:{...metadata,'access-restricted-item':restricted},
      files:[{source:'original',name:'1.mp3',size:32000,title:'Song',length:'60'}]})
    throw Error()
  },'')
  const {results}=await lib.search('demo')
  assert.equal(results[0].preview,true)
  assert.equal((await lib.resolve(results[0].id)).title,'Song')
  assert.equal(lib.lookup(results[0].id).url,'https://archive.org/download/jamendo-123/1.mp3')
  restricted=true
  const other=musicLibrary(new Map(),async()=>Response.json({metadata:{...metadata,'access-restricted-item':restricted},
    files:[{source:'original',name:'1.mp3',size:32000}]}),'')
  assert.equal(await other.resolve(results[0].id),null)
})

test('search prioritizes direct tracks, pages upstream, isolates caches and drops unrelated multiword results',async()=>{
  const requests=[]
  const lib=musicLibrary(new Map(), async url=>{
    const u=new URL(url)
    requests.push(u)
    if (u.hostname==='ccmixter.org') return Response.json([{
      upload_id:91,upload_name:'Deep House',user_real_name:'Artist',file_page_url:'https://ccmixter.org/files/a/91',
      license_url:'http://creativecommons.org/licenses/by/3.0/',files:[{download_url:'https://ccmixter.org/content/test.mp3'}]
    }])
    if (u.hostname==='api.jamendo.com') return Response.json({results:Array.from({length:50},(_,i)=>({
      id:Number(u.searchParams.get('offset'))+i+1,name:i?'Deep House '+i:'Unrelated',audio:'https://example.org/test.mp3',
      license_ccurl:'https://creativecommons.org/licenses/by/4.0/'
    }))})
    if (u.hostname==='archive.org') return Response.json({response:{docs:[{
      identifier:'abc_net',creator:'Test',collection:['netlabels'],title:'Deep House',licenseurl:'https://creativecommons.org/licenses/by/4.0/'
    }]}})
    if (u.hostname==='api.audius.co') return Response.json({data:[{id:'external',title:'Deep House',permalink:'/a/b'}]})
    return Response.json({results:[]})
  },'test-key')
  const one=await lib.search('deep house')
  const two=await lib.search('deep house',2)
  assert.ok(one.more)
  assert.equal(one.results[0].id,'jm:2')
  assert.equal(one.results.at(-3).id,'net:abc_net')
  assert.equal(one.results.find(t=>t.id==='cc:91').playable,false)
  assert.equal(one.results.at(-1).playable,false)
  assert.ok(!one.results.some(t=>t.title==='Unrelated'))
  assert.ok(!one.results.some(t=>t.id==='jm:52'))
  assert.ok(two.results.some(t=>t.id==='jm:52'))
  assert.ok(requests.some(u=>u.searchParams.get('ccnc')==='false'&&u.searchParams.get('offset')==='50'))
  assert.doesNotMatch(JSON.stringify(two),/test-key|content\/test.mp3/)
})

test('netlabel recordings resolve via metadata and disallow unlisted collections', async()=>{
  const metadata={identifier:'Album.A',title:'Album',collection:['netlabels'],licenseurl:'https://creativecommons.org/licenses/by/4.0/'}
  const lib=musicLibrary(new Map(),async()=>Response.json({metadata,files:[{name:'First Song.mp3',size:42000,source:'derivative'}]}))
  assert.ok((await lib.resolve('net:Album.A')).playable)
  assert.equal(lib.lookup('net:Album.A').url,'https://archive.org/download/Album.A/First%20Song.mp3')
  metadata.collection=['other']
  metadata.identifier='Album.B'
  assert.equal(await lib.resolve('net:Album.B'),null)
})
