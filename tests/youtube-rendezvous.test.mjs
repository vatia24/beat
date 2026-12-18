import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/youtube-rendezvous.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const { ScheduledSeek } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

test('wait for PAUSED then seek once and trigger play on the session deadline',()=>{
  const job = new ScheduledSeek(3,5000,100,12.082,190)
  assert.equal(job.step(5000,100,1,11).kind,'wait')
  assert.deepEqual(job.step(5020,120,2,11),{kind:'seek',position:12.272})
  assert.equal(job.step(5100,200,2,12.272).kind,'wait')
  assert.equal(job.step(5190,290,2,12.272).kind,'play')
})
test('use measured landing for small keyframe error, fall back on a miss or a lost clock',()=>{
  const job = new ScheduledSeek(1,0,0,10,200)
  job.step(10,10,2,0)
  assert.equal(job.step(200,200,2,10.22).kind,'wait')
  assert.equal(job.step(221,221,2,10.22).kind,'play')
  assert.equal(job.step(210,210,2,8).kind,'fallback')
  assert.equal(job.step(null,210,2,10.2).kind,'fallback')
  assert.equal(job.step(400,400,2,10.2).kind,'fallback')
  assert.equal(new ScheduledSeek(1,0,0,10,200).step(201,201,1,10).kind,'fallback')
})
