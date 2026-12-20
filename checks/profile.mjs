import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { PGlite } from '@electric-sql/pglite'
import { createBeatroomServer } from '../server/index.mjs'
import { migrate } from '../server/accounts.mjs'

const db = new PGlite()
await migrate(db)
const url = 'http://127.0.0.1:4173'
const app = createBeatroomServer({ publicOrigin: url, accounts: { db, demo: true }, betaCode: 'beta' })
app.server.listen(4173, '127.0.0.1')
await once(app.server, 'listening')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
  async function open(width) {
    const p = await browser.newPage({ viewport: { width, height: 840 } })
    p.setDefaultTimeout(7000)
    await p.goto(url)
    await click(p, 'English')
    await p.locator('.beta-input').waitFor()
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.SNAP) await p.screenshot({ path: process.env.SNAP + width + '.png', fullPage: true })
    return p
  }
  const a = await open(390),
    b = await open(320)
  for (const path of ['/terms', '/privacy']) {
    const page = await browser.newPage()
    await page.goto(url + path)
    await page.locator('.policy-page .legal').waitFor()
    await page.close()
  }
  await a.fill('.beta-input', 'beta')
  await a.locator('.create-button').click()
  await a.waitForURL('**/r/*')
  await a.fill('#yt-link', 'https://youtu.be/Qr0-7Ds79zo')
  await a.press('#yt-link', 'Enter')
  await click(a, '+ Queue')
  await click(a, 'Playlists')
  await a.fill('#playlist-name', 'Night')
  await click(a, 'Save queue (1)')
  for (const p of [a, b]) {
    await click(p, 'Profile')
    await click(p, 'Local test profile')
    await p.locator('[name=nickname]').waitFor()
    if (p === a) {
      await p.fill('[name=nickname]', 'Muse')
      await click(p, 'Save')
      await p.getByText('Name saved.').waitFor()
    } else assert.equal(await p.inputValue('[name=nickname]'), 'Muse')
    await click(p, 'My library')
    if (p === a) {
      await click(p, 'Save to account')
      await p.getByText('Playlist saved.').waitFor()
    } else {
      await click(p, 'Copy to device Night')
      await p.getByText('Copied to device.').waitFor()
      assert.equal(
        await p.evaluate(() => JSON.parse(localStorage.getItem('beatroom:playlists:1'))[0].songs[0].id),
        'yt:Qr0-7Ds79zo',
      )
    }
    assert.ok(await p.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.SNAP)
      await p.screenshot({ path: process.env.SNAP + 'profile' + p.viewportSize().width + '.png' })
    await click(p, 'Close')
  }
  await b.reload()
  await b.context().setOffline(true)
  await b.reload()
  await b.getByText('Reconnect to open your room.').waitFor()
  console.log('PASS · closed beta, profile, two devices, PostgreSQL library, offline page')
} finally {
  await browser.close()
  await app.close()
  await db.close()
}
