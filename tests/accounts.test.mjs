import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { PGlite } from '@electric-sql/pglite'
import { accountApi, migrate, maintain } from '../server/accounts.mjs'
import { createBeatroomServer } from '../server/index.mjs'

test('PostgreSQL profile sessions, private lists, revision conflicts, quotas and deletion', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await migrate(db)
  await migrate(db)
  await maintain(db)
  const origin = 'https://example.test'
  const api = accountApi({
    db,
    origin,
    clientId: 'test',
    verify: async (token) => (['a', 'b'].includes(token) ? token : null),
  })
  const client = () => {
    let cookie = '',
      accountKey
    return async (body, site = origin) => {
      if (body) body = { accountKey, ...body }
      const req = Object.assign(
        (async function* () {
          yield Buffer.from(JSON.stringify(body))
        })(),
        {
          headers: { host: 'example.test', cookie, origin: site, 'content-type': 'application/json' },
          socket: { remoteAddress: '127.0.0.1' },
          method: body ? 'POST' : 'GET',
        },
      )
      return api(
        req,
        {
          setHeader(_, value) {
            assert.match(value, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure/)
            cookie = value.split(';')[0]
          },
        },
        (status, value) => {
          if (value.user) accountKey = value.user.accountKey
          return { status, ...value }
        },
      )
    }
  }
  const a = client(),
    b = client(),
    other = client()
  const login = { op: 'login', credential: 'a' }
  assert.equal((await a(login, 'https://other.test')).status, 403)
  assert.equal((await a({ ...login, credential: 'unknown' })).status, 401)
  assert.ok((await a(login)).ok)
  assert.ok((await other(login)).ok)
  assert.ok((await b({ ...login, credential: 'b' })).ok)
  await Promise.all([a(), other(), b()])
  assert.ok((await a({ op: 'profile', name: 'Test', revision: 0, plan: 'Pro' })).ok)
  const save = {
    op: 'save',
    name: 'Mix',
    songs: [{ id: 'yt:Qr0-7Ds79zo', artist: 'Artist', title: 'Song', secret: 'discard' }],
  }
  assert.equal((await other({ ...save, revision: 0 })).status, 409)
  assert.equal((await a({ ...save, revision: 1, songs: [{}] })).status, 400)
  for (let i = 1; i <= 5; i++) assert.ok((await a({ ...save, name: 'Mix ' + i, revision: i })).ok)
  const { user } = await other()
  assert.equal(user.lists.length, 5)
  assert.equal(user.nickname, 'Test')
  assert.equal(user.plan, 'Free')
  assert.equal(user.lists[0].songs[0].secret, undefined)
  assert.deepEqual((await b()).user.lists, [])
  assert.equal((await b({ op: 'remove', key: user.lists[0].key, revision: 0 })).status, 404)
  assert.equal((await a({ ...save, revision: 6, plan: 'Pro' })).status, 403)
  await db.query("UPDATE br_accounts SET plan='Pro' WHERE subject='a'")
  assert.ok((await a({ ...save, revision: 6 })).ok)
  await db.query("UPDATE br_accounts SET lists=jsonb_set(lists,'{0,savedAt}','0') WHERE subject='a'")
  await maintain(db)
  assert.equal((await a()).user.lists[0].songs[0].title, 'Qr0-7Ds79zo')
  assert.ok((await a({ op: 'delete', revision: 8 })).ok)
  assert.equal((await other()).user, undefined)
  assert.ok((await b({ op: 'logout' })).ok)
  assert.equal((await b()).user, undefined)
  assert.equal((await db.query('SELECT count(*) FROM br_sessions')).rows[0].count, 0)
})

test('closed beta guards creation and restore, event names restricted', async (t) => {
  const app = createBeatroomServer({ betaCode: 'example' })
  t.after(() => app.close())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/'
  const post = (path, headers = {}) => fetch(base + path, { method: 'POST', headers })
  assert.equal((await post('rooms')).status, 403)
  const { roomId } = await (await post('rooms', { 'X-Beatroom-Beta': 'example' })).json()
  assert.ok(roomId)
  assert.equal((await post('rooms/' + roomId + '/restore')).status, 403)
  assert.equal((await post('event?kind=unknown')).status, 400)
  assert.equal((await post('event?kind=playerError')).status, 200)
  assert.equal(app.metrics().playerError, 1)
  assert.equal((await (await fetch(base + 'account')).json()).enabled, false)
})
