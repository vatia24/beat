import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/youtube-timing.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const { pulseBudget, RatePulse, YouTubeTiming, OutputEstimate } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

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
test('rate pulse follows stable signed drift with a cooldown, bound and supported rates only',()=>{
  const p = new RatePulse()
  const rates = [0.5,0.75,1,1.25,1.5]
  const run=(t,error,r=rates)=>Array.from({length:5},(_,i)=>p.plan(t+i*350,error,r)).at(-1)
  assert.equal(run(0,20),undefined)
  assert.equal(run(2000,-100,[1]),undefined)
  assert.deepEqual(run(4000,-50),{rate:1.25,duration:136})
  assert.equal(run(6000,50),undefined)
  assert.equal(run(14000,110),undefined) // sign reversal triggers braking
  assert.deepEqual(run(21000,110),{rate:0.75,duration:280})
  assert.equal(run(25000,500),undefined)
})

test('ineffective acceleration is lengthened once then backs off',()=>{
  const pulse=new RatePulse()
  const run=t=>Array.from({length:5},(_,i)=>pulse.plan(t+i*350,-30,[1,1.25])).at(-1)
  assert.equal(run(0).duration,82)
  run(2600)
  assert.equal(run(8000).duration,164)
  run(10600)
  assert.equal(run(16000),undefined)
  pulse.restart()
  assert.equal(run(17000).duration,82)
})

test('output estimate waits for a stable device and forgets stale or implausible delays',()=>{
  const e = new OutputEstimate()
  for(const n of [15,16,14,15]) assert.equal(e.read(n),null)
  assert.equal(e.read(15),15)
  assert.equal(e.read(16),15)
  assert.equal(e.read(42),null)
  for(const n of [42,43,41]) assert.equal(e.read(n),null)
  assert.equal(e.read(42),42)
  for(const bad of [null,0,NaN,-1,Infinity,101,18]) assert.equal(e.read(bad),null)
})

test('fine adjustment needs nine consistent readings and ignores near-zero jitter',()=>{
  const p=new RatePulse()
  const sample=(i,x)=>p.plan(i*350,x,[0.75,1,1.25],true)
  for(let i=0;i<12;i++) assert.equal(sample(i,11),undefined)
  for(let i=12;i<20;i++) assert.equal(sample(i,-17),undefined)
  assert.equal(sample(20,-17).rate,1.25)
})

test('alternating 40/48 ms buffers do not repeatedly switch compensation on and off',()=>{
  const e=new OutputEstimate()
  for(const n of [48,48,40,48]) assert.equal(e.read(n),null)
  const locked=e.read(40)
  assert.ok(locked >= 40 && locked <= 48)
  for(const n of [48,40,40,48,40,48,48,48,48,48]) assert.equal(e.read(n),locked)
  assert.equal(e.read(70),null)
})

test('a 13ms reading does not mask a persistent 16ms lag',()=>{
  const p=new RatePulse()
  const attempts=[16,15,17,13,16,15,17,15,16].map((x,i)=>p.plan(i*350,-x,[1.25,1],true))
  assert.ok(attempts.slice(0,8).every(x=>x===undefined))
  assert.equal(attempts[8].rate,1.25)
})

test('launch waits for independent reports and factors in switching loss',()=>{
  const attempt=(error,stale=false)=>{
    const p=new RatePulse()
    return [0,100,200,300].map(t=>p.plan(t,error,[0.75,1,1.25],true,stale?0:t)).at(-1)
  }
  assert.equal(attempt(50,true),undefined)
  assert.deepEqual(attempt(50),{rate:0.75,duration:120})
  assert.deepEqual(attempt(-50),{rate:1.25,duration:280})
  assert.equal(attempt(-6),undefined)
})
test('learn launch delay before the first fast correction',()=>{
  const t=new YouTubeTiming()
  t.begin('start',1,0,0)
  for(const elapsed of [650,750,850,950]) t.observe(1,elapsed,(elapsed-420)/1000)
  assert.equal(t.lead('start'),420)
})

test('a delayed confirmation never extends a speed change',()=>{
  assert.equal(pulseBudget(100,140,110),140)
  assert.equal(pulseBudget(100,140,230),28)
  assert.equal(pulseBudget(100,140,420),0)
})
test('unstable signed reports and a harmful acceleration cannot produce a correction loop',()=>{
  const p=new RatePulse()
  const plan=(t,x)=>p.plan(t,x,[0.75,1,1.25],true,t)
  for(let t=0;t<1200;t+=100)assert.equal(plan(t,t%200 ? -100 : 89),undefined)
  for(let t=1200;t<1500;t+=100)assert.equal(plan(t,-29),undefined)
  assert.equal(plan(1500,-29).rate,1.25)
  for(let t=2200;t<10000;t+=100)assert.equal(plan(t,-121),undefined)
  assert.ok(p.braking(10000))
})
