import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './server-fixture.mjs'
import { join } from 'node:path'
import { receipt, receiptConfig } from '../src/server/receipt.ts'
import { pushNotice } from '../src/server/ding-notice.ts'
import {
  database,
  readState,
  saveState,
  withdrawSlip,
} from '../src/server/store.ts'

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
    if (String(url).includes('getsendresult'))
      return Response.json({
        errcode: 0,
        send_result:
          mode === 'blocked'
            ? { forbidden_list: [{ userid: 'test-user', code: '143106' }] }
            : { unread_user_id_list: ['test-user'] },
      })
    if (String(url).includes('getuserinfo')) {
      if (body.code === 'rejected-code')
        return Response.json({ errcode: 40029 })
      if (body.code === 'missing-user') return Response.json({ errcode: 0 })
      return Response.json({ errcode: 0, result: { userid: body.code } })
    }
    assert.equal(body.userid_list, 'test-user')
    assert.equal(body.to_all_user, false)
    assert.equal(body.msg.msgtype, 'action_card')
    messages.push(body.msg.action_card)
    deliveries++
    if (mode === 'withdraw-during-send') withdrawSlip({ ...input, version: 3 })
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
  const beforePush = readState()
  assert.equal((await pushNotice(input)).status, 'failed')
  const currentSlip = () => readState().state.batches[0].versions[0].slips[0]
  assert.equal(currentSlip().status, 'sent')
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
  const id = new URL(messages[1].single_url).pathname.split('/').pop()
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
  for (const [code, stage, status] of [
    ['rejected-code', 'IDENTITY_REJECTED', 403],
    ['missing-user', 'IDENTITY_USER_MISSING', 503],
  ]) {
    const response = await open(code, 'view')
    assert.equal(response.status, status)
    assert.ok((await response.text()).includes(stage))
  }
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
  mode = 'blocked'
  const blocked = await remind()
  assert.equal(blocked.status, 'failed')
  assert.match(blocked.message, /相同内容.*143106/)
  await assert.rejects(remind(), /今天已提交过签收提醒/)
  assert.equal(deliveries, 3)
  database()
    .prepare('UPDATE ding_notice SET reminderDay=? WHERE receiptId=?')
    .run('2020-01-01', id)
  mode = 'accepted'
  process.env.PAYROLL_PUBLIC_ORIGIN = 'https://public-payroll.example.test'
  const reminders = await Promise.allSettled([remind(), remind()])
  assert.equal(reminders.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(
    messages[3].single_url,
    'https://public-payroll.example.test/receipt/' + id + '?showmenu=false',
  )
  assert.equal(
    database()
      .prepare('SELECT receiptUrl FROM ding_notice WHERE receiptId=?')
      .get(id).receiptUrl,
    'https://public-payroll.example.test/receipt/' + id,
  )
  assert.equal(messages[0].single_url, messages[1].single_url)
  assert.deepEqual(
    database()
      .prepare(
        'SELECT kind,status,error_code FROM delivery_attempt ORDER BY attempt_id',
      )
      .all()
      .map((a) => [a.kind, a.status, a.error_code]),
    [
      ['send', 'failed', '60011'],
      ['send', 'accepted', null],
      ['reminder', 'failed', '143106'],
      ['reminder', 'accepted', null],
    ],
  )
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
  assert.deepEqual(first.confirmation, {
    confirmedAt: first.confirmedAt,
    verified: true,
    signature,
  })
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
  next.batches[0].versions[1].slips[0].details.push(['备注', '更正'])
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
  assert.equal((await open('test-user', 'confirm')).status, 410)
  assert.equal(readState().state.batches[0].versions[1].slips[0].status, 'sent')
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
  for (const message of messages) {
    assert.deepEqual(
      new URL(message.single_url).searchParams.getAll('showmenu'),
      ['false'],
    )
    assert.equal(message.single_title, '查看并确认')
    assert.equal(message.title, '2026年10月工资条')
    assert.equal(
      message.markdown,
      '您 2026 年 10 月的工资条已发放，请核对并确认。',
    )
  }
  assert.throws(() => withdrawSlip({ ...input, version: 2 }), /已确认/)
  const latest = readState()
  latest.state.batches[0].versions.push({
    ...latest.state.batches[0].versions[1],
    number: 3,
    slips: [{ ...currentSlip(), status: 'draft' }],
  })
  saveState(latest.rev, latest.state)
  assert.throws(
    () => withdrawSlip({ ...input, version: 3 }),
    /没有可撤回的发放链接/,
  )
  mode = 'withdraw-during-send'
  await pushNotice({ ...input, version: 3 })
  const withdrawnId = new URL(messages.at(-1).single_url).pathname
    .split('/')
    .pop()
  assert.equal(receiptConfig(withdrawnId).status, 410)
  const withdrawnRev = readState().rev
  withdrawSlip({ ...input, version: 3 })
  assert.equal(readState().rev, withdrawnRev)
  assert.equal(
    readState().state.batches[0].versions.at(-1).slips[0].status,
    'draft',
  )
  database()
    .prepare(
      "UPDATE notice_template SET title=?,body=?,button=? WHERE kind='send'",
    )
    .run('工资条 {年}/{月}', '工资正文 {月}', '查看工资条')
  mode = 'accepted'
  assert.equal((await pushNotice({ ...input, version: 3 })).status, 'accepted')
  const reissuedId = new URL(messages.at(-1).single_url).pathname
    .split('/')
    .pop()
  for (const kind of ['send', 'reminder']) {
    if (kind === 'reminder')
      await pushNotice({ ...input, version: 3, reminder: true })
    const card = messages.at(-1)
    assert.equal(card.title, '工资条 2026/10')
    assert.equal(card.markdown, '工资正文 10')
    assert.equal(card.single_title, '查看工资条')
    assert.equal(new URL(card.single_url).pathname, '/receipt/' + reissuedId)
  }
  assert.notEqual(reissuedId, withdrawnId)
  assert.equal(receiptConfig(reissuedId).corpId, 'dingtest')
  assert.equal(receiptConfig(withdrawnId).status, 410)
  assert.equal(
    readState().state.batches[0].versions.at(-1).slips[0].status,
    'sent',
  )
  for (const action of ['view', 'confirm']) {
    const response = await receipt(
      new Request(messages.at(-1).single_url, {
        method: 'POST',
        body: JSON.stringify({ action, code: 'test-user', signature }),
      }),
      withdrawnId,
    )
    assert.equal(response.status, 410)
    assert.doesNotMatch(await response.text(), /撤回|实发/)
  }
  assert.equal(
    database()
      .prepare('SELECT confirmedAt FROM ding_notice WHERE receiptId=?')
      .get(reissuedId).confirmedAt,
    null,
  )
  assert.deepEqual(withdrawSlip({ ...input, version: 3 }), { status: 'draft' })
  assert.equal(
    readState().state.batches[0].versions.at(-1).slips[0].status,
    'draft',
  )
  assert.equal(receiptConfig(reissuedId).status, 410)
})
