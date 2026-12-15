import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { fixture } from './server-fixture.mjs'
import { join } from 'node:path'

test(
  'Lobe UI 响应式布局和主要薪资业务流程',
  { timeout: 100_000 },
  async (t) => {
    const { launch, password, root } = await fixture(t)
    const url = await launch()
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().includes('Content Security Policy'))
        errors.push(m.text())
    })
    await page.goto(url + '/analysis')
    await expect(page).toHaveURL(url + '/login?page=analysis')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByLabel('账号')).toHaveAccessibleDescription(
      '请输入账号。',
    )
    await page.getByLabel('账号').fill('admin')
    await page.getByLabel('密码').fill(password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page).toHaveURL(url + '/analysis')
    await page.getByRole('link', { name: '系统配置' }).click()
    await page
      .getByRole('textbox', { name: '正文' })
      .fill('{月} 月工资条已生成')
    await page.getByRole('button', { name: '保存通知模板' }).click()
    await expect(
      page.getByText('通知模板已保存。', { exact: true }).first(),
    ).toBeVisible()
    await page.reload()
    await expect(page.getByRole('textbox', { name: '正文' })).toHaveValue(
      '{月} 月工资条已生成',
    )
    const verification = page.getByRole('switch', { name: '验证钉钉 user_id' })
    await expect(verification).toBeChecked()
    await verification.click()
    await expect(verification).not.toBeChecked()
    await page.reload()
    await expect(verification).toBeVisible()
    await expect(verification).not.toBeChecked()
    await verification.click()
    await expect(verification).toBeChecked()
    await page.reload()
    await expect(verification).toBeChecked()
    await page.getByRole('link', { name: '薪酬总览' }).click()
    await expect(page.locator('h1')).toHaveText('薪酬总览')
    await expect(page.locator('.page-head p')).toHaveCount(0)
    await expect(page.locator('.lobe-button').first()).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 540 })
    const navigation = page.getByRole('navigation')
    const before = await navigation.boundingBox()
    const main = page.getByRole('main')
    await main.hover()
    await page.mouse.wheel(0, 400)
    await expect
      .poll(() => main.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0)
    assert.deepEqual(await navigation.boundingBox(), before)
    assert.equal(await page.evaluate(() => window.scrollY), 0)
    for (const width of [1280, 900, 700, 390]) {
      await page.setViewportSize({ width, height: 820 })
      await expect(page.locator('.cards')).toBeVisible()
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${width}: page overflow`,
      )
      await page
        .getByRole('navigation')
        .getByRole('link', { name: '薪资台账' })
        .click()
      await expect(page.getByLabel('薪资月份')).toBeVisible()
      await page
        .getByRole('button', { name: '导入工资表', exact: true })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      assert.ok(
        (await page.getByRole('dialog').boundingBox()).width <= width,
        `${width}: modal overflow`,
      )
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await page
        .getByRole('navigation')
        .getByRole('link', { name: '薪酬总览' })
        .click()
    }
    await page.setViewportSize({ width: 1280, height: 820 })
    await page
      .getByRole('navigation')
      .getByRole('link', { name: '员工薪资档案' })
      .click()
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch()
      const data = await response.json()
      data.state.employees = Array.from({ length: 21 }, (_, i) => ({
        id: 'P-' + (i + 1),
        name: '分页员工' + (i + 1),
        dingUserId: [1, 2, 20].includes(i) ? 'ding-' + (i + 1) : undefined,
        dept: '测试部门',
        history: [],
      }))
      const version = data.state.batches[0].versions[0]
      version.slips = data.state.employees.map(({ id, name }) => ({
        ...version.slips[0],
        id,
        name,
      }))
      await route.fulfill({ response, json: data })
    })
    await page.reload()
    const employeeRows = page.locator(
      '#employee-results tbody tr[data-row-key]',
    )
    await expect(employeeRows).toHaveCount(20)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 650 })
      const toolbar = page.getByRole('search')
      const pager = page.locator('#employee-results nav')
      const scroller = page.locator('#employee-results .lobe-table-body')
      const initial = await toolbar.boundingBox()
      const pagination = await pager.boundingBox()
      assert.ok(pagination.y + pagination.height <= 650 && pagination.y > 550)
      assert.ok(
        await scroller.evaluate((el) => {
          el.scrollTop = el.scrollHeight
          return el.scrollTop > 0
        }),
      )
      assert.deepEqual(await toolbar.boundingBox(), initial)
      assert.deepEqual(await pager.boundingBox(), pagination)
    }
    await page.setViewportSize({ width: 1280, height: 820 })

    await expect(
      page.locator('#employee-results nav').getByRole('status'),
    ).toHaveText('共 21 位员工')
    await page
      .locator('#employee-results')
      .getByText('2', { exact: true })
      .click()
    await expect(employeeRows).toHaveCount(1)
    await expect(employeeRows).toContainText('P-21')
    await page.getByPlaceholder('输入工号').fill('P-1')
    await expect(employeeRows).toHaveCount(11)
    await expect(
      page.locator('#employee-results nav').getByRole('status'),
    ).toContainText('找到 11 位员工，共 21 位')
    await page.getByPlaceholder('输入工号').fill('absent')
    await expect(
      page.locator('#employee-results').getByRole('status'),
    ).toContainText('找到 0 位员工，共 21 位')
    for (const [title, scope] of [
      ['薪资台账', '#ledger-results'],
      ['工资条', '#payslip-results'],
    ]) {
      await page.getByRole('link', { name: title }).click()
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 700 })
        if (title === '工资条') {
          const labels = page.getByRole('search').locator('label')
          await expect(labels).toHaveCount(4)
          assert.ok(
            await labels.evaluateAll((items) =>
              items.every((label) => {
                const range = document.createRange()
                range.selectNodeContents(label.firstChild)
                const text = range.getBoundingClientRect()
                const control = label.firstElementChild.getBoundingClientRect()
                return (
                  text.right <= control.left &&
                  text.top < control.bottom &&
                  text.bottom > control.top
                )
              }),
            ),
            width + 'px 筛选标签应位于控件左侧',
          )
        }
        const body = page.locator(scope + ' .lobe-table-body')
        await expect(body.locator('tr[data-row-key]')).toHaveCount(20)
        const header = page.locator(scope + ' .lobe-table-header')
        const before = await header.boundingBox()
        assert.ok(
          await body.evaluate((el) => {
            el.scrollTop = el.scrollHeight
            return el.scrollTop > 0
          }),
        )
        assert.deepEqual(await header.boundingBox(), before)
        const footer = await page.locator(scope + ' nav').boundingBox()
        assert.ok(footer.y > 600 && footer.y + footer.height <= 700)
        if (title === '工资条') {
          const pager = page.locator(scope + ' nav')
          await pager.getByText('2', { exact: true }).click()
          await expect(body.locator('tr[data-row-key]')).toHaveCount(1)
          assert.equal(
            await body.evaluate((el) => getComputedStyle(el).overflowY),
            'auto',
          )
          await expect
            .poll(() =>
              body.evaluate((el) => el.scrollHeight - el.clientHeight),
            )
            .toBeLessThanOrEqual(1)
          assert.ok(
            await page.evaluate(() => {
              const main = document.querySelector('body > main')
              return (
                main.scrollHeight <= main.clientHeight + 1 &&
                document.documentElement.scrollHeight <= innerHeight + 1 &&
                Math.abs(
                  document.querySelector('#app').getBoundingClientRect()
                    .height - main.clientHeight,
                ) <= 1
              )
            }),
            width + 'px 工资条页面应填满可用高度',
          )
          await pager.getByText('1', { exact: true }).click()
        }
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('link', { name: '员工薪资档案' }).click()
    await page.getByRole('link', { name: '工资条' }).click()
    const batchRequests = []
    await page.route('**/api/notices', (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const input = route.request().postDataJSON()
      batchRequests.push(input)
      return route.fulfill({
        json:
          input.employeeId === 'P-2'
            ? { status: 'failed', message: '钉钉拒绝推送' }
            : { status: 'accepted', message: '工作通知已送达' },
      })
    })
    const batchButton = page.getByRole('button', { name: '批量推送' })
    await expect(batchButton).toBeDisabled()
    await expect(
      page.getByRole('checkbox', { name: '选择工资条 P-1', exact: true }),
    ).toBeDisabled()
    const firstEligible = page.getByRole('checkbox', {
      name: '选择工资条 P-2',
      exact: true,
    })
    await firstEligible.check()
    await expect(batchButton).toBeEnabled()
    await firstEligible.uncheck()
    await expect(batchButton).toBeDisabled()
    await page
      .getByRole('checkbox', { name: '全选当前筛选结果中可推送的工资条' })
      .check()
    await page
      .getByRole('checkbox', { name: '选择工资条 P-3', exact: true })
      .uncheck()
    await batchButton.click()
    const batchDialog = page.getByRole('dialog', {
      name: '2026-10 工资条批量推送',
    })
    await expect(batchDialog.getByRole('checkbox')).toHaveCount(0)
    await batchDialog.getByRole('button', { name: '确认推送（2 人）' }).click()
    await expect(batchDialog.getByRole('status')).toHaveText('已处理 2 / 2 人')
    await expect(
      batchDialog.getByRole('listitem').filter({ hasText: 'P-2，' }),
    ).toContainText('钉钉拒绝推送')
    await expect(
      batchDialog.getByRole('listitem').filter({ hasText: 'P-21，' }),
    ).toContainText('工作通知已送达')
    assert.deepEqual(
      batchRequests,
      [2, 21].map((i) => ({
        month: '2026-10',
        employeeId: 'P-' + i,
        expectedUserId: 'ding-' + i,
        version: 1,
        reminder: false,
      })),
    )
    await batchDialog.getByRole('button', { name: '完成' }).click()
    await page.unroute('**/api/notices')
    const unbound = page.getByRole('button', { name: '钉钉推送' }).first()
    await expect(unbound).toBeDisabled()
    await unbound.locator('..').hover()
    await expect(
      page.getByText('该员工未设置钉钉 userId，无法推送钉钉消息', {
        exact: true,
      }),
    ).toBeVisible()
    await page.getByRole('link', { name: '员工薪资档案' }).click()
    await page.unroute('**/api/state')
    await page.reload()
    await page.getByRole('button', { name: '编辑' }).click()
    const lookupButton = await page
      .getByRole('button', { name: '获取', exact: true })
      .boundingBox()
    const userIdInput = await page.getByLabel('钉钉 userId').boundingBox()
    const userIdLabel = await page
      .locator('.ding-user-field label')
      .boundingBox()
    assert.ok(Math.abs(lookupButton.y - userIdLabel.y) < 8)
    assert.ok(lookupButton.y + lookupButton.height <= userIdInput.y + 1)
    let lookupFailed = true
    await page.route('**/api/employees/ding-user', (route) => {
      assert.deepEqual(route.request().postDataJSON(), {
        name: '测试员工',
        employeeId: 'TEST-001',
      })
      return route.fulfill({
        status: lookupFailed ? 400 : 200,
        contentType: 'application/json',
        body: JSON.stringify(
          lookupFailed
            ? {
                defined: true,
                code: 'BAD_REQUEST',
                status: 400,
                message: '未找到姓名和工号均匹配的钉钉员工。',
              }
            : { userId: 'auto-user' },
        ),
      })
    })
    await page.getByLabel('钉钉 userId').fill('keep-user')
    await page.getByRole('button', { name: '获取', exact: true }).click()
    const lookupError = page.getByRole('dialog', { name: '获取 userId 失败' })
    await expect(lookupError).toContainText('未找到姓名和工号均匹配')
    await lookupError.getByRole('button', { name: '知道了' }).click()
    await expect(page.getByLabel('钉钉 userId')).toHaveValue('keep-user')
    lookupFailed = false
    await page.getByRole('button', { name: '获取', exact: true }).click()
    await expect(page.getByLabel('钉钉 userId')).toHaveValue('auto-user')
    await page.unroute('**/api/employees/ding-user')
    await page
      .getByRole('dialog')
      .getByLabel('钉钉 userId')
      .fill('invalid user')
    await page.getByRole('dialog').getByRole('button', { name: '保存' }).click()
    await expect(page.getByLabel('钉钉 userId')).toHaveAccessibleDescription(
      'userId 格式无效或已绑定其他员工。',
    )
    await page.getByRole('dialog').getByLabel('钉钉 userId').fill('sample-user')
    await page.getByRole('dialog').getByRole('button', { name: '保存' }).click()
    await expect(page.getByRole('cell', { name: 'sample-user' })).toBeVisible()
    await expect(page.getByRole('button', { name: '导出 userId' })).toHaveCount(
      0,
    )
    await page.getByRole('button', { name: '导入 userId' }).click()
    const importIds = page.getByRole('dialog', { name: '导入 userId' })
    await expect(importIds).toContainText('姓名、工号、UserId')
    const fileBytes = await page.evaluate(() => {
      const book = XLSX.utils.book_new()
      const sheet = XLSX.utils.aoa_to_sheet([
        ['姓名', '工号', 'USERID'],
        ['测试员工', 'TEST-001', '000123456789012345678'],
        ['新入职员工', '0002', 'new-hire-user'],
      ])
      XLSX.utils.book_append_sheet(book, sheet, '员工')
      return XLSX.write(book, { type: 'base64', bookType: 'xlsx' })
    })
    const choosing = page.waitForEvent('filechooser')
    await importIds.getByRole('button', { name: '选择文件并导入' }).click()
    await (
      await choosing
    ).setFiles({
      name: '员工.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(fileBytes, 'base64'),
    })
    await expect(
      page.getByRole('cell', { name: '000123456789012345678' }),
    ).toBeVisible()
    await page.reload()
    await expect(
      page.getByRole('cell', { name: '000123456789012345678' }),
    ).toBeVisible()
    const newHire = page.getByRole('row').filter({ hasText: 'new-hire-user' })
    await expect(newHire).toContainText('新入职员工')
    await expect(newHire).toContainText('0002')
    await expect(newHire).toContainText('待补充')
    await page.getByRole('link', { name: '薪资台账' }).click()
    await expect(
      page.getByRole('columnheader', { name: '状态', exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '生成本月工资条' }),
    ).toHaveCount(0)
    await page.reload()
    await page
      .getByRole('navigation')
      .getByRole('link', { name: '工资条' })
      .click()
    await page.getByRole('button', { name: '钉钉推送' }).click()
    await expect(page.getByRole('dialog')).toContainText(
      '测试员工（TEST-001，钉钉 000123456789012345678）',
    )
    await expect(page.getByRole('dialog')).toContainText('2026-10')
    await expect(page.getByRole('dialog')).not.toContainText('第 1 版')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '取消', exact: true })
      .click()
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(root, 'data', 'payroll.sqlite3'))
    t.after(() => db.close())
    await expect(page.getByRole('button', { name: '复制地址' })).toHaveCount(0)
    const browserReceipt = '/receipt/11111111-1111-4111-8111-111111111111'
    let blockedPush = true
    await page.route('**/api/notices', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      if (blockedPush) {
        blockedPush = false
        return route.fulfill({
          json: {
            status: 'failed',
            message:
              '今天已向该员工发送过相同内容，请查看原工作通知。（143106）',
          },
        })
      }
      db.prepare(
        "INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId,receiptUrl) VALUES('2026-10',1,'TEST-001','000123456789012345678','accepted',?,?)",
      ).run(browserReceipt.split('/').pop(), url + browserReceipt)
      await route.fulfill({
        json: { status: 'accepted', message: '工作通知已送达。' },
      })
    })
    await page.getByRole('button', { name: '钉钉推送' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '确认推送' })
      .click()
    await expect(
      page.locator('.lobe-toast[data-position="top"][data-type="error"]'),
    ).toContainText('143106')
    await page.getByRole('button', { name: '钉钉推送' }).click()
    await page
      .getByRole('dialog', { name: '钉钉推送' })
      .getByRole('button', { name: '确认推送' })
      .click()
    await expect(
      page.getByText('工作通知已送达。', { exact: true }).first(),
    ).toBeVisible()
    const slipRows = page.locator('#payslip-results')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    const copyAddress = slipRows.getByRole('button', { name: '复制地址' })
    await copyAddress.click()
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(url + browserReceipt)
    await expect(
      page.getByText('工资条地址已复制。', { exact: true }).first(),
    ).toBeVisible()
    await page.evaluate(() => navigator.clipboard.writeText('before-fallback'))
    await page.evaluate(() => {
      window.originalClipboard = navigator.clipboard
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      })
    })
    await copyAddress.click()
    await expect
      .poll(() => page.evaluate(() => window.originalClipboard.readText()))
      .toBe(url + browserReceipt)
    await page.evaluate(() => {
      window.originalExecCommand = document.execCommand
      document.execCommand = () => false
    })
    await copyAddress.click()
    await expect(
      page
        .getByText('复制失败，请检查浏览器剪贴板权限后重试。', { exact: true })
        .first(),
    ).toBeVisible()
    await page.evaluate(() => {
      delete navigator.clipboard
      document.execCommand = window.originalExecCommand
    })
    const todoPublication = db
      .prepare('SELECT payslip_id FROM ding_notice WHERE receiptId=?')
      .get(browserReceipt.split('/').pop())
    db.prepare(
      'INSERT INTO ding_todo(payslip_id,creator_user_id,error) VALUES(?,?,?)',
    ).run(todoPublication.payslip_id, 'synthetic-creator', '模拟待办权限不足')
    await page.reload()
    await expect(
      slipRows.getByText('待办同步失败', { exact: true }),
    ).toBeVisible()
    await slipRows.getByText('待办同步失败', { exact: true }).hover()
    await expect(
      page.getByText('模拟待办权限不足', { exact: true }),
    ).toBeVisible()
    const todoNotice = (
      await (await page.request.get(url + '/api/notices?month=2026-10')).json()
    ).find((item) => item.employeeId === 'TEST-001')
    assert.equal(todoNotice.todoState, 'pending')
    assert.equal(todoNotice.todoError, '模拟待办权限不足')
    assert.equal(todoNotice.creator_user_id, undefined)
    db.prepare('DELETE FROM ding_todo WHERE payslip_id=?').run(
      todoPublication.payslip_id,
    )
    await page.reload()
    await expect(
      slipRows.getByText('待办同步失败', { exact: true }),
    ).toHaveCount(0)
    await expect(
      slipRows.getByRole('columnheader', { name: '确认时间' }),
    ).toHaveCount(0)
    await expect(slipRows.getByText('待确认', { exact: true })).toBeVisible()
    await expect(page.locator('.page-head')).toContainText('待确认 1 人')
    await expect(slipRows.getByText('链接预览', { exact: true })).toHaveCount(0)
    const filterStatus = page.getByRole('combobox', { name: '确认状态' })
    await filterStatus.click()
    await page.getByRole('option', { name: '待确认', exact: true }).click()
    db.prepare(
      "UPDATE ding_notice SET signature=?,confirmedAt=? WHERE employeeId='TEST-001'",
    ).run(
      JSON.stringify({
        image:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      }),
      new Date().toISOString(),
    )
    await expect(page.locator('.page-head')).toContainText('已确认 1 人', {
      timeout: 12000,
    })
    await expect(slipRows).toContainText('没有符合条件的工资条')
    await filterStatus.click()
    await page.getByRole('option', { name: '已确认', exact: true }).click()
    await expect(slipRows.getByText('已确认', { exact: true })).toBeVisible()
    await expect(
      slipRows.getByRole('button', { name: '钉钉推送' }),
    ).toBeDisabled()
    await slipRows
      .getByRole('button', { name: '钉钉推送' })
      .locator('..')
      .hover()
    await expect(page.getByText('员工已确认', { exact: true })).toBeVisible()
    await slipRows.getByRole('button', { name: '详情' }).click()
    await expect(
      page.getByRole('dialog').getByRole('img', { name: '手写签名' }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await page.unroute('**/api/notices')
    await page
      .getByRole('navigation')
      .getByRole('link', { name: '薪酬分析' })
      .click()
    await expect(page).toHaveURL(url + '/analysis')
    await page.goBack()
    await expect(page).toHaveURL(url + '/delivery')
    await expect(page.locator('h1')).toHaveText('工资条')
    await page.goForward()
    await page.reload()
    await expect(page).toHaveURL(url + '/analysis')
    await expect(page.locator('h1')).toHaveText('薪酬分析')
    const nav = (title) =>
      page.getByRole('navigation').getByRole('link', { name: title }).click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const dialog = page.locator('[role=dialog]:not(.lobe-toast)')
    const close = () =>
      dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('combobox', { name: '分析周期' }).click()
    await page.getByRole('option', { name: '年度', exact: true }).click()
    await page.getByRole('combobox', { name: '分析周期' }).click()
    await page.getByRole('option', { name: '自选区间' }).click()
    await expect(page.getByLabel('起始月份')).toHaveValue('2026-01')
    await expect(page.getByLabel('结束月份')).toHaveValue('2026-12')
    await expect(page.locator('#app')).toContainText('有记录 1 / 12 个月')
    const firstDownload = page.waitForEvent('download')
    await button('导出分析').click()
    assert.match(
      (await firstDownload).suggestedFilename(),
      /2026-01至2026-12.xlsx/,
    )
    await nav('员工薪资档案')
    await button('新增员工').click()
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog.getByLabel('工号')).toHaveAccessibleDescription(
      '请输入工号。',
    )
    for (const [label, val] of [
      ['工号', 'T2'],
      ['姓名', '新员工'],
      ['部门', '新部门'],
    ])
      await dialog.getByLabel(label, { exact: true }).fill(val)
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).toBeHidden()
    await page.getByPlaceholder('输入工号').fill('T2')
    await expect(
      page.locator('#employee-results nav').getByRole('status'),
    ).toContainText('找到 1 位员工')
    await button('薪资记录').click()
    await button('新增薪资记录').click()
    await dialog.getByLabel('生效日期').click()
    await dialog.getByLabel('生效日期').fill('2026-10-01')
    await dialog.getByLabel('生效日期').press('Enter')
    await dialog.getByLabel('月薪（元）').fill('4300.015')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog.getByLabel('月薪（元）')).toHaveAccessibleDescription(
      /最多两位小数/,
    )
    await dialog.getByLabel('月薪（元）').fill('4300.01')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).toContainText('4,300.01')
    await close()
    await expect(page.getByPlaceholder('输入工号')).toHaveValue('T2')
    await button('清空').click()
    await page.getByPlaceholder('输入工号').fill('TEST-001')
    await button('编辑').click()
    await expect(dialog.getByLabel('工号')).not.toBeEditable()
    await dialog.getByLabel('部门', { exact: true }).fill('新档案部门')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(
      page.getByRole('cell', { name: '新档案部门', exact: true }),
    ).toBeVisible()
    await button('薪资汇总').click()
    await expect(dialog).toHaveAccessibleName('薪资汇总')
    await expect(dialog.getByText('测试员工', { exact: true })).toBeVisible()
    await expect(dialog).toContainText('有记录 1 个月，缺记录 11 个月')
    const missingMonth = dialog
      .getByRole('row')
      .filter({ hasText: '2026 年 9 月' })
    await missingMonth.getByRole('button', { name: /补录/ }).click()
    await missingMonth.getByRole('button', { name: '取消' }).click()
    await expect(missingMonth).toContainText('无记录')
    await missingMonth.getByRole('button', { name: /补录/ }).click()
    const grossInput = missingMonth.getByLabel('应发（元）', { exact: true })
    await expect(grossInput).toBeFocused()
    await grossInput.fill('3200.125')
    await missingMonth.getByRole('button', { name: '保存' }).click()
    await expect(missingMonth.getByRole('alert')).toContainText('最多两位小数')
    await grossInput.fill('3200.25')
    await missingMonth
      .getByLabel('应发后扣款（元）', { exact: true })
      .fill('200')
    await missingMonth.getByRole('button', { name: '保存' }).click()
    await expect(missingMonth).toContainText('3,000.25')
    await expect(missingMonth).toContainText('第 1 版')
    await expect(dialog).toContainText('有记录 2 个月，缺记录 10 个月')
    await dialog
      .locator('[data-edit-month="2026-10"][data-edit-field=gross]')
      .click()
    await dialog.getByLabel('应发（元）', { exact: true }).fill('1300')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toContainText('第 2 版')
    const rangeExport = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '导出 Excel' }).click()
    assert.match(
      (await rangeExport).suggestedFilename(),
      /TEST-001.*2026-10.xlsx/,
    )
    await close()
    await nav('薪资台账')
    await expect(
      page
        .locator('#ledger-results')
        .getByRole('cell', { name: '测试部门', exact: true }),
    ).toBeVisible()
    await expect(
      page
        .locator('#ledger-results')
        .getByRole('button', { name: /部门.*点击编辑/ }),
    ).toHaveCount(0)
    await expect(button('查看历史版本')).toHaveCount(0)
    const ledgerActions = page
      .getByRole('row')
      .filter({ hasText: 'TEST-001' })
      .getByRole('button')
    await expect(ledgerActions).toHaveText(['详情', '编辑', '历史版本'])
    await ledgerActions.last().click()
    await expect(dialog).toHaveAccessibleName(/薪资台账历史版本.*TEST-001/)
    await dialog
      .getByRole('row')
      .filter({ hasText: '第 1 版' })
      .getByRole('button', { name: '查看详情' })
      .click()
    await expect(dialog).toHaveAccessibleName('工资明细')
    await expect(dialog).toContainText('历史版本')
    await expect(dialog).toContainText('1,234.56')
    await close()
    await button('新增薪资记录').click()
    await expect(dialog).toHaveAccessibleName('新增薪资记录 · 2026-10')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await button('新增薪资记录').click()
    await dialog.getByRole('combobox', { name: '员工' }).click()
    await expect(
      page.getByRole('option', { name: /TEST-001（本月已有记录）/ }),
    ).toBeDisabled()
    const employeeSearch = page.getByPlaceholder('搜索姓名或工号')
    await employeeSearch.fill('入职')
    await expect(page.getByRole('option')).toHaveCount(1)
    await expect(page.getByRole('option')).toContainText('0002')
    await employeeSearch.fill('t2')
    await expect(page.getByRole('option')).toHaveCount(1)
    await expect(page.getByRole('option')).toContainText('新员工')
    await employeeSearch.fill('0002')
    await page.getByRole('option', { name: /新入职员工/ }).click()
    await expect(dialog.getByLabel('本月部门')).toHaveCount(0)
    await dialog.getByLabel('应发（元）').fill('2300.15')
    await dialog.getByLabel('应发后扣款（元）').fill('200.10')
    await dialog.getByRole('button', { name: '添加明细项' }).click()
    await dialog.getByRole('combobox', { name: '项目名称' }).click()
    await page.getByRole('textbox', { name: '搜索或选择项目' }).fill('基本')
    await page.getByRole('option', { name: '基本工资', exact: true }).click()
    await dialog.getByLabel('数值或说明').fill('2000.15')
    await dialog.getByRole('button', { name: '添加明细项' }).click()
    await dialog.getByRole('combobox', { name: '项目名称' }).last().click()
    await page
      .getByRole('textbox', { name: '搜索或选择项目' })
      .fill('自定义项目')
    await page.getByRole('option', { name: '自定义项目', exact: true }).click()
    await dialog
      .getByRole('textbox', { name: '自定义项目名称' })
      .fill('补发说明')
    await dialog.getByLabel('数值或说明').last().fill('当月补发')
    await expect(dialog.locator('output')).toHaveText('¥2,100.05')
    await button('保存').click()
    const manualRow = page
      .locator('#ledger-results')
      .getByRole('row')
      .filter({ hasText: '新入职员工' })
    await expect(manualRow).toContainText('2,100.05')
    await manualRow.getByRole('button', { name: '编辑', exact: true }).click()
    await expect(dialog.getByLabel('项目名称').first()).toContainText(
      '基本工资',
    )
    await expect(dialog.getByLabel('项目名称').last()).toContainText('补发说明')
    await expect(dialog.getByLabel('数值或说明').last()).toHaveValue('当月补发')
    await dialog.getByRole('button', { name: '移除第2项明细' }).click()
    await dialog.getByLabel('数值或说明').fill('2100')
    await expect(dialog.getByLabel('本月部门')).toHaveCount(0)
    await expect(dialog.getByLabel('应发（元）')).toHaveValue('2300.15')
    await dialog.getByLabel('应发后扣款（元）').fill('100.001')
    await button('保存').click()
    await expect(dialog).toContainText('最多两位小数')
    await dialog.getByLabel('应发后扣款（元）').fill('100')
    await button('保存').click()
    await expect(manualRow).toContainText('2,200.15')
    await manualRow.getByRole('button', { name: '详情', exact: true }).click()
    await expect(dialog.getByText('基本工资').locator('+ dd')).toHaveText(
      '¥2,100.00',
    )
    await expect(dialog).not.toContainText('当月补发')
    await close()
    await button('导入工资表').click()
    await dialog.getByLabel('工资表文件').setInputFiles({
      name: '无效.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('a,b,c\n1,2,3'),
    })
    await expect(dialog).toContainText('找不到表头')
    const sample = page.waitForEvent('download')
    await button('下载虚拟样表').click()
    const file = join(root, '2026年11月样表.xlsx')
    await (await sample).saveAs(file)
    await dialog.getByLabel('工资表文件').setInputFiles(file)
    await expect(dialog).toContainText('待新建档案 2 人')
    await button('保存至月度台账').click()
    await expect(page.locator('#month')).toHaveValue('2026-11')
    await expect(page.locator('#app')).toContainText('DEMO-001')
    await button('导入工资表').click()
    await dialog.getByLabel('工资表文件').setInputFiles(file)
    await expect(dialog).toContainText('新增或变更 0 人，明细相同 2 人')
    await expect(button('保存至月度台账')).toBeDisabled()
    await dialog.getByLabel('工资表文件').setInputFiles({
      name: '2026年11月更正.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        '\uFEFF姓名,工号,应发合计,合计,实发合计,基本工资\n许景川,DEMO-002,15000,800,14200,15000',
      ),
    })
    await expect(dialog).toContainText('新增或变更 1 人')
    await button('保存至月度台账').click()
    await expect(
      page.getByRole('row').filter({ hasText: 'DEMO-002' }),
    ).toContainText('14,200.00')
    await expect(
      page.getByRole('row').filter({ hasText: 'DEMO-001' }),
    ).toContainText('10,560.00')
    await nav('工资条')
    await expect(
      page.getByRole('row').filter({ hasText: 'DEMO-002' }),
    ).toContainText('14,200.00')
    await expect(button('查看历史版本')).toHaveCount(0)
    await expect(
      page
        .getByRole('row')
        .filter({ hasText: 'DEMO-001' })
        .getByRole('button', { name: '历史版本' }),
    ).toHaveCount(0)
    const revisedActions = page
      .getByRole('row')
      .filter({ hasText: 'DEMO-002' })
      .getByRole('button')
    await expect(revisedActions).toHaveText(['详情', '钉钉推送', '历史版本'])
    await revisedActions.last().click()
    await expect(dialog).toHaveAccessibleName(/工资条历史版本.*DEMO-002/)
    await expect(dialog.getByRole('button', { name: '查看详情' })).toHaveCount(
      2,
    )
    await expect(
      dialog.getByRole('row').filter({ hasText: '第 2 版' }),
    ).toContainText('14,200.00')
    await dialog
      .getByRole('row')
      .filter({ hasText: '第 1 版' })
      .getByRole('button', { name: '查看详情' })
      .click()
    await expect(dialog).toContainText('历史版本')
    await expect(dialog).toContainText('许景川')
    await close()
    const statusFilter = page.getByRole('combobox', { name: '确认状态' })
    await expect(statusFilter).toContainText('请选择状态')
    await statusFilter.click()
    await expect(page.getByRole('option', { name: '全部状态' })).toHaveCount(0)
    await expect(page.getByRole('option', { name: '历史导入' })).toHaveCount(0)
    await page.getByRole('option', { name: '已确认', exact: true }).click()
    await expect(page.locator('#app')).toContainText('没有符合条件的工资条')
    await button('清空').click()
    await expect(statusFilter).toContainText('请选择状态')
    await expect(
      page.getByRole('button', { name: '详情', exact: true }),
    ).toHaveCount(2)
    await statusFilter.click()
    await page.getByRole('option', { name: '待发放' }).click()
    await page
      .getByRole('button', { name: '详情', exact: true })
      .first()
      .click()
    await expect(dialog).toHaveAccessibleName('工资明细')
    const performance = dialog.locator('section').filter({
      has: page.getByRole('heading', { name: '工资与绩效', exact: true }),
    })
    const score = performance.getByText('绩效分数', { exact: true })
    await expect(score.locator('+ dd')).toHaveText('95')
    await expect(score.locator('..').locator('+ div dt')).toHaveText('考勤异常')
    await expect(
      dialog.locator('dt').filter({ hasText: '考勤异常' }),
    ).toHaveCount(1)
    await expect(dialog.locator('canvas')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '预览' })).toHaveCount(0)
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox()
        return Math.round(box.x + box.width)
      })
      .toBe(page.viewportSize().width)
    await page.setViewportSize({ width: 390, height: 820 })
    await expect
      .poll(async () => Math.round((await dialog.boundingBox()).width))
      .toBe(390)
    await close()
    const preview = await browser.newPage({
      storageState: await page.context().storageState(),
    })
    await preview.setViewportSize({ width: 390, height: 820 })
    const previewPage = await preview.goto(
      url + '/receipt-preview?month=2026-11&version=1&employee=DEMO-001',
    )
    assert.ok(
      (await previewPage.text()).includes('<title>2026年11月-工资条</title>'),
    )
    await expect(preview).toHaveTitle('2026年11月-工资条')
    await expect(
      preview.getByRole('heading', {
        name: '2026年11月-工资条',
        exact: true,
      }),
    ).toBeVisible()
    await expect(preview.getByText('绩效分数').locator('+ dd')).toHaveText('95')
    const confirmationRequests = []
    preview.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/receipt/'))
        confirmationRequests.push(req.url())
    })
    await preview.getByRole('button', { name: '确认', exact: true }).click()
    const signaturePad = preview.getByRole('main', { name: '手写签名' })
    const submit = signaturePad.getByRole('button', { name: '提交签名' })
    await expect(submit).toBeDisabled()
    const pad = await signaturePad.getByLabel('手写签名区').boundingBox()
    await preview.mouse.move(pad.x + 20, pad.y + 20)
    await preview.mouse.down()
    await preview.mouse.move(pad.x + 90, pad.y + 50, { steps: 5 })
    await preview.mouse.up()
    await submit.click()
    const done = preview.getByRole('dialog', { name: '签收预览完成' })
    await expect(done).toContainText('本次预览未保存签名')
    await done.getByRole('button', { name: '知道了' }).click()
    await expect(
      preview.getByRole('button', { name: '确认', exact: true }),
    ).toBeEnabled()
    assert.deepEqual(confirmationRequests, [])
    const guest = await browser.newPage()
    await guest.goto(preview.url())
    await expect(guest).toHaveURL(url + '/login')
    await guest.close()
    await preview.close()
    await expect(button('撤回')).toHaveCount(0)
    await button('清空').click()
    db.prepare(
      "INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId) VALUES('2026-11',2,'DEMO-002','test-user','accepted',?)",
    ).run('22222222-2222-4222-8222-222222222222')
    await page.reload()
    await expect(page.locator('.page-head')).toContainText('待确认 1 人')
    await expect(revisedActions).toHaveText([
      '详情',
      '钉钉推送',
      '复制地址',
      '撤回',
      '历史版本',
    ])
    let withdrawals = 0
    page.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        new URL(req.url()).pathname === '/api/slips/withdraw'
      )
        withdrawals++
    })
    await button('撤回').first().click()
    const withdrawal = page.getByRole('dialog', { name: '撤回工资条' })
    await expect(withdrawal).toContainText('2026 年 11 月')
    await withdrawal.getByRole('button', { name: '取消' }).click()
    await expect(withdrawal).toBeHidden()
    assert.equal(withdrawals, 0)
    await button('撤回').first().click()
    await withdrawal.getByRole('button', { name: '确认撤回' }).click()
    await expect(page.locator('.page-head')).toContainText('待发放 2 人')
    assert.equal(withdrawals, 1)
    await expect(button('复制地址')).toHaveCount(0)
    await statusFilter.click()
    await expect(
      page.getByRole('option', { name: '已撤回', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page).toHaveURL(url + '/delivery')
    await expect(page.locator('h1')).toHaveText('工资条')
    await expect(page.locator('#month')).toHaveValue('2026-11')
    await page.setViewportSize({ width: 390, height: 820 })
    await button('人事管理员').click()
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    const logoutDialog = page.getByRole('dialog', {
      name: '退出登录',
      exact: true,
    })
    await expect(
      logoutDialog.getByRole('heading', { name: '退出登录' }),
    ).toBeVisible()
    await expect(logoutDialog.getByText('确定退出登录？')).toBeVisible()
    await logoutDialog.getByRole('button', { name: '取消' }).click()
    await expect(logoutDialog).toBeHidden()
    await expect(page).toHaveURL(url + '/delivery')
    await page.reload()
    await expect(page.locator('h1')).toHaveText('工资条')
    await button('人事管理员').click()
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    await logoutDialog.getByRole('button', { name: '确认退出' }).click()
    await expect(page).toHaveURL(url + '/login')
    await expect(page.getByLabel('账号')).toBeVisible()
    assert.deepEqual(errors, [])
  },
)

test(
  '员工确认页使用 Lobe UI，并处理确认和身份失效',
  { timeout: 30_000 },
  async (t) => {
    const { DatabaseSync } = await import('node:sqlite')
    const { launch, root, password } = await fixture(t)
    const previousKey = process.env.DINGTALK_APP_KEY
    process.env.DINGTALK_APP_KEY = 'test-client'
    t.after(() => {
      if (previousKey === undefined) delete process.env.DINGTALK_APP_KEY
      else process.env.DINGTALK_APP_KEY = previousKey
    })
    const previous = process.env.DINGTALK_CORP_ID
    process.env.DINGTALK_CORP_ID = 'dingtest'
    t.after(() => {
      if (previous === undefined) delete process.env.DINGTALK_CORP_ID
      else process.env.DINGTALK_CORP_ID = previous
    })
    const url = await launch()
    const id = '11111111-1111-4111-8111-111111111111'
    const db = new DatabaseSync(join(root, 'data', 'payroll.sqlite3'))
    db.prepare(
      "INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId) VALUES('2026-10',1,'TEST-001','test-user','accepted',?)",
    ).run(id)
    db.close()
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 390, height: 820 },
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        message.text().includes('Content Security Policy')
      )
        errors.push(message.text())
    })
    await page.route('https://g.alicdn.com/**', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: "window.dd={env:{platform:'android'},ready:fn=>fn(),requestAuthCode:opts=>opts.clientId==='test-client' && opts.corpId==='dingtest' ? opts.success({code:'test-user'}) : opts.fail({})}",
      }),
    )
    let current = true
    let rejected = false
    const actions = []
    await page.route(url + '/receipt/' + id, (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const { action, code, signature } = route.request().postDataJSON()
      if (action === 'confirm')
        assert.ok(signature.some((stroke) => stroke.length > 1))
      assert.equal(code, 'test-user')
      actions.push(action)
      return route.fulfill(
        rejected
          ? { status: 403, contentType: 'text/plain', body: '员工绑定已变更。' }
          : {
              json: {
                month: '2026-10',
                version: 3,
                row: {
                  id: 'TEST-001',
                  name: '测试员工',
                  dept: '测试部门',
                  gross: 120000,
                  withheld: 20000,
                  net: 100000,
                  correction: current
                    ? undefined
                    : {
                        gross: 100000,
                        withheld: 10000,
                        net: 90000,
                        previousVersion: 2,
                        at: '2026-11-01T00:00:00Z',
                        reason: '补发',
                      },
                  details: [
                    ['绩效分数', 95],
                    ['考勤异常', '无'],
                  ],
                },

                current,
                confirmation:
                  action === 'confirm'
                    ? {
                        verified: true,
                        confirmedAt: '2026-11-29T00:00:00Z',
                        signature,
                      }
                    : null,
                signed: action === 'confirm',
                confirmedAt:
                  action === 'confirm' ? '2026-11-29T00:00:00Z' : null,
              },
            },
      )
    })
    // 模拟不识别动态视口单位的移动 WebView，保留同一属性的回退声明。
    await page.route('**/*.css', async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replaceAll(
        /100dv[wh]/g,
        '100unknown',
      )
      await route.fulfill({ response, body })
    })
    const response = await page.goto(url + '/receipt/' + id)
    assert.ok(
      (await response.text()).includes('<title>2026年10月-工资条</title>'),
    )
    await expect(page).toHaveTitle('2026年10月-工资条')
    await expect(
      page.getByRole('heading', {
        name: '2026年10月-工资条',
        exact: true,
      }),
    ).toBeVisible()
    await expect(page.getByText('¥1,000.00')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: '工资与绩效' }),
    ).toBeVisible()
    await expect(page.getByText('绩效分数').locator('+ dd')).toHaveText('95')
    assert.match(
      response.headers()['content-security-policy'],
      /g\.alicdn\.com/,
    )
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 820 })
      await page.mouse.move(width / 2, 400)
      await page.mouse.wheel(0, 300)
      assert.deepEqual(
        await page.evaluate(() => [
          document.documentElement.scrollHeight,
          window.scrollY,
        ]),
        [820, 0],
      )
    }
    await page.setViewportSize({ width: 390, height: 260 })
    await page.mouse.move(180, 150)
    await page.mouse.wheel(0, 500)
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0)
    await page
      .getByRole('button', { name: '确认', exact: true })
      .scrollIntoViewIfNeeded()
    await expect(
      page.getByRole('button', { name: '确认', exact: true }),
    ).toBeInViewport()
    await page.setViewportSize({ width: 390, height: 820 })
    await expect(page.locator('.lobe-button')).toHaveText('确认')
    await page.getByRole('button', { name: '确认', exact: true }).click()
    const signaturePad = page.getByRole('main', { name: '手写签名' })
    const submitSignature = signaturePad.getByRole('button', {
      name: '提交签名',
    })
    await expect(submitSignature).toBeDisabled()
    const placeholder = signaturePad.getByText('请签名确认')
    await expect(placeholder).toBeVisible()
    await page.evaluate(() => {
      delete window.DOMPoint
      delete Array.prototype.at
    })
    const draw = async () => {
      const box = await signaturePad.getByLabel('手写签名区').boundingBox()
      await page.mouse.move(box.x + 20, box.y + 20)
      await page.mouse.down()
      await page.mouse.move(box.x + 65, box.y + 45, { steps: 5 })
      await page.mouse.up()
    }
    await expect(
      signaturePad.getByRole('button', { name: '清空重签' }),
    ).toHaveCount(0)
    await expect
      .poll(async () => {
        const box = await signaturePad.boundingBox()
        return (
          box && Math.round(box.width) === 390 && Math.round(box.height) === 820
        )
      })
      .toBeTruthy()
    const touch = await page.context().newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 120, y: 200 }],
    })
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 180, y: 300 }],
    })
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await touch.detach()
    await expect(placeholder).toBeHidden()
    await expect(submitSignature).toBeEnabled()
    await page.setViewportSize({ width: 820, height: 390 })
    await expect(submitSignature).toBeEnabled()
    const writingArea = await signaturePad
      .getByLabel('手写签名区')
      .boundingBox()
    assert.ok(writingArea.width * writingArea.height > 820 * 390 * 0.9)
    await draw()
    await signaturePad.getByRole('button', { name: '清空重签' }).click()
    await expect(placeholder).toBeVisible()
    await expect(submitSignature).toBeDisabled()
    const cancel = signaturePad.getByRole('button', { name: '取消' })
    const cancelBox = await cancel.boundingBox()
    const submitBox = await submitSignature.boundingBox()
    assert.equal(cancelBox.y, submitBox.y)
    assert.ok(cancelBox.x + cancelBox.width <= submitBox.x)
    assert.ok(cancelBox.y >= writingArea.y + writingArea.height)
    await cancel.click()
    assert.deepEqual(actions, ['view'])
    await page.getByRole('button', { name: '确认', exact: true }).click()
    await draw()
    await submitSignature.click()
    await expect(page.getByRole('status')).toHaveText('已核实并确认')
    await expect(page.getByLabel('签收记录')).not.toContainText(
      /钉钉身份|已核验/,
    )
    await expect(page.locator('.slip-groups ~ [role="status"]')).toBeVisible()
    await expect(
      page.getByRole('button', { name: '确认', exact: true }),
    ).toBeHidden()
    assert.deepEqual(actions, ['view', 'confirm'])
    await page.route('https://g.alicdn.com/**', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `window.dd = {
        env: {platform:'android'}, ready: fn => fn(),
        checkJsApi: async () => ({requestAuthCode:false, 'runtime.permission.requestAuthCode':true}),
        requestAuthCode: () => { throw Error('unsupported') },
        runtime: {permission: {requestAuthCode: opts => opts.corpId === 'dingtest' && opts.onSuccess({code:'test-user'})}}
      }`,
      }),
    )
    await page.reload()
    await expect(page.getByText('¥1,000.00')).toBeVisible()
    await page.route('https://g.alicdn.com/**', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: "window.dd={env:{platform:'android'},ready:fn=>fn(),requestAuthCode:async()=>({code:'test-user'})}",
      }),
    )
    await page.reload()
    await expect(page.getByText('¥1,000.00')).toBeVisible()
    current = false
    await page.reload()
    await expect(page.getByRole('alert')).toHaveText(
      '当前工资条暂不可查看，请联系管理员。',
    )
    await expect(page.getByText('¥1,000.00')).toBeHidden()
    await expect(page.getByRole('main')).not.toContainText(/版本|第\s*\d+\s*版/)
    await expect(
      page.getByRole('button', { name: '确认', exact: true }),
    ).toHaveCount(0)
    rejected = true
    await page.reload()
    await expect(page.getByRole('status')).toHaveText(
      '当前工资条暂不可查看，请联系管理员。',
    )
    await expect(page.getByText('¥1,000.00')).toBeHidden()
    await page.unroute(url + '/receipt/' + id)
    for (const [api, expected] of [
      [
        "requestAuthCode:opts=>opts.fail({errCode:'40001',errMsg:'invalid corpId: dingPrivate token=secret'})",
        {
          jsApi: 'modern',
          failure: 'fail_callback',
          errorCode: '40001',
          errorMessage: 'invalid corpId',
        },
      ],
      [
        "runtime:{permission:{requestAuthCode:opts=>opts.onFail({errorCode:123,errorMessage:'private detail'})}}",
        {
          jsApi: 'legacy',
          failure: 'fail_callback',
          errorCode: 123,
          errorMessage: '[redacted]',
        },
      ],
      [
        "requestAuthCode:opts=>opts.success({code:'  '})",
        { jsApi: 'modern', failure: 'empty_code' },
      ],
      [
        "runtime:{permission:{requestAuthCode:()=>{throw Error('permission denied for private-user')}}}",
        {
          jsApi: 'legacy',
          failure: 'invoke_exception',
          errorMessage: 'permission denied',
        },
      ],
    ]) {
      await page.route('https://g.alicdn.com/**', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `window.dd={env:{platform:'android'},ready:fn=>fn(),${api}}`,
        }),
      )
      const diagnostic = page.waitForResponse(
        (response) =>
          response.url() === url + '/receipt/' + id &&
          response.request().method() === 'POST',
      )
      await page.reload()
      await expect(page.getByRole('status')).toHaveText(
        '当前工资条暂不可查看，请联系管理员。',
      )
      const report = await diagnostic
      assert.deepEqual(report.request().postDataJSON(), {
        action: 'clientError',
        stage: 'AUTH_CODE',
        ...expected,
      })
      assert.equal(report.status(), 204)
    }
    await page.clock.install()
    for (const [api, stage] of [
      ['ready:()=>{}', 'SDK_READY_TIMEOUT'],
      [
        'ready:fn=>fn(),checkJsApi:()=>new Promise(()=>{})',
        'SDK_CHECK_TIMEOUT',
      ],
      ['ready:fn=>fn(),requestAuthCode:()=>{}', 'AUTH_CODE_TIMEOUT'],
    ]) {
      await page.route('https://g.alicdn.com/**', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `window.dd={env:{platform:'android'},${api}};window.sdkLoaded=true`,
        }),
      )
      await page.reload()
      const diagnostic = page.waitForRequest(
        (req) =>
          req.method() === 'POST' && req.url() === url + '/receipt/' + id,
      )
      await page.waitForFunction(() => window.sdkLoaded)
      await page.clock.fastForward(30000)
      await expect(page.getByRole('status')).toHaveText(
        '当前工资条暂不可查看，请联系管理员。',
        {
          timeout: 2000,
        },
      )
      assert.equal((await diagnostic).postDataJSON().stage, stage)
    }
    delete process.env.DINGTALK_CORP_ID
    const withdrawnId = '33333333-3333-4333-8333-333333333333'
    const withdrawnDb = new DatabaseSync(join(root, 'data', 'payroll.sqlite3'))
    withdrawnDb
      .prepare(
        "INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId) VALUES('2026-10',2,'TEST-001','test-user','withdrawn',?)",
      )
      .run(withdrawnId)
    withdrawnDb.close()
    const unavailable = await page.goto(url + '/receipt/' + withdrawnId)
    assert.equal(unavailable.status(), 410)
    await expect(page.locator('.receipt-error').getByRole('alert')).toHaveText(
      '当前工资条暂不可查看，请联系管理员。',
    )
    await expect(page.locator('body')).not.toContainText('撤回')
    const unconfigured = await launch()
    const errorPage = await page.goto(unconfigured + '/receipt/' + id)
    assert.equal(errorPage.status(), 503)
    await expect(page.getByRole('alert')).toHaveText(
      '当前工资条暂不可查看，请联系管理员。',
    )
    await expect(
      page.getByRole('button', { name: '确认', exact: true }),
    ).toHaveCount(0)
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(viewport)
      assert.deepEqual(await page.getByRole('main').boundingBox(), {
        x: 0,
        y: 0,
        ...viewport,
      })
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth === innerWidth &&
            document.documentElement.scrollHeight === innerHeight,
        ),
      )
    }
    for (const [path, status, message] of [
      ['/receipt', 400, '工资条链接无效，请联系管理员。'],
      ['/receipt/invalid', 400, '工资条链接无效，请联系管理员。'],
      ['/receipt/invalid/path', 400, '工资条链接无效，请联系管理员。'],
      [
        '/receipt/22222222-2222-4222-8222-222222222222',
        404,
        '通知不存在，请联系管理员。',
      ],
    ]) {
      const response = await page.goto(unconfigured + path)
      assert.equal(response.status(), status)
      await expect(
        page.locator('.receipt-error').getByRole('alert'),
      ).toHaveText(message)
    }
    const admin = await browser.newContext()
    const endpoint = unconfigured + '/api/settings'
    const headers = { Origin: unconfigured }
    const toggle = (verifyReceiptUser) =>
      admin.request.post(endpoint, { headers, data: { verifyReceiptUser } })
    assert.equal((await toggle(false)).status(), 401)
    await admin.request.post(unconfigured + '/login', {
      headers,
      form: { username: 'admin', password },
    })
    const protectedHtml = await (
      await page.request.get(unconfigured + '/receipt/' + id)
    ).text()
    assert.ok(!protectedHtml.includes('测试员工'))
    assert.equal((await toggle(false)).status(), 200)
    const noJs = await browser.newContext({ javaScriptEnabled: false })
    const staticPage = await noJs.newPage()
    const receiptUrl = unconfigured + '/receipt/' + id
    const initialPage = await staticPage.goto(receiptUrl)
    assert.equal(initialPage.status(), 200)
    assert.equal(initialPage.headers()['cache-control'], 'no-store')
    await expect(staticPage.getByText('¥1,000.00')).toBeVisible()
    await expect(
      staticPage.getByText('基本工资', { exact: true }),
    ).toBeVisible()
    await expect(staticPage.getByText('正在读取工资条…')).toHaveCount(0)
    const receiptActions = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === receiptUrl)
        receiptActions.push(request.postDataJSON().action)
    })
    const sdkRequests = []
    page.on('request', (request) => {
      if (request.url().startsWith('https://g.alicdn.com/'))
        sdkRequests.push(request.url())
    })
    await page.goto(unconfigured + '/receipt/' + id)
    await expect(page.getByText('¥1,000.00')).toBeVisible()
    assert.deepEqual(sdkRequests, [])
    assert.deepEqual(receiptActions, [])
    const confirm = (target) =>
      page.request.post(unconfigured + '/receipt/' + target, {
        headers,
        data: {
          action: 'confirm',
          signature: [
            [
              [1, 1],
              [10, 20],
            ],
          ],
        },
      })
    assert.equal((await confirm(withdrawnId)).status(), 410)
    assert.equal((await confirm(id)).status(), 200)
    await staticPage.reload()
    await expect(
      staticPage.getByRole('img', { name: '手写签名' }),
    ).toBeVisible()
    await expect(staticPage.getByLabel('签收记录')).toContainText('确认时间')
    const withdrawnPage = await staticPage.goto(
      unconfigured + '/receipt/' + withdrawnId,
    )
    assert.equal(withdrawnPage.status(), 410)
    await expect(staticPage.getByText('¥1,000.00')).toHaveCount(0)
    await noJs.close()
    await page.reload()
    await expect(page.getByRole('img', { name: '手写签名' })).toBeVisible()
    await expect(
      page.locator('.slip-groups ~ section[aria-label="签收记录"]:last-child'),
    ).toContainText('确认时间')
    await expect(page.getByLabel('签收记录')).not.toContainText('钉钉身份')
    const adminRecord = await admin.request.get(
      unconfigured + '/api/slips/confirmation',
      { params: { month: '2026-10', version: 1, employeeId: 'TEST-001' } },
    )
    assert.equal(adminRecord.status(), 200)
    assert.deepEqual((await adminRecord.json()).signature, [
      [
        [1, 1],
        [10, 20],
      ],
    ])
    const audit = new DatabaseSync(join(root, 'data', 'payroll.sqlite3'))
    assert.equal(
      audit
        .prepare(
          'SELECT c.recipient FROM payslip_receipt c JOIN payslip p USING(payslip_id) WHERE p.receiptId=?',
        )
        .get(id).recipient,
      null,
    )
    audit.close()
    assert.equal((await toggle(true)).status(), 200)
    assert.equal((await confirm(id)).status(), 400)
    await admin.close()
    assert.deepEqual(errors, [])
  },
)
