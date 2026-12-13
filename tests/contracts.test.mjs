import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './server-fixture.mjs'

test('Python / Node SQLite、认证、版本和事务兼容', async (t) => {
  const { launch, password, sync } = await fixture(t)
  const origin = await launch()
  const form = (path, fields, cookie, originHeader = origin) =>
    fetch(origin + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: originHeader, cookie: cookie || '' },
      body: new URLSearchParams(fields),
    })
  assert.equal((await fetch(origin + '/api/state')).status, 401)
  assert.equal((await fetch(origin + '/api/employees/ding-user')).status, 401)
  assert.equal(
    (
      await form(
        '/login',
        { username: 'admin', password },
        '',
        'https://invalid.example',
      )
    ).status,
    403,
  )
  const alternate = new URL(origin)
  alternate.hostname = 'localhost'
  for (const scheme of ['http:', 'https:']) {
    const browserOrigin = scheme + '//' + alternate.host
    const response = await fetch(new URL('/login', alternate), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin: browserOrigin,
        'x-forwarded-proto': scheme.slice(0, -1),
      },
      body: new URLSearchParams({ username: 'admin', password }),
    })
    assert.equal(response.status, 303)
    assert.equal(
      response.headers.get('set-cookie').includes('; Secure'),
      scheme === 'https:',
    )
  }
  const denied = await form('/login', {
    username: 'admin',
    password: 'invalid',
  })
  assert.equal(denied.status, 401)
  assert.match(await denied.text(), /账号或密码不正确/)
  const login = await form('/login', { username: 'admin', password })
  assert.equal(login.status, 303)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal(
    (
      await fetch(origin + '/api/employees/ding-user', {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ name: ' ', employeeId: 'TEST-001' }),
      })
    ).status,
    400,
  )
  const read = async () =>
    (await fetch(origin + '/api/state', { headers: { cookie } })).json()
  const save = (body) =>
    fetch(origin + '/api/state', {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const original = await read()
  assert.equal(original.rev, 1)
  assert.equal(original.state.batches[0].versions[0].slips[0].net, 100000)
  const bad = structuredClone(original)
  bad.state.batches[0].versions[0].slips[0].dept = '错误的历史修改'
  assert.equal((await save(bad)).status, 400)
  const invalid = structuredClone(original)
  invalid.state.employees.push(invalid.state.employees[0])
  assert.equal((await save(invalid)).status, 400)
  const next = structuredClone(original)
  next.state.employees[0].history.push({
    type: '初始标准',
    date: null,
    amount: null,
    source: { file: 'test.xlsx', row: 3 },
    details: [['补贴', null]],
  })
  const writes = await Promise.all([save(next), save(next)])
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409])
  assert.equal((await read()).rev, 2)
  const slip = original.state.batches[0].versions[0].slips[0]
  const batch = {
    month: '2026-11',
    source: 'test2.xlsx',
    checksum: 'test2',
    slips: [slip],
  }
  assert.equal(sync([batch]).imported.length, 1)
  assert.equal(sync([batch]).imported.length, 0)
  assert.equal((await read()).state.batches.length, 2)
  assert.equal((await form('/logout', {}, cookie)).status, 303)
  assert.equal(
    (await fetch(origin + '/api/state', { headers: { cookie } })).status,
    401,
  )
})

test('旧库通知回填到对应版本，重启和 Python 导入保留签收状态', async (t) => {
  const { root, launch, sync } = await fixture(t)
  const db = new DatabaseSync(join(root, 'data', 'payroll.sqlite3'))
  t.after(() => db.close())
  const snapshot = () => {
    const { value, rev } = db
      .prepare('SELECT value,rev FROM state WHERE id=1')
      .get()
    return { state: JSON.parse(value), rev }
  }
  const old = snapshot()
  // Recreate a pre-migration ledger, as a Python-created fixture now uses relational tables.
  db.exec('PRAGMA foreign_keys=OFF; DROP VIEW state')
  for (const { name } of db
    .prepare("SELECT name FROM sqlite_schema WHERE type='view'")
    .all())
    db.exec('DROP VIEW ' + name)
  for (const { name } of db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name!='account'",
    )
    .all())
    db.exec('DROP TABLE ' + name)
  db.exec('CREATE TABLE state(id INTEGER PRIMARY KEY,rev INTEGER,value TEXT)')
  db.prepare('INSERT INTO state VALUES(1,?,?)').run(
    old.rev,
    JSON.stringify(old.state),
  )
  const batch = old.state.batches[0]
  const version = batch.versions[0]
  batch.versions.push({ ...version, number: 2 }, { ...version, number: 3 })
  batch.versions[2].slips = [{ ...version.slips[0], status: 'historical' }]
  delete batch.versions[2].sourceType
  db.prepare('UPDATE state SET value=? WHERE id=1').run(
    JSON.stringify(old.state),
  )
  db.exec(
    'CREATE TABLE ding_notice(month TEXT, version INTEGER, employeeId TEXT, recipient TEXT, status TEXT, task TEXT, receiptId TEXT, confirmedAt TEXT, receiptUrl TEXT, sendingUntil INTEGER DEFAULT 0, PRIMARY KEY(month,version,employeeId))',
  )
  const insert = db.prepare(
    "INSERT INTO ding_notice(month,version,employeeId,recipient,status,confirmedAt) VALUES(?,?,?,'test-user',?,?)",
  )
  insert.run(batch.month, 1, version.slips[0].id, 'accepted', null)
  insert.run(
    batch.month,
    2,
    version.slips[0].id,
    'unknown',
    '2026-11-29T00:00:00Z',
  )
  const receiptId = '44444444-4444-4444-8444-444444444444'
  const receiptUrl = 'https://example.test/receipt/' + receiptId
  const signature = JSON.stringify([
    [
      [0, 0],
      [20, 30],
    ],
  ])
  db.exec('ALTER TABLE ding_notice ADD COLUMN signature TEXT')
  db.prepare(
    'UPDATE ding_notice SET receiptId=?,receiptUrl=?,signature=?,task=? WHERE version=2',
  ).run(receiptId, receiptUrl, signature, 'test-task')
  const states = () =>
    snapshot().state.batches[0].versions.map((v) => v.slips[0].status)
  await launch()
  assert.equal(
    db.prepare("SELECT type FROM sqlite_schema WHERE name='state'").get().type,
    'view',
  )
  const published = db
    .prepare(`SELECT p.receiptUrl,c.confirmedAt,c.signature,a.task,r.revision_number
    FROM payslip p JOIN payroll_revision r USING(revision_id) JOIN payslip_receipt c USING(payslip_id)
    JOIN delivery_attempt a USING(payslip_id) WHERE p.receiptId=?`)
    .get(receiptId)
  assert.deepEqual(
    { ...published },
    {
      receiptUrl,
      confirmedAt: '2026-11-29T00:00:00Z',
      signature,
      task: 'test-task',
      revision_number: 2,
    },
  )
  assert.deepEqual(states(), ['sent', 'signed', 'signed'])
  assert.equal(snapshot().state.batches[0].versions[2].sourceType, 'historical')
  assert.equal(snapshot().rev, old.rev + 2)
  await launch()
  assert.equal(snapshot().rev, old.rev + 2)
  sync([
    {
      month: '2026-11',
      source: 'history.xlsx',
      checksum: 'next',
      slips: [{ ...version.slips[0], status: 'historical' }],
    },
  ])
  const imported = snapshot().state.batches[1].versions[0]
  assert.equal(imported.sourceType, 'historical')
  assert.equal(imported.source, 'history.xlsx')
  assert.equal(imported.slips[0].status, 'signed')
  assert.deepEqual(states(), ['sent', 'signed', 'signed'])
})
