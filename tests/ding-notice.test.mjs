import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './server-fixture.mjs'
import { join } from 'node:path'
import { receipt } from '../src/server/receipt.ts'
import { pushNotice } from '../src/server/ding-notice.ts'
import { readState, saveState } from '../src/server/store.ts'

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
  assert.equal(
    new URL(messages[1].single_url).origin,
    'https://payroll.example.com',
  )
  const id = messages[1].single_url.split('/').pop()
  const open = (code, action) =>
    receipt(
      new Request(messages[1].single_url, {
        method: 'POST',
        body: JSON.stringify({ code, action }),
      }),
      id,
      'nonce',
    )
  assert.equal((await open('wrong', 'view')).status, 403)
  assert.equal(
    (await (await open('test-user', 'view')).json()).confirmedAt,
    null,
  )
  const remind = () => pushNotice({ ...input, reminder: true })
  mode = 'failed'
  assert.equal((await remind()).status, 'failed')
  mode = 'accepted'
  const reminders = await Promise.allSettled([remind(), remind()])
  assert.equal(reminders.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(messages[3].single_url, messages[1].single_url)
  const first = await (await open('test-user', 'confirm')).json()
  assert.ok(first.confirmedAt)
  await assert.rejects(remind(), /无法再次提醒/)
  assert.deepEqual(await (await open('test-user', 'confirm')).json(), first)
  const next = structuredClone(state)
  next.batches[0].versions.push({ ...next.batches[0].versions[0], number: 2 })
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
  assert.match(messages[0].markdown, /2026 年 10 月的工资条已生成/)
  assert.match(messages[4].markdown, /2026 年 10 月的工资条已更新至第 2 版/)
})
