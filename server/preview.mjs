import { PGlite } from '@electric-sql/pglite'
import { migrate } from './accounts.mjs'
import { createBeatroomServer } from './index.mjs'
const db = new PGlite('./.local-pg')
await migrate(db)
const app = createBeatroomServer({ publicOrigin: 'http://127.0.0.1:4173', accounts: { db, demo: true } })
app.server.listen(4173, '127.0.0.1', () => console.log('Beatroom local preview http://127.0.0.1:4173'))
process.once('SIGINT', async () => {
  await app.close()
  await db.close()
})
