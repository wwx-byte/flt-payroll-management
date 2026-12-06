import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture } from './server-fixture.mjs'
import {
  database,
  readState,
  saveState,
  withdrawSlip,
} from '../src/server/store.ts'
import {
  receipt,
  receiptConfig,
  previewReceipt,
} from '../src/server/receipt.ts'
import { currentSlips } from '../src/api/slip-versions.ts'
import { latest, revise } from '../src/ui/model.ts'
import { pushNotice } from '../src/server/ding-notice.ts'

test('同月按工号更新工资条，保留其他员工的签名、原链接和状态', async (t) => {
  const { root, sync } = await fixture(t)
  process.env.PAYROLL_DATA_DIR = join(root, 'data')
  Object.assign(process.env, {
    DINGTALK_APP_KEY: 'key',
    DINGTALK_APP_SECRET: 'secret',
    DINGTALK_CORP_ID: 'dingtest',
    DINGTALK_AGENT_ID: '1',
    PAYROLL_PUBLIC_ORIGIN: 'https://payroll.example.com',
  })
  const month = '2026-12'
  const signature = [
    [
      [0, 0],
      [5, 10],
    ],
  ]
  const rows = ['A', 'B', 'C'].map((id) => ({
    id,
    name: id,
    dept: '测试部门',
    gross: 10000,
    withheld: 0,
    net: 10000,
    details: [
      ['基本工资', 95],
      ['补贴', 5],
    ],
    status: 'draft',
  }))
  sync([{ month, checksum: 'dec', source: 'all.xlsx', slips: rows }])
  const initial = readState()
  for (const e of initial.state.employees) e.dingUserId = e.id
  saveState(initial.rev, initial.state)
  const recipients = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('oauth2'))
      return Response.json({ accessToken: 'token', expireIn: 7200 })
    if (String(url).includes('getsendresult'))
      return Response.json({
        errcode: 0,
        send_result: {
          unread_user_id_list: [
            recipients[JSON.parse(options.body).task_id - 1],
          ],
        },
      })
    if (String(url).includes('getuserinfo'))
      return Response.json({
        errcode: 0,
        result: { userid: JSON.parse(options.body).code },
      })
    return Response.json({
      errcode: 0,
      task_id: recipients.push(JSON.parse(options.body).userid_list),
    })
  })
  const ids = new Map()
  for (const row of rows) {
    await pushNotice({
      month,
      version: 1,
      employeeId: row.id,
      expectedUserId: row.id,
    })
    ids.set(
      row.id,
      database()
        .prepare(
          'SELECT receiptId FROM ding_notice WHERE month=? AND employeeId=?',
        )
        .get(month, row.id).receiptId,
    )
  }
  function confirm(id, action = 'confirm') {
    return receipt(
      new Request('http://localhost/receipt/' + ids.get(id), {
        method: 'POST',
        body: JSON.stringify({ action, code: id, signature }),
      }),
      ids.get(id),
    )
  }
  assert.equal((await confirm('B')).status, 200)
  const signedRecord = () =>
    database()
      .prepare(
        'SELECT signature, confirmedAt FROM ding_notice WHERE receiptId=?',
      )
      .get(ids.get('B'))
  const signed = signedRecord()
  function upload(slips) {
    const { rev, state } = readState()
    const batch = state.batches.find((b) => b.month === month)
    batch.versions.push({
      number: batch.versions.length + 1,
      source: 'update.xlsx',
      createdAt: new Date().toISOString(),
      slips,
    })
    return saveState(rev, state).rev
  }
  const changed = {
    ...rows[0],
    dept: '表内部门',
    details: [
      ['基本工资', 90],
      ['补贴', 10],
    ],
  }
  const same = { ...rows[1], details: [...rows[1].details].reverse() }
  const profiles = readState()
  profiles.state.employees.find((e) => e.id === 'A').dept = '调入部门'
  saveState(profiles.rev, profiles.state)
  const rev = upload([changed, same])
  assert.equal(upload([same]), rev)
  const version = latest(readState().state, month)
  assert.equal(version.entries.get('A').row.dept, '测试部门')
  assert.deepEqual(
    version.slips.map((s) => [s.id, s.status]),
    [
      ['A', 'draft'],
      ['B', 'signed'],
      ['C', 'sent'],
    ],
  )
  assert.deepEqual(
    readState()
      .state.batches.at(-1)
      .versions.at(-1)
      .slips.map((s) => s.id),
    ['A'],
  )
  assert.deepEqual(signedRecord(), signed)
  assert.equal(previewReceipt(month, 1, 'B').current, true)
  async function expectUnavailable(id) {
    const message = '当前工资条暂不可查看，请联系管理员。'
    assert.deepEqual(receiptConfig(ids.get(id)), {
      error: message,
      status: 410,
    })
    for (const action of ['view', 'confirm']) {
      const response = await confirm(id, action)
      assert.equal(response.status, 410)
      assert.equal(await response.text(), message)
    }
  }
  await expectUnavailable('A')
  await assert.rejects(
    pushNotice({ month, version: 1, employeeId: 'A', expectedUserId: 'A' }),
    /工资条版本已变化/,
  )
  assert.equal((await confirm('C')).status, 200)
  const edit = readState()
  saveState(
    edit.rev,
    revise(edit.state, month, 'B', { gross: 12300, net: 12300, withheld: 0 }),
  )
  await expectUnavailable('B')
  database().exec('UPDATE system_settings SET verify_receipt_user=0 WHERE id=1')
  await expectUnavailable('B')
  database().exec('UPDATE system_settings SET verify_receipt_user=1 WHERE id=1')
  assert.equal(previewReceipt(month, 1, 'B').current, false)
  assert.deepEqual(signedRecord(), signed)
  assert.equal(previewReceipt(month, 1, 'C').signed, true)
  upload([{ ...rows[0], id: 'TEST-001', name: '测试员工' }])
  const entries = currentSlips(readState().state.batches.at(-1))
  assert.deepEqual(
    [...entries.values()].map((e) => [
      e.row.id,
      e.version.number,
      e.row.status,
    ]),
    [
      ['A', 2, 'draft'],
      ['B', 3, 'draft'],
      ['C', 1, 'signed'],
      ['TEST-001', 4, 'draft'],
    ],
  )
  await pushNotice({ month, version: 2, employeeId: 'A', expectedUserId: 'A' })
  assert.equal(
    withdrawSlip({ month, version: 2, employeeId: 'A' }).status,
    'draft',
  )
  const next = readState()
  next.state.batches.push({
    month: '2027-01',
    versions: [
      {
        number: 1,
        source: 'next.xlsx',
        createdAt: new Date().toISOString(),
        slips: [changed],
      },
    ],
  })
  saveState(next.rev, next.state)
  const saved = readState().state
  assert.equal(latest(saved, '2027-01').entries.get('A').row.dept, '调入部门')
  assert.equal(latest(saved, month).entries.get('A').row.dept, '测试部门')
})
