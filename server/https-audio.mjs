import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'

const excluded = new BlockList()
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3], ['168.63.129.16', 32],
]) excluded.addSubnet(network, bits)

export function audioUrl(input) {
  if (typeof input !== 'string' || input.length > 4096) return null
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !url.hostname.includes('.') || isIP(url.hostname) || url.hostname.includes(':')) return null
    url.hash = ''
    return url
  } catch { return null }
}

export function publicAddress(address) {
  return isIP(address) === 4 && !excluded.check(address)
}

const maxBytes = 128 * 1024 * 1024
export async function* audioBytes(url, signal, log) {
  for (let hop = 0; hop <= 4; hop++) {
    const addresses = await lookup(url.hostname, { family: 4, all: true })
    if (!addresses.length || !addresses.every(a => publicAddress(a.address))) throw Error('invalid_host')
    signal.throwIfAborted()
    // Use exactly the validated IP while retaining the original TLS name.
    const response = await new Promise((resolve, reject) => {
      const req = get(url, {
        agent: false, family: 4, signal,
        lookup: (_, options, cb) => cb(null, addresses[0].address, 4),
        headers: { Accept: 'audio/*, application/octet-stream', 'User-Agent': 'Beatroom/1.0' },
      }, resolve)
      req.once('error', reject)
      req.setTimeout(15000, () => req.destroy(Error('timeout')))
    })
    // Downstream backpressure can pause a healthy socket beyond the header timeout.
    response.setTimeout(0)
    const status = response.statusCode
    log.event('https_response', { status, hop })
    try {
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        url = audioUrl(new URL(response.headers.location, url).href)
        if (!url) throw Error('invalid_redirect')
        continue
      }
      if (status !== 200) throw Error('http_' + status)
      const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase()
      if (!type?.startsWith('audio/') && !['application/octet-stream','application/ogg','application/flac','application/mp4','video/mp4','video/webm'].includes(type)) throw Error('not_audio')
      if (Number(response.headers['content-length']) > maxBytes) throw Error('too_large')
      let total = 0
      for await (const chunk of response) {
        total += chunk.length
        if (total > maxBytes) throw Error('too_large')
        log.bytes('sourceBytes', chunk.length)
        yield chunk
      }
      return
    } finally {
      response.destroy()
    }
  }
  throw Error('redirect_limit')
}
