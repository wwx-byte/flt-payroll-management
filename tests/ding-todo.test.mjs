import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture } from './server-fixture.mjs'
import {
  database,
  readState,
  saveState,
  withdrawSlip,
} from '../src/server/store.ts'
import { pushNotice } from '../src/server/ding-notice.ts'
import { receipt } from '../src/server/receipt.ts'
import { syncDingTodos } from '../src/server/ding-todo.ts'

test('工资条待办持久同步、去重、签收完成和撤回删除', async (t) => {
  const { root, sync } = await fixture(t)
  process.env.PAYROLL_DATA_DIR = join(root, 'data')
  Object.assign(process.env, {
    DINGTALK_APP_KEY: 'synthetic-key',
    DINGTALK_APP_SECRET: 'synthetic-secret',
    DINGTALK_AGENT_ID: '1',
    DINGTALK_CORP_ID: 'dingtest',
    PAYROLL_PUBLIC_ORIGIN: 'https://payroll.example.test',
  })
  delete process.env.DINGTALK_TODO_CREATOR_USER_ID
  const db = database()
  const tasks = new Map()
  const calls = []
  let mode = '',
    current,
    recipient,
    sequence = 0
  const signature = [
    [
      [1, 1],
      [80, 40],
    ],
  ]
  const sign = (entry, code = entry.expectedUserId) =>
    receipt(
      new Request(entry.url, {
        method: 'POST',
        body: JSON.stringify({ action: 'confirm', code, signature }),
      }),
      entry.receiptId,
    )
  const job = (entry) =>
    db.prepare('SELECT * FROM ding_todo WHERE payslip_id=?').get(entry.id)
  const retry = (entry) =>
    db
      .prepare('UPDATE ding_todo SET next_attempt=0 WHERE payslip_id=?')
      .run(entry.id)
  const modify = (entry) => {
    const { rev, state } = readState()
    const prior = state.batches[0].versions
      .find((v) => v.number === entry.version)
      .slips.find((s) => s.id === entry.employeeId)
    state.batches[0].versions.push({
      number: state.batches[0].versions.length + 1,
      partial: true,
      source: 'correction.xlsx',
      createdAt: new Date().toISOString(),
      slips: [
        {
          ...prior,
          status: 'draft',
          details: [...prior.details, ['备注', '更正']],
        },
      ],
    })
    saveState(rev, state)
  }
  t.mock.method(globalThis, 'fetch', async (address, options = {}) => {
    const url = new URL(address)
    const body = options.body ? JSON.parse(options.body) : undefined
    if (url.pathname.includes('/oauth2/'))
      return Response.json({ accessToken: 'synthetic-token', expireIn: 7200 })
    if (url.pathname.endsWith('/user/get')) {
      if (mode === 'directory-fail')
        return Response.json({
          errcode: 50002,
          errmsg: 'private upstream detail',
        })
      return Response.json({
        errcode: 0,
        result: { userid: body.userid, unionid: 'union-' + body.userid },
      })
    }
    if (url.pathname.endsWith('/getuserinfo'))
      return Response.json({ errcode: 0, result: { userid: body.code } })
    if (url.pathname.endsWith('/asyncsend_v2')) {
      recipient = body.userid_list
      calls.push({ method: 'notice', body })
      return Response.json({ errcode: 0, task_id: 123 })
    }
    if (url.pathname.endsWith('/getsendresult'))
      return Response.json({
        errcode: 0,
        send_result: { unread_user_id_list: [recipient] },
      })
    assert.equal(url.origin, 'https://api.dingtalk.com')
    assert.equal(
      options.headers['x-acs-dingtalk-access-token'],
      'synthetic-token',
    )
    calls.push({ method: options.method, path: url.pathname, body })
    const missing = () =>
      Response.json(
        {
          code: 'todo.taskGetBySourceId.paramError',
          message: 'task not exist',
        },
        { status: 404 },
      )
    if (url.pathname.includes('/sources/')) {
      if (mode === 'lookup-denied')
        return Response.json(
          { code: 'Forbidden', message: 'task not exist' },
          { status: 403 },
        )
      const task = tasks.get(decodeURIComponent(url.pathname.split('/').pop()))
      return task ? Response.json(task) : missing()
    }
    if (options.method === 'POST') {
      if (mode === 'create-denied')
        return Response.json(
          { code: 'Forbidden', message: 'private upstream detail' },
          { status: 403 },
        )
      assert.equal(body.creatorId, 'union-creator')
      assert.deepEqual(body.executorIds, ['union-' + current.expectedUserId])
      assert.deepEqual(body.detailUrl, {
        appUrl:
          process.env.PAYROLL_PUBLIC_ORIGIN + '/receipt/' + current.receiptId,
        pcUrl:
          process.env.PAYROLL_PUBLIC_ORIGIN + '/receipt/' + current.receiptId,
      })
      assert.equal(body.isOnlyShowExecutor, true)
      assert.equal(body.subject, '请确认2026年10月-工资条')
      assert.ok(!JSON.stringify(body).includes('123456'))
      assert.ok(!tasks.has(body.sourceId), '同一 sourceId 不能重复创建待办')
      const task = { id: 'task-' + ++sequence, ...body }
      tasks.set(body.sourceId, task)
      if (mode === 'timeout-created') throw Error('response lost')
      if (mode === 'withdraw-during-create') withdrawSlip(current)
      if (mode === 'sign-during-create')
        assert.equal((await sign(current)).status, 200)
      if (mode === 'correct-during-create') modify(current)
      return Response.json(task)
    }
    const task = [...tasks.values()].find(
      (item) => item.id === url.pathname.split('/').pop(),
    )
    if (!task) return missing()
    if (options.method === 'PUT') {
      if (mode === 'complete-fail')
        return Response.json({ code: 'SystemError' }, { status: 503 })
      assert.deepEqual(body, { done: true })
      task.done = true
      return Response.json({ result: true })
    }
    assert.equal(options.method, 'DELETE')
    tasks.delete(task.sourceId)
    return Response.json({ result: true })
  })

  async function issue() {
    const { rev, state } = readState()
    const employeeId = 'TODO-' + state.employees.length
    const user = 'user-' + employeeId
    const row = {
      ...state.batches[0].versions[0].slips[0],
      id: employeeId,
      name: '合成员工',
      status: 'draft',
    }
    state.employees.push({
      ...state.employees[0],
      id: employeeId,
      name: row.name,
      dingUserId: user,
      history: [],
    })
    const version = state.batches[0].versions.length + 1
    state.batches[0].versions.push({
      number: version,
      partial: true,
      source: 'todo-test.xlsx',
      createdAt: new Date().toISOString(),
      slips: [row],
    })
    saveState(rev, state)
    const input = {
      month: '2026-10',
      version,
      employeeId,
      expectedUserId: user,
    }
    assert.equal((await pushNotice(input)).status, 'accepted')
    const record = db
      .prepare(
        'SELECT payslip_id,receiptId,receiptUrl FROM ding_notice WHERE month=? AND version=? AND employeeId=?',
      )
      .get(input.month, version, employeeId)
    return (current = {
      ...input,
      id: record.payslip_id,
      receiptId: record.receiptId,
      url: record.receiptUrl,
    })
  }

  await t.test(
    '配置前保持工作通知；启用后补建旧待办，重复扫描和再次提醒不重复创建',
    async () => {
      const entry = await issue()
      await syncDingTodos()
      assert.equal(job(entry), undefined)
      process.env.PAYROLL_PUBLIC_ORIGIN = 'https://new-public.example.test'
      assert.notEqual(
        new URL(entry.url).origin,
        process.env.PAYROLL_PUBLIC_ORIGIN,
      )
      process.env.DINGTALK_TODO_CREATOR_USER_ID = 'creator'
      await Promise.all([syncDingTodos(), syncDingTodos()])
      assert.equal(job(entry).state, 'open')
      assert.equal(tasks.size, 1)
      assert.equal(
        (await pushNotice({ ...entry, reminder: true })).status,
        'accepted',
      )
      await syncDingTodos()
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1)
      assert.equal((await sign(entry, 'wrong-user')).status, 403)
      assert.equal(job(entry).state, 'open')
      assert.equal((await sign(entry)).status, 200)
      mode = 'complete-fail'
      await syncDingTodos()
      assert.equal(job(entry).state, 'open')
      assert.match(job(entry).error, /待办接口失败/)
      assert.ok(job(entry).next_attempt > Date.now())
      assert.ok(
        db
          .prepare('SELECT confirmedAt FROM payslip_receipt WHERE payslip_id=?')
          .get(entry.id).confirmedAt,
      )
      mode = ''
      retry(entry)
      await syncDingTodos()
      assert.equal(job(entry).state, 'done')
      const before = calls.length
      await syncDingTodos()
      assert.equal(calls.length, before)
    },
  )

  await t.test('撤回和重复删除；重新推送生成独立待办', async () => {
    const entry = await issue()
    await syncDingTodos()
    const oldTask = job(entry).task_id
    withdrawSlip(entry)
    await syncDingTodos()
    assert.equal(job(entry).state, 'deleted')
    assert.ok(![...tasks.values()].some((task) => task.id === oldTask))
    assert.equal((await pushNotice(entry)).status, 'accepted')
    const record = db
      .prepare(
        'SELECT payslip_id,receiptId,receiptUrl FROM ding_notice WHERE employeeId=?',
      )
      .get(entry.employeeId)
    current = {
      ...entry,
      id: record.payslip_id,
      receiptId: record.receiptId,
      url: record.receiptUrl,
    }
    await syncDingTodos()
    assert.notEqual(job(current).task_id, oldTask)
    const recreated = job(current)
    tasks.delete('payroll-' + current.receiptId)
    withdrawSlip(current)
    await syncDingTodos()
    assert.equal(job(current).state, 'deleted')
    assert.equal(job(current).error, null)
    assert.ok(recreated.task_id)
  })

  await t.test(
    '创建已成功但响应丢失，进程重启按 sourceId 恢复，不重复创建',
    async () => {
      const entry = await issue()
      mode = 'timeout-created'
      await syncDingTodos()
      assert.equal(job(entry).task_id, null)
      assert.equal(job(entry).attempted, 1)
      assert.ok(job(entry).error)
      const remoteId = tasks.get('payroll-' + entry.receiptId).id
      retry(entry)
      const before = calls.filter((c) => c.method === 'POST').length
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      globalThis.fetch = async (url, options) => {
        if (String(url).includes('/oauth2/')) return Response.json({accessToken:'synthetic-token',expireIn:7200})
        if (String(url).includes('/sources/')) return Response.json({id:${JSON.stringify(remoteId)}})
        throw Error('恢复时不应重复创建待办')
      }
      const {syncDingTodos} = await import('./src/server/ding-todo.ts')
      await syncDingTodos()
    `,
        ],
        { cwd: process.cwd(), env: process.env, stdio: 'pipe' },
      )
      assert.equal(job(entry).task_id, remoteId)
      assert.equal(job(entry).state, 'open')
      assert.equal(calls.filter((c) => c.method === 'POST').length, before)
      mode = ''
      withdrawSlip(entry)
      await syncDingTodos()
      assert.equal(job(entry).state, 'deleted')
    },
  )

  await t.test('结果不明时撤回先找回再删除，不受创建重试延迟阻挡', async () => {
    const entry = await issue()
    mode = 'timeout-created'
    await syncDingTodos()
    assert.ok(job(entry).next_attempt > Date.now())
    assert.equal(job(entry).task_id, null)
    mode = ''
    withdrawSlip(entry)
    await syncDingTodos()
    assert.equal(job(entry).state, 'deleted')
    assert.ok(!tasks.has('payroll-' + entry.receiptId))
  })

  await t.test('尚未发起创建时，修正发起人配置可恢复任务', async () => {
    process.env.DINGTALK_TODO_CREATOR_USER_ID = 'bad-creator'
    const entry = await issue()
    mode = 'directory-fail'
    await syncDingTodos()
    assert.equal(job(entry).attempted, 0)
    assert.equal(job(entry).creator_user_id, 'bad-creator')
    process.env.DINGTALK_TODO_CREATOR_USER_ID = 'creator'
    mode = ''
    await syncDingTodos()
    assert.equal(job(entry).creator_user_id, 'creator')
    assert.equal(job(entry).state, 'open')
    withdrawSlip(entry)
    await syncDingTodos()
  })

  await t.test('权限失败不丢任务，查询被拒绝不会误判不存在并重建', async () => {
    const entry = await issue()
    mode = 'create-denied'
    await syncDingTodos()
    assert.ok(job(entry).error)
    assert.ok(!job(entry).error.includes('private upstream detail'))
    mode = 'lookup-denied'
    retry(entry)
    const before = calls.filter((c) => c.method === 'POST').length
    await syncDingTodos()
    assert.equal(calls.filter((c) => c.method === 'POST').length, before)
    mode = ''
    retry(entry)
    await syncDingTodos()
    assert.equal(job(entry).state, 'open')
    withdrawSlip(entry)
    await syncDingTodos()
  })

  await t.test(
    '绑定变更清理待办，恢复绑定不会把已删除任务误报为未完成',
    async () => {
      const entry = await issue()
      await syncDingTodos()
      const oldTask = job(entry).task_id
      const changeBinding = (value) => {
        const snapshot = readState()
        snapshot.state.employees.find(
          (e) => e.id === entry.employeeId,
        ).dingUserId = value
        saveState(snapshot.rev, snapshot.state)
      }
      changeBinding('rebound-user')
      await syncDingTodos()
      assert.equal(job(entry).state, 'deleted')
      changeBinding(entry.expectedUserId)
      await syncDingTodos()
      assert.equal(job(entry).state, 'deleted')
      assert.match(job(entry).error, /撤回工资条后重新推送/)
      assert.ok(![...tasks.values()].some((item) => item.id === oldTask))
      withdrawSlip(entry)
      await syncDingTodos()
      assert.equal(job(entry).error, null)
    },
  )

  await t.test('移除配置后停止补建，但已有待办仍能完成和删除', async () => {
    const open = await issue()
    await syncDingTodos()
    const pending = await issue()
    mode = 'create-denied'
    await syncDingTodos()
    delete process.env.DINGTALK_TODO_CREATOR_USER_ID
    mode = ''
    retry(pending)
    const before = calls.length
    await syncDingTodos()
    assert.equal(calls.length, before)
    assert.equal((await sign(open)).status, 200)
    await syncDingTodos()
    assert.equal(job(open).state, 'done')
    withdrawSlip(pending)
    await syncDingTodos()
    assert.equal(job(pending).state, 'deleted')
    process.env.DINGTALK_TODO_CREATOR_USER_ID = 'creator'
  })

  await t.test(
    '创建过程中的撤回、签收和更正，最终状态以本地最新记录为准',
    async () => {
      for (const [behavior, expected] of [
        ['withdraw-during-create', 'deleted'],
        ['sign-during-create', 'done'],
        ['correct-during-create', 'deleted'],
      ]) {
        mode = ''
        const entry = await issue()
        mode = behavior
        await syncDingTodos()
        assert.equal(job(entry).state, expected)
        assert.equal(job(entry).error, null)
      }
      mode = ''
    },
  )

  await t.test('Python 导入保留待办关联，后续更正删除旧待办', async () => {
    const entry = await issue()
    await syncDingTodos()
    const prior = job(entry).task_id
    sync([
      {
        month: '2026-11',
        source: 'python-correction.xlsx',
        checksum: 'python-correction',
        slips: [
          {
            id: entry.employeeId,
            name: '合成员工',
            dept: '测试部门',
            gross: 200000,
            withheld: 0,
            net: 200000,
            details: [['基本工资', 2000]],
            status: 'draft',
          },
        ],
      },
    ])
    assert.equal(job(entry).task_id, prior)
    modify(entry)
    await syncDingTodos()
    assert.equal(job(entry).state, 'deleted')
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined)
  })

  await t.test('通讯录读取失败后未发请求，签收可取消未创建的任务', async () => {
    const entry = await issue()
    mode = 'directory-fail'
    await syncDingTodos()
    assert.equal(job(entry).attempted, 0)
    assert.match(job(entry).error, /成员信息读权限/)
    assert.equal((await sign(entry)).status, 200)
    mode = ''
    await syncDingTodos()
    assert.equal(job(entry).state, 'done')
    assert.equal(job(entry).task_id, null)
  })
})
