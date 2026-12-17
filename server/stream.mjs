import { spawn } from 'node:child_process'
import { resolve, delimiter } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { streamLog } from './stream-log.mjs'

const segmentBytes = 24000 * 4
const ahead = 40
const retain = 12

export function youtubePcm(videoId) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('Invalid video')
  const log = streamLog()
  log.event('start')
  const options = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  const nativeRender = process.env.RENDER === 'true' && !process.env.BEATROOM_DOCKER
  const env = nativeRender ? {
    ...process.env,
    PYTHONPATH: resolve('.media/python'),
    PATH: resolve('.media/node_modules/.bin') + delimiter + process.env.PATH,
  } : process.env
  const source = spawn(process.env.STREAM_PYTHON || (nativeRender ? 'python3' : 'python'), [
    '-m', 'yt_dlp', '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-progress',
    '--socket-timeout', '10', '--retries', '1', '--extractor-retries', '1',
    '--match-filters', '!is_live', '-f', 'bestaudio', '-o', '-',
    'https://www.youtube.com/watch?v=' + videoId
  ], { ...options, env })
  const decoder = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'pipe',
    '-i', 'pipe:0', '-map', '0:a:0', '-ar', '48000', '-ac', '2',
    '-f', 's16le', 'pipe:1'
  ], { ...options, stdio: ['pipe', 'pipe', 'pipe'] })
  log.observe('yt-dlp', source)
  log.observe('ffmpeg', decoder)
  source.stdout.on('data', chunk => log.bytes('sourceBytes', chunk.length))
  function stop() {
    for (const child of [decoder, source]) {
      if (child.pid && child.exitCode === null && child.signalCode === null && !child.killed) child.kill('SIGKILL')
    }
  }
  const exits = [source, decoder].map(child => new Promise(resolve => {
    child.on('error', () => { stop(); resolve(false) })
    child.on('close', code => { if (code !== 0) stop(); resolve(code === 0) })
  }))
  decoder.stdin.on('error', err => { log.event('decoder_stdin', { code: err.code }); stop() })
  source.stdout.on('error', err => { log.event('source_stdout', { code: err.code }); stop() })
  source.stdout.pipe(decoder.stdin)
  return { pcm: decoder.stdout, log, stop, completed: Promise.all(exits).then(values => values.every(Boolean)) }
}

export function startStream(worker, position) {
  const cache = new Map()
  let index = 0
  let endFrame = null
  let failed = false
  let released = false
  let progress = Date.now()
  const watchdog = setInterval(() => {
    if (Date.now() - progress > 45000) fail('no_progress')
  }, 1000).unref()
  function fail(reason = 'pipeline_failed') {
    if (failed || released) return
    if (worker.log) {
      worker.log.metrics.failure = reason
      worker.log.event('failure', { ...worker.log.metrics, segments: index })
    }
    failed = true
    clearInterval(watchdog)
    worker.stop()
  }
  async function produce() {
    let pending = Buffer.allocUnsafe(segmentBytes)
    let filled = 0
    try {
      for await (const chunk of worker.pcm) {
        worker.log?.bytes('pcmBytes', chunk.length)
        let cursor = 0
        while (cursor < chunk.length) {
          while (!released && !failed && index >= Math.floor(position() * 2) + ahead) {
            progress = Date.now()
            await delay(100)
          }
          if (released || failed) return
          const copied = chunk.copy(pending, filled, cursor)
          cursor += copied
          filled += copied
          progress = Date.now()
          if (filled === segmentBytes) {
            cache.set(index++, pending)
            if (index === 10) worker.log?.event('buffer_ready', { seconds: 5 })
            cache.delete(index - ahead - retain - 1)
            pending = Buffer.allocUnsafe(segmentBytes)
            filled = 0
          }
        }
      }
      if (released) return
      if (!await worker.completed) return fail()
      if (filled % 4 || (!index && !filled)) return fail('invalid_pcm')
      endFrame = index * 24000 + filled / 4
      if (filled) cache.set(index++, pending.subarray(0, filled))
    } catch {
      if (!released) fail('pcm_read_error')
    } finally {
      clearInterval(watchdog)
    }
  }
  void produce()
  return {
    get failed() { return failed },
    release() {
      released = true
      clearInterval(watchdog)
      cache.clear()
      worker.stop()
    },
    serve(response, part) {
      if (part === 'manifest') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        return response.end(JSON.stringify({ sampleRate: 48000, channels: 2, frames: 24000,
          next: index, endFrame, failed, diagnostics: failed ? worker.log?.metrics : undefined }))
      }
      const n = Number(part)
      const bytes = cache.get(n)
      if (bytes) {
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length })
        return response.end(bytes)
      }
      if (n < index) response.writeHead(410)
      else if (failed) response.writeHead(502)
      else if (endFrame !== null) response.writeHead(416)
      else response.writeHead(204)
      response.end()
    }
  }
}
