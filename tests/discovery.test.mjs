import test from 'node:test'
import assert from 'node:assert/strict'
import { musicLibrary } from '../server/music.mjs'
import { audiusTrack, edition, oml } from '../server/discovery.mjs'

const t={id:'G0wyE',title:'Track',duration:226,isrc:'GBABC1234567',user:{is_verified:true,name:'Artist'},
  is_available:true,is_streamable:true,is_stream_gated:false,access:{stream:true},
  license:'All rights reserved',permalink:'/Artist/track'}
test('Audius needs explicit public access, excludes gated, restricted and unverified uploads',()=>{
  assert.equal(audiusTrack(t,{}).license,oml)
  for(const patch of [{access:{}},{user:{is_verified:false}},{is_available:false},{is_stream_gated:true},
    {allowed_api_keys:['key']},{license:'Attribution-NonCommercial CC BY-NC'},{is_unlisted:true},{is_delete:true},{ddex_app:'a'}]){
    assert.equal(audiusTrack({...t,...patch},{}).url,undefined)
  }
  assert.equal(edition('Song (Tribute Cover)'),'cover')
  assert.equal(edition('Song (Remix)'),'remix')
  assert.equal(edition('Song (Live at Wembley)'),'live')
})
test('exact cross-catalog match, no preview URLs or duration mismatches, recheck revoked access',async()=>{
  let enabled=true
  const lib=musicLibrary(new Map(),async url=>{
    if(url.includes('audius.co'))return Response.json({data:enabled?[t]:{...t,is_available:false}})
    if(url.includes('deezer.com'))return Response.json({data:[226,55].map((duration,i)=>({...t,id:i+1,duration,artist:{name:'Artist'},preview:'private-url'}))})
    if(url.includes('musicbrainz.org'))return Response.json({recordings:[{id:'c4f00000-ffff-4777-8777-000000000000',title:'Track',length:226000,'artist-credit':[{name:'Artist'}],isrcs:[t.isrc]}]})
    if(url.includes('hearthis.at'))return Response.json([{id:'17',title:'Track',private:'0',permalink_url:'https://hearthis.at/user/track/',stream_url:'https://hearthis.at/private-url'}])
    throw Error()
  },'')
  const {results}=await lib.search('Artist Track')
  assert.equal(results[0].id,'au:G0wyE')
  assert.equal(results.find(r=>r.source==='MusicBrainz').matchId,'au:G0wyE')
  assert.equal(results.find(r=>r.id==='dz:1').matchId,'au:G0wyE')
  assert.equal(results.find(r=>r.id==='dz:2').matchId,undefined)
  assert.equal(results.find(r=>r.id==='ht:17').playable,false)
  assert.doesNotMatch(JSON.stringify(results),/private-url|app_name/)
  enabled=false
  assert.equal((await lib.resolve('au:G0wyE')).playable,false)
})

test('offline rock index keeps studio recordings discoverable and does not invent a stream',async()=>{
  const lib=musicLibrary(new Map(),async()=>{throw Error('offline')},'')
  const {results}=await lib.search('Pink Floyd – Time')
  assert.equal(results[0].isrc,'GBN9Y1100079')
  assert.equal(results[0].playable,false)
  assert.equal(results[0].url,undefined)
})
