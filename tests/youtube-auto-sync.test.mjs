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

test('persistent error retries with increasing spacing', () => {
  const controller = new YouTubeAutoSync()
  let seeks = []
  for (let at = 0; at < 25000; at += 500) {
    const target = at / 1000
    const seek = controller.sample(at, target, target - 1, 180)
    if (seek !== null) seeks.push(seek)
  }
  assert.equal(seeks.length, 4)
  assert.ok(seeks[0] <= 2)
  assert.ok(seeks[3]-seeks[2] > seeks[2]-seeks[1])
})

test('group mode ignores common lag but corrects persistent relative lag', () => {
  const sync = new YouTubeAutoSync()
  const seeks = []
  for (let t = 0; t < 18000; t += 350) {
    const target = t / 1000 - 0.7
    const seek = sync.sample(t, target, target - (t < 12000 ? 0.04 : 0.4), 240, 0.25)
    if (seek !== null) seeks.push(t)
  }
  assert.equal(seeks.length, 2)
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

test('at 1x a -222 ms error then -40 ms residual uses damped feedback and recovers from a larger residual',()=>{
  const s = new YouTubeAutoSync()
  const commands=[]
  for(let t=0;t<=8500;t+=100){
    const target=20+t/1000
    const error=t<1100 ? -.222 : t<2700 ? -.040 : -.137
    const seek=s.sample(t,target,target+error,200,4,t,.032,true,.09)
    if(seek!==null)commands.push([t,Math.round((seek-target)*1000)])
  }
  assert.deepEqual(commands,[[300,90],[1900,116],[4400,90]])
})
test('stable small offset, stale reference and changing signs never produce a seek',()=>{
  const s=new YouTubeAutoSync()
  for(let t=0;t<=8000;t+=100){
    const error=t<2000 ? -.029 : t<4000 ? (t%200 ? -.1 : .089) : -.222
    assert.equal(s.sample(t,2,2+error,180,1,Math.min(t,3900),.032,true,.09),null)
  }
})
test('a settled lead compensates in the opposite direction and stable playback re-arms',()=>{
  const s=new YouTubeAutoSync()
  const commands=[]
  for(let t=0;t<=7000;t+=100){
    const error=t<1100 ? .222 : t<2200 ? .04 : t<5000 ? .004 : -.11
    const seek=s.sample(t,2,2+error,180,1,t,.032,true,.09)
    if(seek!==null)commands.push(Math.round((seek-2)*1000))
  }
  assert.deepEqual(commands,[90,64,90])
})

test('a new sustained interruption recovers even if prior compensation failed',()=>{
  const s=new YouTubeAutoSync()
  const commands=[]
  for(let t=0;t<9500;t+=100){
    const error=t<1100 ? -.222 : t<2400 ? -.040 : t<7700 ? -.137 : .105
    if (s.sample(t,10,10+error,200,4,t,.03,true,.09)!==null) commands.push(t)
    if(t===6000)assert.equal(s.holding,true)
  }
  assert.ok(commands.length>=3)
  assert.ok(commands.at(-1)>7700)
})

test('a -222 ms stall just after an unrelated 30 ms correction does not wait eight seconds',()=>{
  const s=new YouTubeAutoSync()
  const seeks=[]
  for(let t=0;t<=4200;t+=100){
    const error=t<1200 ? -.035 : t<1600 ? .005 : -.222
    if(s.sample(t,20,20+error,200,1,t,.03,true,.09)!==null)seeks.push(t)
  }
  assert.equal(seeks.length,2)
  assert.ok(seeks[1]-1600<1500)
})

test('only substantial errors pause, with a separate lead used for that path',()=>{
  const run=(error,band,ref=t=>t)=>{
    const s=new YouTubeAutoSync()
    for(let t=0;t<1000;t+=50) {
      const result=s.sample(t,10,10+error,200,1,ref(t),band,true,.09,.082)
      if(result!=null)return [t,result,s.usePause]
    }
    return null
  }
  assert.deepEqual(run(-.222,.025),[150,10.082,true])
  assert.deepEqual(run(.045,.025),[250,10.09,false])
  assert.equal(run(.020,.025),null)
  assert.equal(run(.020,.018,t=>Math.min(1,t)),null)
  assert.deepEqual(run(.020,.018),[600,10.09,false])
})

function observe(sync, from, to, ms, track=1, buffered=true, version=1, reference=t=>t) {
  const commands=[]
  for(let t=from;t<to;t+=300){
    const error=typeof ms==='function'?ms(t):ms
    const seek=sync.sample(t,10,10+error/1000,200,version,reference(t),.018,false,.09,.082,track,buffered)
    if(seek!=null)commands.push([t,seek,sync.usePause,sync.usedFinePause])
  }
  return commands
}

test('stable small errors get repeated buffered corrections with bounded feedback',()=>{
  for (const ms of [-24,-15,6,10,17,20]){
    const s=new YouTubeAutoSync()
    const actions=observe(s,0,95000,ms)
    assert.deepEqual(actions[0],[3600,10.082,true,true])
    assert.ok(actions.length>=3 && actions.length<=5)
    assert.ok((actions[1][1]-10.082)*ms<0)
    assert.ok(Math.abs(actions[1][1]-10.082)<=.01201)
    assert.deepEqual(observe(s,95000,150000,5),[])
  }
})
test('150 ms polling recovers a persistent 40 ms miss even after two attempts',()=>{
  const s=new YouTubeAutoSync(), times=[]
  for(let t=0;t<40000;t+=150){
    const seek=s.sample(t,10,9.96,180,1,Math.floor(t/300)*300,.025,false,.09,.082,1,true,-40)
    if(seek!=null) times.push([t,s.usePause])
  }
  assert.deepEqual(times[0],[750,false])
  assert.ok(times.length>=3 && times[2][1])
})
test('a new major stall bypasses the fine cooldown',()=>{
  const s=new YouTubeAutoSync()
  assert.equal(observe(s,0,4500,9).length,1)
  assert.equal(observe(s,4500,7200,-210).length,1)
})
test('no precision pause on jitter, stale samples, shallow buffers or a short plateau',()=>{
  const s=new YouTubeAutoSync()
  for(const ms of [0,4,5,t=>t%600?18:-18,t=>t%600?13:22])
    assert.deepEqual(observe(s,0,9000,ms),[])
  assert.deepEqual(observe(s,10000,20000,17,1,true,1,()=>123),[])
  assert.deepEqual(observe(s,20000,30000,17,1,false),[])
  assert.deepEqual(observe(s,30000,33000,17),[])
  s.reset()
  assert.deepEqual(observe(s,33000,36000,17),[])
})
test('manual sync delays refinement and rapid track changes share a cooldown',()=>{
  const s=new YouTubeAutoSync()
  s.interrupted(0)
  assert.deepEqual(observe(s,0,18000,-18),[[8100,10.082,true,true]])
  assert.deepEqual(observe(s,18000,19800,17,2,true,2),[])
  assert.deepEqual(observe(s,19800,27000,17,2,true,2),[[21600,10.082,true,true]])
})

test('a few outliers in a steady two-player trace do not prevent refinement',()=>{
  const s=new YouTubeAutoSync()
  const trace=[17,18,13,16,20,17,18,19,24,15,19,16,17,18,17,16,19]
  const commands=trace.map((ms,i)=>s.sample(i*310,10,10.017,200,1,i*310,.025,false,.09,.082,1,true,ms))
  assert.deepEqual(commands.filter(x=>x!=null),[10.082])
})

test('initial wireless bias can settle early only with repeated fresh observations',()=>{
  function run(error,ref=t=>t) {
    const sync=new YouTubeAutoSync()
    for(let t=0;t<=2600;t+=180){
      if(sync.sample(t,10,10+error/1000,120,1,ref(t),.025,true,.09,.082,1,true,error)!=null)return t
    }
    return null
  }
  assert.equal(run(16),1800)
  assert.equal(run(7),null)
  assert.equal(run(16,()=>1),null)
})

test('16 ms plateau can converge at lower peer report rates without reusing samples',()=>{
  for(const interval of [100,200,300,600]){
    const sync=new YouTubeAutoSync()
    let correction=null
    for(let at=0;at<6000;at+=50){
      const ref=Math.floor(at/interval)*interval
      if(sync.sample(at,20,20.016,100,1,ref,.025,true,.09,.082,1,true,16)!=null){correction=at;break}
    }
    assert.ok(correction>=1700 && correction<=2550,String(interval)+'ms: '+correction)
  }
})
