import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { clientKey, displayName, limiter } from './access.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
export const plans = { Free: 5, Pro: 50 }
export async function database(url) {
  const { Pool } = await import('pg')
  const pool = new Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 5000,
    statement_timeout: 8000,
  })
  pool.on('error', () => console.error('Database connection lost'))
  return pool
}
export async function migrate(db) {
  const sql = await readFile(new URL('schema.sql', import.meta.url), 'utf8')
  if (db.exec) await db.exec(sql)
  else await db.query(sql)
}

async function read(req) {
  if (req.headers['content-type'] !== 'application/json') return null
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 400000) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    return null
  }
}

function playlist(body) {
  if (
    typeof body.name !== 'string' ||
    !body.name.trim() ||
    body.name.length > 60 ||
    !Array.isArray(body.songs) ||
    !body.songs.length ||
    body.songs.length > 200
  )
    return
  const songs = []
  for (const s of body.songs) {
    if (
      typeof s?.id !== 'string' ||
      !/^yt:[\w-]{11}$/.test(s.id) ||
      typeof s.title !== 'string' ||
      typeof s.artist !== 'string'
    )
      return
    songs.push({ id: s.id, title: s.title.slice(0, 160), artist: s.artist.slice(0, 100) })
  }
  return { name: body.name.trim(), songs }
}

export async function maintain(db) {
  await db.query('DELETE FROM br_sessions WHERE expires <= now()')
  // Keep user playlist names and references. Retire third-party display metadata.
  await db.query(
    `UPDATE br_accounts a SET revision=revision+1, lists=(
    SELECT jsonb_agg(CASE WHEN (entry->>'savedAt')::bigint < $1 THEN
      (entry - 'savedAt') || jsonb_build_object('songs',(
        SELECT jsonb_agg(jsonb_build_object('id',song->>'id','title',substr(song->>'id',4),'artist','') ORDER BY j)
        FROM jsonb_array_elements(entry->'songs') WITH ORDINALITY AS s(song,j)
      )) ELSE entry END ORDER BY i)
    FROM jsonb_array_elements(a.lists) WITH ORDINALITY AS l(entry,i)
  ) WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(a.lists) AS x WHERE (x->>'savedAt')::bigint < $1)`,
    [Date.now() - 28 * 86400000],
  )
}

export function accountApi({ db, clientId, demo = false, origin, verify, operator, contact, closed }) {
  const local = demo && origin === 'http://127.0.0.1:4173'
  if (demo && !local) throw Error('Local preview requires loopback')
  const cookie = origin?.startsWith('https:') ? '__Host-beatroom' : 'br_local'
  const throttle = limiter(45, 1000)
  const loginLimit = limiter(6, 10000)
  const enabled = !!(db && (local || (clientId && origin?.startsWith('https:'))))
  const settings = {
    enabled,
    demo: local,
    clientId: enabled && !local ? clientId : null,
    plans,
    operator,
    contact,
    closed,
  }
  async function identity(token) {
    if (local) return 'demo'
    if (verify) return verify(token)
    const { OAuth2Client } = await import('google-auth-library')
    const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: token, audience: clientId })
    return ticket.getPayload()?.sub
  }
  return async (req, res, send) => {
    const error = (code, reason) => send(code, { error: reason })
    if (req.method === 'GET' && !enabled) return send(200, settings)
    if (!enabled) return error(503, 'disabled')
    const site = new URL(origin)
    if (
      req.headers.host !== site.host ||
      (local && req.socket.remoteAddress !== '127.0.0.1') ||
      (req.method !== 'GET' && req.headers.origin !== origin)
    )
      return error(403, 'origin')
    const key = clientKey(req)
    if (throttle(key, Date.now())) return error(429, 'busy')
    if (req.method === 'GET' && req.url === '/api/account?settings') return send(200, settings)
    const session = req.headers.cookie
      ?.split(/;\s*/)
      .find((v) => v.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const digest = hash(session || '')
    const set = (token) =>
      res.setHeader(
        'Set-Cookie',
        cookie +
          '=' +
          token +
          '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
          (token ? 604800 : 0) +
          (local ? '' : '; Secure'),
      )
    if (!['GET', 'POST'].includes(req.method)) return error(405, 'method')
    const body = req.method === 'GET' ? { op: 'get' } : await read(req)
    if (!body?.op) return error(400, 'invalid')
    if (body.op === 'login') {
      if (loginLimit(key, Date.now())) return error(429, 'busy')
      if (typeof body.credential !== 'string' || body.credential.length > 8192) return error(400, 'invalid')
      let id
      try {
        id = await identity(body.credential)
      } catch {
        return error(401, 'login')
      }
      if (!id) return error(401, 'login')
      const token = randomBytes(32).toString('hex')
      await db.query('DELETE FROM br_sessions WHERE expires <= now() OR digest=$1', [digest])
      await db.query(
        `WITH u AS (
        INSERT INTO br_accounts (subject) VALUES ($1)
        ON CONFLICT (subject) DO UPDATE SET subject=EXCLUDED.subject RETURNING subject
      ) INSERT INTO br_sessions (digest,subject) SELECT $2,subject FROM u`,
        [id, hash(token)],
      )
      set(token)
      return send(200, { ok: true })
    }
    if (body.op === 'logout') {
      await db.query('DELETE FROM br_sessions WHERE digest=$1', [digest])
      set('')
      return send(200, { ok: true })
    }
    const user =
      session &&
      (
        await db.query(
          `SELECT a.* FROM br_accounts a JOIN br_sessions s USING(subject)
      WHERE digest=$1 AND expires>now()`,
          [digest],
        )
      ).rows[0]
    if (!user) return body.op === 'get' ? send(200, settings) : error(401, 'login')
    const { subject, plan, nickname, revision, lists } = user
    const accountKey = hash('profile:' + subject)
    if (body.op === 'get')
      return send(200, { ...settings, user: { accountKey, plan, nickname, revision, lists } })
    if (body.accountKey !== accountKey) return error(409, 'stale')
    // One revision covers the library. Stale clients must reload before writing.
    if (body.revision !== revision) return error(409, 'stale')
    if (body.op === 'delete') {
      const deleted = await db.query(
        'DELETE FROM br_accounts WHERE subject=$1 AND revision=$2 RETURNING subject',
        [subject, revision],
      )
      if (!deleted.rows.length) return error(409, 'stale')
      set('')
      return send(200, { ok: true })
    }
    let name = nickname
    if (body.op === 'profile') {
      name = displayName(body.name)
      if (!name) return error(400, 'invalid')
    } else if (body.op === 'remove') {
      const index = lists.findIndex((l) => l.key === body.key)
      if (index === -1) return error(404, 'missing')
      lists.splice(index, 1)
    } else if (body.op === 'save') {
      const list = playlist(body)
      if (!list) return error(400, 'invalid')
      const existing = lists.find((l) => l.name === list.name)
      if (existing && existing.key !== body.key) return error(409, 'stale')
      list.savedAt = Date.now()
      if (existing) Object.assign(existing, list)
      else {
        if (lists.length >= plans[plan]) return error(403, 'limit')
        lists.push({ ...list, key: randomUUID() })
      }
    } else return error(400, 'invalid')
    const result = await db.query(
      `UPDATE br_accounts SET nickname=$1,lists=$2::jsonb,revision=revision+1
      WHERE subject=$3 AND revision=$4 AND plan=$5 RETURNING revision`,
      [name, JSON.stringify(lists), subject, revision, plan],
    )
    if (!result.rows.length) return error(409, 'stale')
    return send(200, { ok: true })
  }
}
