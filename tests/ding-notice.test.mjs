import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './server-fixture.mjs'
import { join } from 'node:path'
import { receipt } from '../src/server/receipt.ts'
import { pushNotice } from '../src/server/ding-notice.ts'
import { database, readState, saveState } from '../src/server/store.ts'

test('单人工作通知仅发给已绑定账号，超时与重复提交不会重发', async (t) => {
  const { root } = await fixture(t)
  process.env.PAYROLL_DATA_DIR = join(root, 'data')
  Object.assign(process.env, {
    DINGTALK_APP_KEY: 'test',
    DINGTALK_APP_SECRET: 'test',
    DINGTALK_AGENT_ID: '1',
    DINGTALK_CORP_ID: 'dingtest',
    PAYROLL_PUBLIC_ORIGIN: 'https://payroll.example.com',
  })
  const { state, rev } = readState()
  state.employees[0].dingUserId = 'test-user'
  saveState(rev, state)
  const messages = []
  let deliveries = 0,
    mode = 'failed'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('/oauth2/'))
      return Response.json({ accessToken: 'token', expireIn: 7200 })
    const body = JSON.parse(options.body)
    if (String(url).includes('getuserinfo'))
      return Response.json({ errcode: 0, result: { userid: body.code } })
    assert.equal(body.userid_list, 'test-user')
    assert.equal(body.to_all_user, false)
    assert.equal(body.msg.msgtype, 'action_card')
    assert.equal(body.msg.action_card.single_title, '查看并确认')
    messages.push(body.msg.action_card)
    deliveries++
    if (mode === 'timeout') throw Error('timeout')
    return Response.json(
      mode === 'failed' ? { errcode: 60011 } : { errcode: 0, task_id: 123 },
    )
  })
  const input = {
    month: '2026-10',
    version: 1,
    employeeId: state.employees[0].id,
    expectedUserId: 'test-user',
  }
  await assert.rejects(pushNotice({ ...input, expectedUserId: 'another' }))
  assert.equal(deliveries, 0)
  assert.equal((await pushNotice(input)).status, 'failed')
  const currentSlip = () => readState().state.batches[0].versions[0].slips[0]
  assert.equal(currentSlip().status, 'historical')
  const beforePush = readState()
  mode = 'accepted'
  const attempts = await Promise.allSettled([
    pushNotice(input),
    pushNotice(input),
  ])
  assert.equal(
    attempts.filter(
      (r) => r.status === 'fulfilled' && r.value.status === 'accepted',
    ).length,
    1,
  )
  assert.equal(deliveries, 2)
  assert.equal(currentSlip().status, 'sent')
  assert.throws(
    () => saveState(beforePush.rev, beforePush.state),
    /数据已在其他窗口更新/,
  )
  assert.equal(
    new URL(messages[1].single_url).origin,
    'https://payroll.example.com',
  )
  const id = messages[1].single_url.split('/').pop()
  const signature = [
    [
      [0, 10],
      [120, 20],
      [80, 100],
    ],
  ]
  const open = (code, action, ink = signature) =>
    receipt(
      new Request(messages[1].single_url, {
        method: 'POST',
        body: JSON.stringify({
          code,
          action,
          signature: action === 'confirm' ? ink : undefined,
        }),
      }),
      id,
    )
  assert.equal((await open('wrong', 'view')).status, 403)
  const viewed = await (await open('test-user', 'view')).json()
  assert.equal(viewed.confirmedAt, null)
  assert.equal(viewed.row.id, currentSlip().id)
  assert.deepEqual(viewed.row.details, currentSlip().details)
  assert.equal(viewed.row.net, currentSlip().net)
  assert.equal(viewed.version, input.version)
  assert.equal(viewed.month, input.month)
  const sentState = readState().state
  const rebound = structuredClone(sentState)
  rebound.employees[0].dingUserId = 'changed-user'
  saveState(readState().rev, rebound)
  assert.equal((await open('test-user', 'view')).status, 403)
  assert.equal((await open('test-user', 'confirm')).status, 403)
  saveState(readState().rev, sentState)
  const remind = () => pushNotice({ ...input, reminder: true })
  mode = 'failed'
  assert.equal((await remind()).status, 'failed')
  mode = 'accepted'
  const reminders = await Promise.allSettled([remind(), remind()])
  assert.equal(reminders.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(messages[3].single_url, messages[1].single_url)
  for (const invalid of [
    null,
    [],
    [
      [
        [10, 10],
        [10, 10],
      ],
    ],
    [
      [
        [0, 0],
        [2000, 20],
      ],
    ],
  ]) {
    assert.equal((await open('test-user', 'confirm', invalid)).status, 400)
  }
  assert.equal((await open('wrong', 'confirm')).status, 403)
  const storedSignature = () =>
    database()
      .prepare('SELECT signature FROM ding_notice WHERE receiptId=?')
      .get(id).signature
  assert.equal(storedSignature(), null)
  assert.equal(currentSlip().status, 'sent')
  const first = await (await open('test-user', 'confirm')).json()
  assert.ok(first.confirmedAt)
  assert.equal(currentSlip().status, 'signed')
  const confirmedRev = readState().rev
  await assert.rejects(remind(), /无法再次提醒/)
  assert.deepEqual(await (await open('test-user', 'confirm')).json(), first)
  await open('test-user', 'confirm', [
    [
      [30, 30],
      [40, 40],
    ],
  ])
  assert.deepEqual(JSON.parse(storedSignature()), signature)
  assert.equal(readState().rev, confirmedRev)
  const next = readState().state
  next.batches[0].versions.push({ ...next.batches[0].versions[0], number: 2 })
  assert.throws(() => saveState(readState().rev, next), /新版工资条不能继承/)
  next.batches[0].versions[1] = structuredClone(next.batches[0].versions[1])
  next.batches[0].versions[1].slips[0].status = 'draft'
  saveState(readState().rev, next)
  process.env.PAYROLL_PUBLIC_ORIGIN = 'ftp://payroll.example.com'
  await assert.rejects(pushNotice({ ...input, version: 2 }), /HTTP 或 HTTPS/)
  process.env.PAYROLL_PUBLIC_ORIGIN = 'http://192.168.3.86:8766'
  mode = 'timeout'
  assert.equal((await pushNotice({ ...input, version: 2 })).status, 'unknown')
  await assert.rejects(pushNotice({ ...input, version: 2 }))
  assert.equal(deliveries, 5)
  assert.equal(
    new URL(messages[4].single_url).origin,
    'http://192.168.3.86:8766',
  )
  assert.equal((await open('test-user', 'confirm')).status, 409)
  assert.equal(
    readState().state.batches[0].versions[1].slips[0].status,
    'draft',
  )
  const uncertain = messages[4].single_url
  const confirmation = await receipt(
    new Request(uncertain, {
      method: 'POST',
      body: JSON.stringify({ code: 'test-user', action: 'confirm', signature }),
    }),
    new URL(uncertain).pathname.split('/').pop(),
  )
  assert.equal(confirmation.status, 200)
  const signedRev = readState().rev
  database()
    .prepare(
      "UPDATE ding_notice SET status='accepted' WHERE month=? AND version=? AND employeeId=?",
    )
    .run(input.month, 2, input.employeeId)
  assert.equal(
    readState().state.batches[0].versions[1].slips[0].status,
    'signed',
  )
  assert.equal(readState().rev, signedRev)
  assert.match(messages[0].markdown, /2026 年 10 月的工资条已生成/)
  assert.match(messages[4].markdown, /2026 年 10 月的工资条已更新至第 2 版/)
})
