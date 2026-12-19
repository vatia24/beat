import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createBeatroomServer } from '../server/index.mjs'

// Exercise the built client and real WebSocket service without a YouTube key or external network.
let app = createBeatroomServer({ publicOrigin: '' })
app.server.listen(0, '127.0.0.1')
await once(app.server, 'listening')
const base = 'http://127.0.0.1:' + app.server.address().port
let browser
try {
  browser = await chromium.launch({channel: 'chrome'})
  async function client(width, url) {
    const page = await browser.newPage({viewport: {width, height: 800}})
    page.setDefaultTimeout(6000)
    await page.addInitScript(() => {
      const NativeSocket = window.WebSocket
      window.WebSocket = class extends NativeSocket {
        constructor(...args) {
          super(...args)
          window.roomSocket = this
        }
      }
    })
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
  await click('Lock room to new guests')
  await guest.getByRole('heading', {name:'ოთახი ჩაკეტილია'}).waitFor()
  assert.equal(await guest.locator('#invite button').count(), 0)
  const restored = guest.waitForEvent('websocket')
  await guest.evaluate(() => window.roomSocket.close(4000, 'test disconnect'))
  const socket = await restored
  await socket.waitForEvent('framereceived', frame => JSON.parse(frame.payload).type === 'welcome')
  await host.getByText('2 joined').waitFor()
  await guest.getByRole('heading', {name:'ოთახი ჩაკეტილია'}).waitFor()
  const visitor = await client(360, host.url())
  await visitor.getByRole('alert').getByText(/სთხოვე მასპინძელს გახსნა/).waitFor()
  await click('Unlock room')
  await visitor.getByRole('button',{name:'ხელახლა ცდა'}).click()
  await host.getByText('3 joined').waitFor()
  await guest.locator('.members summary').click()
  await guest.fill('#display-name', 'Muse')
  await guest.locator('.members form button').click()
  await host.locator('.members summary').click()
  const member = host.locator('.members li').filter({hasText: 'Muse'})
  await member.getByRole('button',{name:'Make co-host'}).click()
  await guest.locator('.room-role').getByText('თანაწამყვანი').waitFor()
  await member.getByRole('button',{name:'Revoke co-host'}).click()
  await guest.locator('.room-role').getByText('სტუმარი').waitFor()
  const other = host.locator('.members li').filter({hasText:'Guest'}).filter({hasNotText:'Muse'})
  await other.getByRole('button',{name:/Disconnect/}).click()
  await other.getByRole('button',{name:'Disconnect', exact:true}).click()
  await visitor.getByRole('alert').getByText(/გაგთიშა/).waitFor()
  await visitor.close()
  await host.getByText('2 joined').waitFor()
  await host.fill('#yt-link','https://youtu.be/Qr0-7Ds79zo')
  await host.press('#yt-link','Enter')
  await click('+ Queue')
  await host.locator('.room-queue').waitFor()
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
  const port = app.server.address().port
  const original = host.url()
  await app.close()
  app = createBeatroomServer({ publicOrigin: '' })
  app.server.listen(port, '127.0.0.1')
  await once(app.server, 'listening')
  await host.locator('.recovery').waitFor({timeout:15000})
  await host.getByText('2 joined').waitFor({timeout:15000})
  await guest.locator('.compact-video iframe').waitFor()
  await host.locator('.room-queue').waitFor()
  assert.equal(app.metrics().restored,1)
  assert.equal(host.url(),original)
  console.log('PASS · name, co-host, revoke, disconnect and process restart with same link, video and queue')
  console.log('PASS · join, lock, reconnect, retry, language, inline player, compact search, expand, independent preferences')
} finally {
  await browser?.close()
  app.close()
}
