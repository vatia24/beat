import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../server/stream-log.mjs'
import { Readable } from 'node:stream'
import { httpsPcm } from '../server/stream.mjs'

test('missing executables report errors without killing an unspawned child', async t => {
  const env = { ...process.env }
  t.after(() => { process.env = env })

  process.env.FFMPEG_PATH = 'missing-beatroom-test-ffmpeg'
  const worker = httpsPcm(null,Readable.from([]))
  assert.equal(await worker.completed, false)
  worker.stop()
  assert.equal(worker.log.metrics.processes.ffmpeg.error, 'executable_missing')
})

test('recognizes provider failures separately from decoder failures', () => {
  assert.equal(classify('Unable to download: HTTP Error 403: Forbidden'), 'http_403')
  assert.equal(classify('HTTP error 429'), 'http_429')
  assert.equal(classify('pipe:0: Invalid data found when processing input'), 'invalid_input')
  assert.equal(classify('unexpected exit'), null)
})
