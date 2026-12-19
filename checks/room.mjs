import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createBeatroomServer } from '../server/index.mjs'

// Exercise the built client and real WebSocket service without a YouTube key or external network.
const app = createBeatroomServer({ publicOrigin: '' })
app.server.listen(0, '127.0.0.1')
await once(app.server, 'listening')
const base = 'http://127.0.0.1:' + app.server.address().port
let browser
try {
  browser = await chromium.launch({channel: 'chrome'})
  async function client(width, url) {
    const page = await browser.newPage({viewport: {width, height: 800}})
    page.setDefaultTimeout(6000)
    await page.route('**/*', route => route.request().url().startsWith(base + '/')
      ? route.continue() : route.fulfill({status: 200, body: ''}))
    await page.goto(url)
    return page
  }
  const host = await client(390, base)
  const click = name => host.getByRole('button', {name, exact: true}).first().click()
  await click('English')
  await host.locator('.create-button').click()
  await host.waitForURL('**/r/*')
  const guest = await client(320, host.url())
  await host.getByText('2 joined').waitFor()
  await host.fill('#yt-link','https://youtu.be/Qr0-7Ds79zo')
  await host.press('#yt-link','Enter')
  await host.locator('.video-actions button').first().click()
  await guest.locator('iframe').waitFor()
  const frame = await host.waitForSelector('iframe')
  assert.equal(new URL(await frame.getAttribute('src')).searchParams.get('playsinline'), '1')
  await click('Minimize')
  assert.equal(await guest.locator('.compact-video').count(), 0)
  await guest.getByRole('button',{name:'შემცირება'}).click()
  for (const page of [guest, host]) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const rect = await page.locator('iframe').boundingBox()
    const dock = await page.locator('.video-dock').boundingBox()
    assert.ok(rect.x >= dock.x && rect.x + rect.width <= dock.x + dock.width, JSON.stringify({rect,dock}))
    assert.ok(rect.width >= 200 && rect.height >= 200 && rect.y >= 0 && rect.y < 80, JSON.stringify(rect))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await host.locator('.find-next').click()
  await host.waitForFunction(() => document.activeElement?.id === 'yt-link')
  const input = await host.locator('#yt-link').boundingBox()
  const video = await frame.boundingBox()
  assert.ok(input.y >= video.y + video.height && input.y + input.height <= 800, JSON.stringify({input,video}))
  await host.setViewportSize({width: 1300,height: 840})
  await click('Expand')
  assert.ok((await frame.boundingBox()).height > 200)
  assert.ok(await frame.evaluate(node => node === document.querySelector('iframe')))
  await guest.reload()
  await guest.locator('.compact-video iframe').waitFor()
  console.log('PASS · join, language, inline player, compact search, expand, independent preferences')
} finally {
  await browser?.close()
  app.close()
}
