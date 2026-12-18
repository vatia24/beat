import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/youtube-auto-sync.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const { YouTubeAutoSync } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

test('small errors and single spikes do not cause YouTube seeks', () => {
  const controller = new YouTubeAutoSync()
  for (let at = 0; at < 15000; at += 350) {
    const target = at / 1000
    assert.equal(controller.sample(at, target, target + (at === 10500 ? 2 : 0.1), 180), null)
  }
})

test('correct persistent error promptly with one bounded follow-up', () => {
  const controller = new YouTubeAutoSync()
  let seeks = []
  for (let at = 0; at < 25000; at += 500) {
    const target = at / 1000
    const seek = controller.sample(at, target, target - 1, 180)
    if (seek !== null) seeks.push(seek)
  }
  assert.equal(seeks.length, 2)
  assert.ok(seeks[0] <= 2)
  assert.ok(seeks[1] - seeks[0] >= 8)
})

test('group mode ignores common lag but corrects persistent relative lag', () => {
  const sync = new YouTubeAutoSync()
  const seeks = []
  for (let t = 0; t < 18000; t += 350) {
    const target = t / 1000 - 0.7
    const seek = sync.sample(t, target, target - (t < 12000 ? 0.04 : 0.4), 240, 0.25)
    if (seek !== null) seeks.push(t)
  }
  assert.equal(seeks.length, 1)
  assert.ok(seeks[0] > 12000)
})

test('previous dead zone triggers a seek without waiting eight seconds',()=>{
  for(const offset of [0.19, -0.22, 0.7]){
    const sync=new YouTubeAutoSync()
    const result=[0,350,700,1050].map(t=>sync.sample(t,10,10+offset,120,1,Math.floor(t/700)))
    assert.deepEqual(result,[null,null,null,10])
  }
})
test('a stale group reply, unstable readings or a pause cannot cause an early seek',()=>{
  const sync=new YouTubeAutoSync()
  for(let t=0;t<1750;t+=350) assert.equal(sync.sample(t,10,11,120,1,42),null)
  for(let t=1750;t<4500;t+=350) assert.equal(sync.sample(t,10,t%700?11.3:11,120,1,t),null)
  for(const t of [6000,6350,6700]) assert.equal(sync.sample(t,10,11,120,1,t),null)
  assert.equal(sync.sample(7050,10,11,120,1,7050),10)
  assert.equal(sync.sample(7400,10,11,120,2,7400),null)
  assert.equal(sync.sample(7750,10,11,120,2,7750),null)
  assert.equal(sync.sample(8100,10,11,120,2,8100),null)
  assert.equal(sync.sample(8450,10,11,120,2,8450),10)
})

test('launch seeks a large persistent error early only with fresh references',()=>{
  const s=new YouTubeAutoSync()
  for(const at of [0,100,200,300]) assert.equal(s.sample(at,2,2.5,180,1,0,.08,true),null)
  assert.equal(s.sample(400,2,2.5,180,1,200,.08,true),2)
  assert.equal(s.sample(500,2,2.5,180,1,400,.08,true),null)
})
