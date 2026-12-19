import { isIP } from 'node:net'

// Operational ceilings are independent of billing. A client never selects a plan.
export const beta = Object.freeze({ plan: 'Free', queueLimit: 60, capacity: 24 })

export function permissions(role, cohost = false) {
  const host = role === 'host'
  return { control: host || cohost, editQueue: host || cohost, upload: host, lock: host, manage: host }
}

export function displayName(name) {
  if (typeof name !== 'string') return ''
  return Array.from(name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().replace(/\s+/g, ' ')).slice(0,24).join('')
}

export function clientKey(request) {
  const peer = request.socket.remoteAddress ?? 'unknown'
  // The public Render service is behind its edge. Never trust an arbitrary
  // first XFF entry or forwarded headers on a directly exposed Node server.
  if (process.env.RENDER !== 'true') return peer
  const last = request.headers['x-forwarded-for']?.split(',').at(-1)?.trim()
  return last && isIP(last) ? last : peer
}

// One token per interval. Keep memory bounded even on a rotating address pool.
export function limiter(burst, interval, maxKeys = 4096) {
  const buckets = new Map()
  return (key, at) => {
    const old = buckets.get(key)
    const tokens = old ? Math.min(burst, old.tokens + Math.max(0, at - old.at) / interval) : burst
    if (tokens < 1) return Math.ceil((1 - tokens) * interval)
    if (!old && buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value)
    buckets.set(key, { at, tokens: tokens - 1 })
    return 0
  }
}
