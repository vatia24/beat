import test from 'node:test'
import assert from 'node:assert/strict'
import { youtubeGroup, suspendYoutube, startupExtension } from '../server/youtube-group.mjs'

function fixture(){
  const [guest,host,third,fourth] = [{},{},{},{}]
  const room={members:new Set([guest,host,third,fourth]), sockets:new Map([[host,{role:'host'}]]),
    state:{videoId:'music',version:4,playing:true,anchorServerMs:1000,anchorMediaSec:10}}
  const sample=(socket,offset,at=3000,delay=50,extra={})=>youtubeGroup(room,socket,
    {videoId:'music',version:4,at,position:10+(at-1000)/1000+offset,...extra},at+delay)
  return {guest,host,third,fourth,room,sample}
}

test('pair compares signed offsets at different capture times and only guest follows',()=>{
  const {guest,host,sample}=fixture()
  assert.equal(sample(guest,-1).follow,false)
  const pair=sample(host,-0.5,3250,130)
  assert.equal(pair.median,-0.75)
  assert.equal(pair.follow,false)
  const next=sample(guest,-1,3750)
  assert.equal(next.reference,-0.5)
  assert.equal(next.follow,true)
})
test('median rejects a single outlier and supports even groups',()=>{
  const {guest,host,third,fourth,sample}=fixture()
  sample(guest,-0.75)
  sample(host,-0.5)
  const g=sample(third,5)
  assert.equal(g.reference,-0.5)
  assert.equal(g.follow,true)
  assert.equal(sample(fourth,-1).reference,-0.625)
})
test('expired, stale, invalid and burst samples cannot steer the group',()=>{
  const {guest,host,third,fourth,room,sample}=fixture()
  sample(guest,-1)
  assert.equal(sample(guest,0,3100),undefined)
  assert.equal(sample(host,0,3300,0,{version:3}),undefined)
  assert.equal(sample(third,NaN),undefined)
  assert.equal(sample(fourth,-1,3100,1800),undefined)
  assert.equal(sample(host,-1,5200).count,1)
  room.state.playing=false
  assert.equal(sample(host,0,6000),undefined)
})

test('manual host uses the other player and cannot pull the guest along',()=>{
  const {guest,host,sample}=fixture()
  sample(guest,-0.5)
  const g=sample(host,0,3100,10,{correcting:true})
  assert.equal(g.peerReference,-0.5)
  assert.equal(g.deltaMs,500)
  assert.equal(sample(guest,-0.5,3800).follow,false)
  assert.equal(sample(host,0,5600).peerAt,null)
})
test('trim survives automatic comparison and outliers can still recover',()=>{
  const {guest,host,sample}=fixture()
  sample(host,0)
  assert.equal(sample(guest,0.1,3100,50,{trimMs:100}).deltaMs,0)
  const lost=sample(guest,32,3800)
  assert.equal(lost.follow,true)
  assert.equal(lost.reference,0)
  assert.equal(sample(host,0,3900).peerReference,null)
})

test('slower output plays ahead, manual trim is additive and raw position stays visible',()=>{
  const {guest,host,sample}=fixture()
  sample(host,0,3000,0,{outputMs:10})
  const g=sample(guest,0.075,3200,0,{outputMs:60,trimMs:25})
  assert.equal(g.reference,0.05)
  assert.equal(g.rawDeltaMs,75)
  assert.equal(Math.abs(g.deltaMs),0)
  assert.equal(g.outputShiftMs,50)
  const h=sample(host,0,3700,0,{outputMs:10,correcting:true})
  assert.equal(h.outputShiftMs,-50)
  assert.ok(Math.abs(h.peerReference)<1e-6)
})
test('unknown latency never acts like a zero-latency device and differential is capped',()=>{
  const {guest,host,sample}=fixture()
  sample(host,0,3000,0,{outputMs:2})
  assert.equal(sample(guest,0,3000,0,{outputMs:0}).outputShiftMs,null)
  assert.equal(sample(guest,0,3500,0,{outputMs:95}).reference,0.093)
  assert.equal(sample(guest,0,4000,0,{outputMs:null}).reference,0)
  sample(host,0,4300,0,{outputMs:2})
  assert.equal(sample(guest,0,4500,0,{outputMs:500}).reference,0.498)
})

test('countdown compares output estimates before play without contaminating playback',()=>{
  const {host,guest,sample,room}=fixture()
  const prepare=(peer,at,outputMs)=>sample(peer,0,at,0,{position:null,outputMs})
  assert.equal(prepare(guest,100,60),undefined)
  prepare(host,130,10)
  assert.equal(prepare(guest,320,60).shiftMs,50)
  assert.equal(prepare(guest,530,95).shiftMs,85)
  assert.equal(guest.youtube,undefined)
  room.state.version++
  assert.equal(prepare(guest,800,60),undefined)
})
test('fast reports are bounded and return to normal after startup',()=>{
  const {guest,sample}=fixture()
  assert.ok(sample(guest,0,1200))
  assert.equal(sample(guest,0,1250),undefined)
  assert.ok(sample(guest,0,1400))
  assert.ok(sample(guest,0,8000))
  assert.equal(sample(guest,0,8200),undefined)
})

test('wireless speaker on either side: first beat, raw position, projected residual and cap',()=>{
  for (const [a,b,lead] of [[20,210,190],[210,20,-190],[20,830,500],[910,20,-500],[225,225,0]]) {
    const {host,guest,sample}=fixture()
    sample(host,0,120,0,{position:null,outputMs:a})
    assert.equal(sample(guest,0,220,0,{position:null,outputMs:b}).shiftMs,lead)
    sample(host,0,3100,0,{outputMs:a})
    const result=sample(guest,lead/1000,3200,0,{outputMs:b})
    assert.equal(result.rawDeltaMs,lead)
    assert.ok(Math.abs(result.deltaMs)<=1)
    assert.equal(result.outputShiftMs,lead)
    assert.equal(result.follow,true)
    assert.equal(sample(host,0,3500,0,{outputMs:a}).follow,false)
    assert.equal(sample(guest,0,3600,0,{outputMs:1001}).outputShiftMs,null)
  }
})

test('an unknown third route cannot dilute a measured pair',()=>{
  const {host,guest,third,sample}=fixture()
  sample(host,0,3100,0,{outputMs:25})
  sample(third,0,3150,0,{outputMs:null})
  const result=sample(guest,0,3200,0,{outputMs:225})
  assert.equal(result.reference,.2)
  assert.equal(result.deltaMs,-200)
  assert.equal(sample(host,0,3500,0,{outputMs:25}).follow,false)
})

test('late join learns peer offset before play, cannot steer the host or reuse a stale reference',()=>{
  const {host,guest,sample}=fixture()
  sample(host,-.25,3000,0,{outputMs:20})
  const hint=sample(guest,0,3300,0,{position:null,outputMs:210})
  assert.equal(hint.type,'youtubeJoinHint')
  assert.equal(hint.unadjusted,-.25)
  assert.ok(Math.abs(hint.reference+.06)<1e-6)
  assert.equal(guest.youtube,undefined)
  assert.equal(sample(guest,0,3350,0,{position:null}),undefined)
  assert.equal(sample(guest,0,3900,0,{position:null}).reference,-.25)
  assert.equal(sample(guest,0,4500,0,{position:null}),undefined)
  assert.equal(sample(host,0,4600).count,1)
})

test('stalled host cannot drag a healthy guest back and must rejoin it',()=>{
  const {host,guest,sample}=fixture()
  sample(host,-3,3000,0)
  const healthy=sample(guest,0,3100,0)
  assert.equal(healthy.follow,false)
  assert.equal(healthy.reference,0)
  const recovery=sample(host,-3,3400,0)
  assert.equal(recovery.follow,true)
  assert.equal(recovery.deltaMs,-3000)
  sample(guest,0,3500,0)
  assert.equal(sample(host,0,3750,0).reference,0)
})

test('correction transitions bypass throttling, expired or old version peers cannot steer',()=>{
  const {host,guest,room,sample}=fixture()
  sample(host,0,3000,0)
  sample(guest,.1,3020,0)
  suspendYoutube(room,guest,{videoId:'music',version:3})
  assert.equal(guest.youtube.correcting,false)
  sample(guest,.1,3030,0,{correcting:true})
  assert.equal(guest.youtube.correcting,true)
  assert.equal(sample(host,0,3300,0).peerAt,null)
  sample(guest,.2,3400,0)
  assert.equal(sample(host,0,3650,0).peerAt,null)
  assert.equal(sample(guest,.2,4700,0).follow,false)
})

test('one reference for diagnostics, automatic correction and late joins',()=>{
  const {host,guest,third,fourth,sample}=fixture()
  sample(host,0,3000,0)
  sample(guest,0,3050,0)
  const outlier=sample(third,.2,3100,0)
  assert.equal(outlier.deltaMs,200)
  const stable=sample(host,0,3300,0)
  assert.equal(stable.deltaMs,0)
  assert.equal(stable.reference,stable.peerReference)
  assert.equal(sample(fourth,0,3400,0,{position:null}).reference,stable.reference)
})

test('a single unprepared listener can request bounded startup grace only before the deadline',()=>{
  const {host,guest,sample,room}=fixture()
  room.state.anchorServerMs=3200
  room.state.anchorMediaSec=0
  sample(host,0,1200,0,{position:null,ready:true})
  assert.equal(startupExtension(room,1300),0)
  sample(guest,0,1250,0,{position:null,ready:false})
  assert.equal(startupExtension(room,1400),1100)
  assert.equal(startupExtension(room,1850),0)
  sample(guest,0,1500,0,{position:null,ready:true})
  assert.equal(startupExtension(room,1600),0)
})

test('groups of 2, 3, 5 and 10 agree on a normalized timeline with mixed output delays',()=>{
  for(const size of [2,3,5,10]){
    const {room,host,sample}=fixture()
    const clients=[host,...Array.from({length:size-1},()=>({}))]
    room.members=new Set(clients)
    for(let round=0;round<3;round++)clients.forEach((c,i)=>{
      const g=sample(c,i*.03,3000+round*300+i,0,{outputMs:20+i*30})
      if(round) {
        assert.equal(g.count,size)
        assert.ok(Math.abs(g.reference-i*.03)<1e-6)
        assert.ok(Math.abs(g.deltaMs)<=1)
      }
    })
  }
})
