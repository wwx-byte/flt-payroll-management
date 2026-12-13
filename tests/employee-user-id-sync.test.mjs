import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { fixture } from './server-fixture.mjs'

test(
  '批量同步 userId 跳过失败和重复绑定，保存成功项并正确报告保存冲突',
  { timeout: 60000 },
  async (t) => {
    const { launch, password } = await fixture(t)
    const origin = await launch()
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.request.post(origin + '/login', {
      headers: { origin },
      form: { username: 'admin', password },
    })
    const read = async () =>
      (await page.request.get(origin + '/api/state')).json()
    const snapshot = await read()
    for (let i = 2; i <= 5; i++)
      snapshot.state.employees.push({
        id: 'TEST-00' + i,
        name: '测试员工' + i,
        dept: '测试部门',
        history: [],
        ...(i === 2
          ? { dingUserId: 'keep-user' }
          : i === 5
            ? { dingUserId: 'stable-user' }
            : {}),
      })
    assert.equal(
      (
        await page.request.post(origin + '/api/state', {
          headers: { origin },
          data: snapshot,
        })
      ).status(),
      200,
    )
    await page.goto(origin + '/employees')
    let mode = 'mixed'
    const queried = []
    await page.route('**/api/employees/ding-user', (route) => {
      const { employeeId, name } = route.request().postDataJSON()
      queried.push(employeeId)
      assert.ok(name.startsWith('测试员工'))
      const failed = mode === 'failed' || employeeId === 'TEST-002'
      return route.fulfill({
        status: failed ? 400 : 200,
        contentType: 'application/json',
        body: JSON.stringify(
          failed
            ? {
                defined: true,
                code: 'BAD_REQUEST',
                status: 400,
                message: '未找到姓名和工号均匹配的钉钉员工。',
              }
            : {
                userId:
                  employeeId === 'TEST-005'
                    ? 'stable-user'
                    : employeeId === 'TEST-003'
                      ? 'user-three'
                      : mode === 'conflict'
                        ? 'replacement-user'
                        : 'user-one',
              },
        ),
      })
    })
    await page.getByRole('button', { name: '同步 userId', exact: true }).click()
    let dialog = page.getByRole('dialog', {
      name: 'userId 同步结果',
      exact: true,
    })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('status')).toHaveText(
      '已更新 2 人，未变更 1 人，已跳过 2 人，未保存 0 人',
    )
    await expect(dialog).toContainText('匹配到的 userId 已绑定其他员工')
    await expect(dialog).toContainText('未找到姓名和工号均匹配')
    assert.deepEqual(
      new Set(queried),
      new Set(snapshot.state.employees.map((e) => e.id)),
    )
    const saved = await read()
    const ids = saved.state.employees.map((e) => [e.id, e.dingUserId])
    assert.deepEqual(ids, [
      ['TEST-001', 'user-one'],
      ['TEST-002', 'keep-user'],
      ['TEST-003', 'user-three'],
      ['TEST-004', undefined],
      ['TEST-005', 'stable-user'],
    ])
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    mode = 'failed'
    await page.getByRole('button', { name: '同步 userId', exact: true }).click()
    await expect(dialog.getByRole('status')).toHaveText(
      '已更新 0 人，未变更 0 人，已跳过 5 人，未保存 0 人',
    )
    assert.deepEqual(await read(), saved)
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    mode = 'conflict'
    await page.route('**/api/state', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              defined: true,
              code: 'CONFLICT',
              status: 409,
              message: '台账已被更新，请刷新。',
            }),
          })
        : route.continue(),
    )
    await page.getByRole('button', { name: '同步 userId', exact: true }).click()
    await expect(dialog.getByRole('status')).toHaveText(
      '已更新 0 人，未变更 2 人，已跳过 2 人，未保存 1 人',
    )
    await expect(dialog).toContainText('保存失败，请刷新后重试。')
    assert.deepEqual(await read(), saved)
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await page.reload()
    await expect(
      page.getByRole('cell', { name: 'user-one', exact: true }),
    ).toBeVisible()
    assert.deepEqual(errors, [])
  },
)

test(
  '新增员工按当前工号和姓名获取 userId，失败保留原值，保存时写入绑定',
  { timeout: 60000 },
  async (t) => {
    const { launch, password } = await fixture(t)
    const origin = await launch()
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    await page.request.post(origin + '/login', {
      headers: { origin },
      form: { username: 'admin', password },
    })
    const read = async () =>
      (await page.request.get(origin + '/api/state')).json()
    const snapshot = await read()
    snapshot.state.employees[0].dingUserId = 'existing-user'
    assert.equal(
      (
        await page.request.post(origin + '/api/state', {
          headers: { origin },
          data: snapshot,
        })
      ).status(),
      200,
    )
    await page.goto(origin + '/employees')
    let mode = 'duplicate'
    let calls = 0
    let release
    await page.route('**/api/employees/ding-user', async (route) => {
      calls++
      assert.deepEqual(route.request().postDataJSON(), {
        name: '新员工',
        employeeId: 'NEW-001',
      })
      if (mode === 'success')
        await new Promise((resolve) => {
          release = resolve
        })
      return route.fulfill({
        status: mode === 'failed' ? 503 : 200,
        contentType: 'application/json',
        body: JSON.stringify(
          mode === 'failed'
            ? {
                defined: true,
                code: 'SERVICE_UNAVAILABLE',
                status: 503,
                message: '钉钉员工详情查询失败（50002）。',
              }
            : { userId: mode === 'duplicate' ? 'existing-user' : 'new-user' },
        ),
      })
    })
    await page.getByRole('button', { name: '新增员工', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新增员工', exact: true })
    const error = page.getByRole('dialog', {
      name: '获取 userId 失败',
      exact: true,
    })
    await dialog.getByRole('button', { name: '获取', exact: true }).click()
    await expect(error).toContainText('请先填写工号和姓名。')
    assert.equal(calls, 0)
    await error.getByRole('button', { name: '知道了' }).click()
    for (const [label, value] of [
      ['工号', ' NEW-001 '],
      ['姓名', ' 新员工 '],
      ['部门', '新部门'],
    ])
      await dialog.getByLabel(label, { exact: true }).fill(value)
    await dialog.getByLabel('钉钉 userId').fill('keep-user')
    await dialog.getByRole('button', { name: '获取', exact: true }).click()
    await expect(error).toContainText('已绑定其他员工')
    await error.getByRole('button', { name: '知道了' }).click()
    await expect(dialog.getByLabel('钉钉 userId')).toHaveValue('keep-user')
    mode = 'failed'
    await dialog.getByRole('button', { name: '获取', exact: true }).click()
    await expect(error).toContainText('50002')
    await error.getByRole('button', { name: '知道了' }).click()
    await expect(dialog.getByLabel('钉钉 userId')).toHaveValue('keep-user')
    mode = 'success'
    await dialog.getByRole('button', { name: '获取', exact: true }).click()
    await expect(dialog.getByLabel('工号', { exact: true })).toBeDisabled()
    await expect(dialog.getByLabel('姓名', { exact: true })).toBeDisabled()
    await expect(
      dialog.getByRole('button', { name: '保存', exact: true }),
    ).toBeDisabled()
    await expect.poll(() => typeof release).toBe('function')
    release()
    await expect(dialog.getByLabel('钉钉 userId')).toHaveValue('new-user')
    assert.equal((await read()).state.employees.length, 1)
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toBeHidden()
    const employee = (await read()).state.employees.find(
      (e) => e.id === 'NEW-001',
    )
    assert.deepEqual(employee, {
      id: 'NEW-001',
      name: '新员工',
      dept: '新部门',
      history: [],
      dingUserId: 'new-user',
    })
    await page.reload()
    await expect(
      page.getByRole('cell', { name: 'new-user', exact: true }),
    ).toBeVisible()
  },
)
