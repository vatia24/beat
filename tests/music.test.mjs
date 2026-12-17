import test from 'node:test'
import assert from 'node:assert/strict'
import { musicLibrary,hostRecord } from '../server/music.mjs'

test('isolates provider failure and only offers eligible HTTPS tracks for room playback', async () => {
  let calls=0
  const library=musicLibrary(new Map(), async url=>{
    if (url.includes('archive.org')) return Response.json({response:{docs:[]}})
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
