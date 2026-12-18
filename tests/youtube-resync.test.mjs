import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/youtube-resync.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const { YouTubeResync } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))


test('manual sync corrects 80 ms and compensates residual only once',()=>{
  const run=new YouTubeResync(1,0,0.09)
  function series(start,error){
    let step
    for(let t=start;t<=start+1050;t+=350)
      step=run.sample(t,10+t/1000,10+t/1000+error,true,200)
    return step
  }
  assert.equal(series(0,-0.08).kind,'seek')
  const retry=series(2100,-0.06)
  assert.equal(retry.kind,'seek')
  assert.ok(Math.abs(retry.position-13.30)<1e-6)
  assert.equal(series(4200,-0.06).kind,'finish')
})
test('missing peer cannot trigger a seek and times out',()=>{
  const run=new YouTubeResync(1,0)
  for(let t=0;t<12000;t+=350) assert.equal(run.sample(t,NaN,t/1000,true,300).kind,'wait')
  assert.equal(run.expired(12000),true)
})

test('manual small lag uses one bounded acceleration, even when output worsens',()=>{
  const run=new YouTubeResync(1,0)
  const check=(at,delta)=>run.sample(at,10+at/1000,10+at/1000+delta,true,200,[0.75,1,1.25])
  const first=[0,350,700,1050].map(t=>check(t,-0.029)).at(-1)
  assert.deepEqual(first,{kind:'pulse',rate:1.25,duration:196})
  assert.equal([2100,2450,2800,3150].map(t=>check(t,-0.121)).at(-1).kind,'finish')
})
