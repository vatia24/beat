import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../server/stream-log.mjs'
import { youtubePcm } from '../server/stream.mjs'

test('missing executables report errors without killing an unspawned child', async t => {
  const env = { ...process.env }
  t.after(() => { process.env = env })
  process.env.STREAM_PYTHON = 'missing-beatroom-test-python'
  process.env.FFMPEG_PATH = 'missing-beatroom-test-ffmpeg'
  const worker = youtubePcm('bqcPx0KRsRM')
  assert.equal(await worker.completed, false)
  worker.stop()
  assert.equal(worker.log.metrics.processes['yt-dlp'].error, 'executable_missing')
  assert.equal(worker.log.metrics.processes.ffmpeg.error, 'executable_missing')
})

test('recognizes provider failures separately from decoder failures', () => {
  assert.equal(classify('ERROR: Sign in to confirm you’re not a bot'), 'youtube_bot_check')
  assert.equal(classify('Unable to download: HTTP Error 403: Forbidden'), 'http_403')
  assert.equal(classify('HTTP error 429'), 'http_429')
  assert.equal(classify('No module named yt_dlp'), 'missing_yt_dlp')
  assert.equal(classify('pipe:0: Invalid data found when processing input'), 'invalid_input')
  assert.equal(classify('unexpected exit'), null)
})
