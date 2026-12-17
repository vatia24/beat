import test from 'node:test'
import assert from 'node:assert/strict'
import {musicLibrary} from '../server/music.mjs'
import {artists, commons} from '../server/collections.mjs'

test('artist pages work offline, paginate and resolve without leaking MP3s',async()=>{
  const lib=musicLibrary(new Map(),()=>{throw Error()})
  assert.ok(artists.size>400)
  for(const name of ['Josh Woodward','Scott Buckley']){
    const one=await lib.search(name),two=await lib.search(name,2)
    assert.ok(one.more)
    assert.ok(one.results.length>=40)
    assert.ok(two.results.every(t=>!one.results.some(s=>s.id===t.id)))
    const t=one.results[0]
    assert.equal(t.playable,true)
    assert.equal((await lib.resolve(t.id)).url,undefined)
    assert.match(lib.lookup(t.id).url,/^https:\/\/www\.(joshwoodward\.com|scottbuckley\.com\.au)\/.+\.mp3$/i)
  }
})
test('Commons requires licensed long audio from the media host and handles tagged URLs',async()=>{
  const f={size:1200000,duration:120,url:'https://upload.wikimedia.org/wikipedia/commons/1/12/file.ogg?utm_source=commons',mime:'application/ogg',
    extmetadata:{Artist:{value:'<b>Artist</b>'},LicenseUrl:{value:'https://creativecommons.org/licenses/by-sa/4.0'}}}
  const fetcher=async()=>Response.json({query:{pages:[f,{...f,duration:5},{...f,url:'https://example.org/f.mp3'},{...f,extmetadata:{}}]
    .map((item,pageid)=>({title:'File:Example.ogg',pageid,imageinfo:[item]}))}})
  const rows=await commons(fetcher,'Example',null,1)
  assert.equal(rows.length,1)
  assert.equal(rows[0].artist,'Artist')
  assert.equal(rows[0].license,'https://creativecommons.org/licenses/by-sa/4.0/')
  assert.equal(rows[0].title,'Example')
})
