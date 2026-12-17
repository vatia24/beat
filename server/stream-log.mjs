import { randomUUID } from 'node:crypto'

export function classify(text) {
  if (/not a bot|not a robot|confirm you're human/i.test(text)) return 'youtube_bot_check'
  if (/no module named .*yt_dlp/i.test(text)) return 'missing_yt_dlp'
  if (/HTTP (?:Error |error )?(\d{3})/i.test(text)) return 'http_' + text.match(/HTTP (?:Error )?(\d{3})/i)[1]
  if (/private video/i.test(text)) return 'private_video'
  if (/age.restricted|confirm your age/i.test(text)) return 'age_restricted'
  if (/not available in your country|geo.restricted/i.test(text)) return 'region_restricted'
  if (/video unavailable|video is unavailable/i.test(text)) return 'video_unavailable'
  if (/requested format is not available|no video formats/i.test(text)) return 'format_unavailable'
  if (/certificate.verify.failed/i.test(text)) return 'tls_failure'
  if (/timed out|timeout/i.test(text)) return 'network_timeout'
  if (/temporary failure in name resolution|getaddrinfo/i.test(text)) return 'dns_failure'
  if (/no supported javascript runtime/i.test(text)) return 'missing_js_runtime'
  if (/challenge solving failed|error solving .*challenge/i.test(text)) return 'js_challenge'
  if (/invalid data found/i.test(text)) return 'invalid_input'
  return null
}

function safeLine(line) {
  if (/cookie|authorization|bearer|password|token|signature/i.test(line)) return '[sensitive line omitted]'
  return line.replace(/https?:\S+|\S*\?\S+/gi, '[url]').replace(/[\x00-\x1f]/g, ' ').slice(0, 450)
}

export function streamLog() {
  const start = performance.now()
  const trace = randomUUID().slice(0, 12)
  const processes = {}
  const metrics = { trace, sourceBytes: 0, pcmBytes: 0, processes }
  function event(name, details = {}) {
    const elapsedMs = Math.round(performance.now() - start)
    console.log(JSON.stringify({ stream: trace, elapsedMs, event: name, ...details }))
    return elapsedMs
  }
  function observe(name, child) {
    const state = processes[name] = {}
    let tail = ''
    child.on('spawn', () => { state.startedMs = event('spawn', { name }) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', data => { tail = (tail + data).slice(-8192) })
    child.on('error', err => {
      state.error = err.code === 'ENOENT' ? 'executable_missing' : 'process_error'
      event('process_error', { name, code: err.code })
    })
    child.on('close', (code, signal) => {
      const lines = tail.trim().split(/[\r\n]+/).filter(Boolean)
      const errors = lines.filter(line => /ERROR:|fatal/i.test(line))
      const reason = classify(errors.join('\n')) || classify(tail)
      if (reason && code !== 0 && !signal) state.error ??= reason
      Object.assign(state, { code, signal })
      state.closedMs = event('exit', { name, code, signal, reason,
        stderr: [...new Set([...errors.slice(-2), ...lines.slice(-4)])].map(safeLine) })
    })
  }
  function bytes(field, size) {
    if (!metrics[field]) metrics[field + 'FirstMs'] = event('first_bytes', { field, size })
    metrics[field] += size
  }
  return { metrics, event, observe, bytes }
}
