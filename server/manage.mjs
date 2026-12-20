import { database, migrate, plans } from './accounts.mjs'
if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL')
const db = await database(process.env.DATABASE_URL)
try {
  const [, , cmd, subject, plan] = process.argv
  if (cmd === 'migrate') await migrate(db)
  else if (cmd === 'plan' && subject && Object.hasOwn(plans, plan)) {
    const result = await db.query('UPDATE br_accounts SET plan=$2,revision=revision+1 WHERE subject=$1', [
      subject,
      plan,
    ])
    if (!result.rowCount) throw Error('No such account')
  } else throw Error('Expected migrate or plan GOOGLE_SUB Free|Pro')
} finally {
  await db.end()
}
