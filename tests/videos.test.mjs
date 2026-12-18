import test from 'node:test'
import assert from 'node:assert/strict'
import { createBeatroomServer } from '../server/index.mjs'

test('music queries filter embeds, cache duplicates and keep the API key private', async t=>{
  const original=process.env.YOUTUBE_API_KEY
  process.env.YOUTUBE_API_KEY='test-secret'
  const app=createBeatroomServer()
  t.after(()=>{
    app.close()
    if (original===undefined) delete process.env.YOUTUBE_API_KEY
    else process.env.YOUTUBE_API_KEY=original
  })
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve))
  const request=global.fetch
  const upstream=t.mock.method(global,'fetch',async url=>{
    const params=new URL(url).searchParams
    assert.equal(params.get('videoEmbeddable'),'true')
    assert.equal(params.get('videoSyndicated'),'true')
    assert.equal(params.get('videoCategoryId'),'10')
    return Response.json({items:[{id:{videoId:'5NV6Rdv1a3I'},snippet:{title:'Get Lucky'}},{id:{videoId:'invalid'}}]})
  })
  for(const term of ['Daft','daft']){
    const res=await request('http://127.0.0.1:'+app.server.address().port+'/api/youtube/search?music=1&q='+term)
    const data=await res.json()
    assert.equal(data.results.length,1)
    assert.equal(data.results[0].title,'Get Lucky')
    assert.doesNotMatch(JSON.stringify(data),/test-secret/)
  }
  assert.equal(upstream.mock.callCount(),1)
})

test('successive searches can refine a query and return a retry delay after the burst',async t=>{
  const original=process.env.YOUTUBE_API_KEY
  process.env.YOUTUBE_API_KEY='test'
  const app=createBeatroomServer()
  t.after(()=>{
    app.close()
    if(original===undefined)delete process.env.YOUTUBE_API_KEY
    else process.env.YOUTUBE_API_KEY=original
  })
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve))
  const request=global.fetch
  t.mock.method(global,'fetch',async()=>Response.json({items:[]}))
  const url='http://127.0.0.1:'+app.server.address().port+'/api/youtube/search?q='
  for(const q of ['radio','radiohead','creep','starless','creep']) assert.equal((await request(url+q)).status,200)
  const limited=await request(url+'floyd')
  assert.equal(limited.status,429)
  const {retryMs}=await limited.json()
  assert.ok(retryMs>0&&retryMs<=5000)
})
