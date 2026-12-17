import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../server/stream-log.mjs'

test('recognizes provider failures separately from decoder failures', () => {
  assert.equal(classify('ERROR: Sign in to confirm you’re not a bot'), 'youtube_bot_check')
  assert.equal(classify('Unable to download: HTTP Error 403: Forbidden'), 'http_403')
  assert.equal(classify('HTTP error 429'), 'http_429')
  assert.equal(classify('No module named yt_dlp'), 'missing_yt_dlp')
  assert.equal(classify('pipe:0: Invalid data found when processing input'), 'invalid_input')
  assert.equal(classify('unexpected exit'), null)
})
