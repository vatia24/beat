import { readFile } from 'node:fs/promises'
const env = process.env
let errors = 0
function check(key, ok) {
  console.log(ok ? 'OK  ' : 'TODO', key)
  if (!ok) errors++
}
let domain
try {
  domain = new URL(env.PUBLIC_ORIGIN)
} catch {}
check(
  'PUBLIC_ORIGIN · canonical HTTPS origin',
  domain?.protocol === 'https:' && domain.origin === env.PUBLIC_ORIGIN,
)
check('DATABASE_URL · PostgreSQL', /^postgres(ql)?:\/\//.test(env.DATABASE_URL || ''))
check('GOOGLE_CLIENT_ID', /^[\w.-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID || ''))
check('YOUTUBE_API_KEY', !!env.YOUTUBE_API_KEY?.trim())
check('SERVICE_OPERATOR', !!env.SERVICE_OPERATOR?.trim())
check('SUPPORT_EMAIL', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.SUPPORT_EMAIL || ''))
if (process.argv.includes('--closed'))
  check('BETA_CODE · 16+ printable ASCII characters', /^[!-~]{16,128}$/.test(env.BETA_CODE || ''))
for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png']) {
  check('dist/' + file, !!(await readFile('dist/' + file).catch(() => null))?.length)
}
console.log('Local configuration only. Check identity, database, domain, policies and devices separately.')
process.exitCode = errors ? 1 : 0
