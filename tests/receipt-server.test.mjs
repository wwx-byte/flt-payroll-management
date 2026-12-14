import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { fixture } from './server-fixture.mjs'
import { database } from '../src/server/store.ts'
import { receiptServer } from '../scripts/receipt-server.mjs'

test('员工专用端口只允许工资条及资源，保留明细读取和签收', async (t) => {
  const { root, launch } = await fixture(t)
  process.env.PAYROLL_DATA_DIR = join(root, 'data')
  const db = database()
  const id = '11111111-1111-4111-8111-111111111111'
  db.prepare(
    "INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId) VALUES('2026-10',1,'TEST-001','test-user','accepted',?)",
  ).run(id)
  const internal = await launch()
  const server = receiptServer(Number(new URL(internal).port))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      }),
  )
  const origin = 'http://127.0.0.1:' + server.address().port
  for (const path of [
    '/',
    '/login',
    '/logout',
    '/delivery',
    '/api/state',
    '/api/settings',
    '/receipt-preview',
    '/_serverFn/test',
    '/.env',
    '/assets/../api/state',
    '/assets/%2e%2e/api/state',
  ]) {
    const response = await fetch(origin + path, {
      headers: { Cookie: 'payroll_session=synthetic' },
    })
    assert.equal(response.status, 404, path)
    assert.equal(await response.text(), '页面不存在。')
  }
  const address = origin + '/receipt/' + id
  const post = (data, source = origin) =>
    fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: source },
      body: JSON.stringify(data),
    })
  assert.equal((await post({ action: 'view' })).status, 400)
  assert.equal(
    (await post({ action: 'view' }, 'https://wrong.example.test')).status,
    403,
  )
  db.exec('UPDATE system_settings SET verify_receipt_user=0 WHERE id=1')
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(address)
  assert.equal(response.status(), 200)
  await expect(
    page.getByRole('button', { name: '确认', exact: true }),
  ).toBeEnabled()
  assert.deepEqual(errors, [])
  const asset = await page.locator('script[src]').first().getAttribute('src')
  assert.match(asset, /^\/assets\//)
  assert.match(
    (await fetch(origin + asset)).headers.get('content-type'),
    /javascript/,
  )
  const compressed = await fetch(origin + asset, {
    headers: { 'Accept-Encoding': 'gzip' },
  })
  assert.equal(compressed.headers.get('content-encoding'), 'gzip')
  assert.ok((await compressed.text()).length > 0)
  const view = await post({ action: 'view' })
  assert.equal(view.status, 200)
  assert.equal((await view.json()).row.id, 'TEST-001')
  assert.equal(
    (
      await post({
        action: 'confirm',
        signature: [
          [
            [1, 1],
            [80, 40],
          ],
        ],
      })
    ).status,
    200,
  )
  assert.ok(
    db.prepare('SELECT confirmedAt FROM payslip_receipt').get().confirmedAt,
  )
  assert.equal((await fetch(internal + '/login')).status, 200)
  const previousOrigin = process.env.PAYROLL_PUBLIC_ORIGIN
  process.env.PAYROLL_PUBLIC_ORIGIN = 'https://receipt.example.test'
  t.after(() => {
    if (previousOrigin === undefined) delete process.env.PAYROLL_PUBLIC_ORIGIN
    else process.env.PAYROLL_PUBLIC_ORIGIN = previousOrigin
  })
  const publicServer = receiptServer(Number(new URL(internal).port))
  publicServer.listen(0, '127.0.0.1')
  await once(publicServer, 'listening')
  t.after(
    () =>
      new Promise((resolve) => {
        publicServer.closeAllConnections()
        publicServer.close(resolve)
      }),
  )
  const publicAddress =
    'http://127.0.0.1:' + publicServer.address().port + '/receipt/' + id
  for (const [source, status] of [
    ['https://receipt.example.test', 200],
    ['https://wrong.example.test', 403],
  ]) {
    const response = await fetch(publicAddress, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: source,
        'X-Forwarded-Proto': 'http',
      },
      body: JSON.stringify({ action: 'view' }),
    })
    assert.equal(response.status, status)
  }
})
