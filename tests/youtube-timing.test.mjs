import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/youtube-timing.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const { YouTubeTiming, OutputEstimate, SyncWindow } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

test('start, resume and seek learn independent settled delays', () => {
  const t = new YouTubeTiming()
  for (const [kind, delay] of [['start',610], ['resume',320], ['seek',106]]) {
    t.begin(kind, 2, 3000, 10)
    for (const elapsed of [150,1100,1450,1800,2150]) t.observe(2,3000+elapsed,10+(elapsed-delay)/1000)
  }
  assert.deepEqual(['start','resume','seek'].map(k=>t.lead(k)),[610,320,106])
})
test('stale versions, buffering and unstable readings cannot poison timing', () => {
  const t = new YouTubeTiming()
  const initial = t.lead('start')
  for(const [v,delay] of [[3,610],[2,1400],[2,610]]){
    t.begin('start',2,0,0)
    for (const elapsed of [1100,1450,1800,2150]) t.observe(v,elapsed,(elapsed-delay+(elapsed===1800?100:0))/1000)
  }
  assert.equal(t.lead('start'),initial)
})
test('output estimate waits for a stable device and forgets stale or implausible delays',()=>{
  const e = new OutputEstimate()
  for(const n of [15,16,14,15]) assert.equal(e.read(n),null)
  assert.equal(e.read(15),15)
  assert.equal(e.read(16),15)
  assert.equal(e.read(42),null)
  for(const n of [42,43,41]) assert.equal(e.read(n),null)
  assert.equal(e.read(42),42)
  for(const bad of [null,0,NaN,-1,Infinity,1001,18]) assert.equal(e.read(bad),null)
})

test('alternating 40/48 ms buffers do not repeatedly switch compensation on and off',()=>{
  const e=new OutputEstimate()
  for(const n of [48,48,40,48]) assert.equal(e.read(n),null)
  const locked=e.read(40)
  assert.ok(locked >= 40 && locked <= 48)
  for(const n of [48,40,40,48,40,48,48,48,48,48]) assert.equal(e.read(n),locked)
  assert.equal(e.read(70),null)
})

test('learn launch delay before the first fast correction',()=>{
  const t=new YouTubeTiming()
  t.begin('start',1,0,0)
  for(const elapsed of [650,750,850,950]) t.observe(1,elapsed,(elapsed-420)/1000)
  assert.equal(t.lead('start'),420)
})

test('small corrections require repeatable seek measurements, isolated from paused seeks',()=>{
  const t=new YouTubeTiming()
  for(const [kind,delay] of [['seek',85],['seek',86],['scheduled',77],['seek',87],['seek',120]]){
    t.begin(kind,2,0,0)
    for(const ms of [700,800,900,1000])t.observe(2,ms,(ms-delay)/1000)
    assert.equal(t.precisionSeek(),delay===87)
  }
  assert.equal(t.lead('scheduled'),77)
})

test('latency jitter around 100 ms does not alternate between locked and unknown',()=>{
  const estimate = new OutputEstimate()
  for(let i=0;i<8;i++) assert.equal(estimate.read(i%2 ? 99 : 101),null)
  for(let i=0;i<20;i++) assert.equal(estimate.read(i%2 ? 99 : 101),100)
})

test('large wireless output needs a longer stable window, then tracks a route change',()=>{
  const estimate = new OutputEstimate()
  for(const ms of [180,184,180,181,180,180,179,180]) assert.equal(estimate.read(ms),null)
  assert.equal(estimate.read(180),180)
  for (const ms of [180,182,179]) assert.equal(estimate.read(ms),180)
  for(let i=0;i<4;i++) assert.equal(estimate.read(20),null)
  assert.equal(estimate.read(20),20)
  for(let i=0;i<40;i++) assert.equal(estimate.read(i%2 ? 150 : 220),null)
})

test('cold join learns a separate delay without changing warm seeks',()=>{
  const t=new YouTubeTiming()
  t.begin('join',1,0,12)
  for(const ms of [680,760,840,920])t.observe(1,ms,12+(ms-392)/1000)
  assert.equal(t.lead('join'),392)
  assert.equal(t.lead('seek'),90)
  assert.equal(t.lead('start'),500)
})

test('sync diagnostics separate launch, deduplicate, expose gaps and reset per play command', () => {
  const stats = new SyncWindow()
  stats.record(2,400, -43)
  stats.record(2,400, 100)
  for(let i=0;i<20;i++) stats.record(2,5000+i*300,i===0 ? 90 : -6)
  assert.deepEqual(stats.read(16000),{start:'43 ms (n=1)', steady:'6 ms (n=20)',gap:5300})
  stats.record(3,8000,3)
  stats.record(2,9000,100)
  assert.deepEqual(stats.read(8200),{start:'—',steady:'3 ms (n=1)',gap:200})
})
