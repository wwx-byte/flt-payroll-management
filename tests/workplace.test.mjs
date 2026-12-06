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
        .getByRole('link', { name: '月度薪资台账' })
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
      ['月度薪资台账', '#ledger-results'],
      ['工资条', '#payslip-results'],
    ]) {
      await page.getByRole('link', { name: title }).click()
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 700 })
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
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('link', { name: '员工薪资档案' }).click()
    await page.getByRole('link', { name: '工资条' }).click()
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
    await page.getByRole('button', { name: '设置' }).click()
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
    await expect(
      page.getByRole('button', { name: 'sample-user' }),
    ).toBeVisible()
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
      page.getByRole('button', { name: '000123456789012345678' }),
    ).toBeVisible()
    await page.reload()
    await expect(
      page.getByRole('button', { name: '000123456789012345678' }),
    ).toBeVisible()
    const newHire = page.getByRole('row').filter({ hasText: 'new-hire-user' })
    await expect(newHire).toContainText('新入职员工')
    await expect(newHire).toContainText('0002')
    await expect(newHire).toContainText('待补充')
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
        "INSERT INTO ding_notice(month,version,employeeId,recipient,status) VALUES('2026-10',1,'TEST-001','000123456789012345678','accepted')",
      ).run()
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
    await expect(slipRows.getByText('待确认', { exact: true })).toBeVisible()
    await expect(page.locator('.page-head')).toContainText('待确认 1 人')
    const filterStatus = page.getByRole('combobox', { name: '确认状态' })
    await filterStatus.click()
    await page.getByRole('option', { name: '待确认', exact: true }).click()
    db.prepare(
      "UPDATE ding_notice SET confirmedAt=? WHERE employeeId='TEST-001'",
    ).run(new Date().toISOString())
    await expect(page.locator('.page-head')).toContainText('已确认 1 人', {
      timeout: 12000,
    })
    await expect(slipRows).toContainText('没有符合条件的工资条')
    await filterStatus.click()
    await page.getByRole('option', { name: '已确认', exact: true }).click()
    await expect(slipRows.getByText('已确认', { exact: true })).toBeVisible()
    await expect(
      slipRows.getByRole('button', { name: '员工已确认' }),
    ).toBeDisabled()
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
    await page
      .getByRole('button', { name: '测试员工的部门：测试部门，点击编辑' })
      .click()
    await page.locator('.inline-dept-form input').fill('新档案部门')
    await page
      .locator('.inline-dept-form')
      .getByRole('button', { name: '保存' })
      .click()
    await expect(
      page.getByRole('button', {
        name: '测试员工的部门：新档案部门，点击编辑',
      }),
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
    await expect(missingMonth).toContainText('待发放')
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
    await nav('月度薪资台账')
    await page
      .getByRole('button', { name: '测试员工的部门：测试部门，点击编辑' })
      .click()
    await page.locator('.inline-dept-form input').fill('工资表部门')
    await page
      .locator('.inline-dept-form')
      .getByRole('button', { name: '保存' })
      .click()
    await expect(
      page.getByRole('button', {
        name: '测试员工的部门：工资表部门，点击编辑',
      }),
    ).toBeVisible()
    await button('查看历史版本').click()
    await dialog.getByRole('button', { name: '查看员工工资条' }).first().click()
    await dialog.getByRole('button', { name: '查看详情' }).click()
    await expect(dialog).toHaveAccessibleName('工资明细')
    await expect(dialog).toContainText('历史版本')
    await expect(dialog).toContainText('1,234.56')
    await close()
    await button('新增工资条').click()
    await expect(dialog).toHaveAccessibleName('新增工资条 · 2026-10')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await button('新增工资条').click()
    await dialog.getByRole('combobox', { name: '员工' }).click()
    await expect(page.getByRole('option', { name: /TEST-001/ })).toHaveCount(0)
    const employeeSearch = page.getByPlaceholder('搜索姓名或工号')
    await employeeSearch.fill('入职')
    await expect(page.getByRole('option')).toHaveCount(1)
    await expect(page.getByRole('option')).toContainText('0002')
    await employeeSearch.fill('t2')
    await expect(page.getByRole('option')).toHaveCount(1)
    await expect(page.getByRole('option')).toContainText('新员工')
    await employeeSearch.fill('0002')
    await page.getByRole('option', { name: /新入职员工/ }).click()
    await dialog.getByLabel('本月部门').fill('生产部')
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
    await expect(dialog.getByLabel('数值或说明').last()).toHaveValue('当月补发')
    await dialog.getByRole('button', { name: '移除第2项明细' }).click()
    await dialog.getByLabel('数值或说明').fill('2100')
    await expect(dialog.getByLabel('本月部门')).toHaveValue('生产部')
    await expect(dialog.getByLabel('应发（元）')).toHaveValue('2300.15')
    await dialog.getByLabel('应发后扣款（元）').fill('100.001')
    await button('保存').click()
    await expect(dialog).toContainText('最多两位小数')
    await dialog.getByLabel('应发后扣款（元）').fill('100')
    await button('保存').click()
    await expect(manualRow).toContainText('2,200.15')
    await manualRow.getByRole('button', { name: '工资明细' }).click()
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
        '\uFEFF部门,姓名,工号,应发合计,合计,实发合计,基本工资\n产品设计部,许景川,DEMO-002,15000,800,14200,15000',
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
      page.getByRole('button', { name: '工资明细', exact: true }),
    ).toHaveCount(2)
    await statusFilter.click()
    await page.getByRole('option', { name: '待发放' }).click()
    await page
      .getByRole('button', { name: '工资明细', exact: true })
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
    await dialog.getByRole('button', { name: '预览' }).click()
    const previewDialog = page.getByRole('dialog', { name: '员工确认页预览' })
    const frame = previewDialog.locator('iframe')
    const preview = frame.contentFrame()
    await expect(
      preview.getByRole('heading', { name: '2026年11月工资条', exact: true }),
    ).toBeVisible()
    await expect(preview.getByText('绩效分数').locator('+ dd')).toHaveText('95')
    const confirmationRequests = []
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/receipt/'))
        confirmationRequests.push(req.url())
    })
    await preview.getByRole('button', { name: '确认', exact: true }).click()
    const signaturePad = preview.getByRole('main', { name: '手写签名' })
    const submit = signaturePad.getByRole('button', { name: '提交签名' })
    await expect(submit).toBeDisabled()
    const pad = await signaturePad.getByLabel('手写签名区').boundingBox()
    await page.mouse.move(pad.x + 20, pad.y + 20)
    await page.mouse.down()
    await page.mouse.move(pad.x + 90, pad.y + 50, { steps: 5 })
    await page.mouse.up()
    await submit.click()
    const done = preview.getByRole('dialog', { name: '签收预览完成' })
    await expect(done).toContainText('本次预览未保存签名')
    await done.getByRole('button', { name: '知道了' }).click()
    await expect(
      preview.getByRole('button', { name: '确认', exact: true }),
    ).toBeEnabled()
    assert.deepEqual(confirmationRequests, [])
    const guest = await browser.newPage()
    await guest.goto(new URL(await frame.getAttribute('src'), url).href)
    await expect(guest).toHaveURL(url + '/login')
    await guest.close()
    assert.equal(page.context().pages().length, 1)
    assert.ok((await frame.boundingBox()).width <= 390)
    await page.setViewportSize({ width: 390, height: 820 })
    await page.mouse.click(12, 200)
    await expect(previewDialog).toBeHidden()
    await expect(dialog).toHaveAccessibleName('工资明细')
    await close()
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
    const { launch, root } = await fixture(t)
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
                version: 1,
                row: {
                  id: 'TEST-001',
                  name: '测试员工',
                  dept: '测试部门',
                  gross: 120000,
                  withheld: 20000,
                  net: 100000,
                  details: [
                    ['绩效分数', 95],
                    ['考勤异常', '无'],
                  ],
                },

                current: true,
                signed: action === 'confirm',
                confirmedAt:
                  action === 'confirm' ? '2026-11-29T00:00:00Z' : null,
              },
            },
      )
    })
    const response = await page.goto(url + '/receipt/' + id)
    await expect(
      page.getByRole('heading', { name: '2026年10月工资条', exact: true }),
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
    await expect(page.locator('.lobe-button')).toHaveText('确认')
    await page.getByRole('button', { name: '确认', exact: true }).click()
    const signaturePad = page.getByRole('main', { name: '手写签名' })
    const submitSignature = signaturePad.getByRole('button', {
      name: '提交签名',
    })
    await expect(submitSignature).toBeDisabled()
    const placeholder = signaturePad.getByText('请签名确认')
    await expect(placeholder).toBeVisible()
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
    await draw()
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
    await expect(
      page
        .getByText('测试员工 / TEST-001 · 测试部门')
        .locator('+ [role="status"]'),
    ).toBeVisible()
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
    rejected = true
    await page.reload()
    await expect(page.getByRole('status')).toHaveText('员工绑定已变更。')
    await expect(page.getByText('¥1,000.00')).toBeHidden()
    await page.unroute(url + '/receipt/' + id)
    await page.route('https://g.alicdn.com/**', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: "window.dd={env:{platform:'android'},ready:fn=>fn(),requestAuthCode:opts=>opts.fail({errorCode:123, errorMessage:'private detail'})}",
      }),
    )
    const diagnostic = page.waitForResponse(
      (response) =>
        response.url() === url + '/receipt/' + id &&
        response.request().method() === 'POST',
    )
    await page.reload()
    await expect(page.getByRole('status')).toContainText('AUTH_CODE')
    const report = await diagnostic
    assert.deepEqual(report.request().postDataJSON(), {
      action: 'clientError',
      stage: 'AUTH_CODE',
      errorCode: 123,
    })
    assert.equal(report.status(), 204)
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
      '当前缺少 DINGTALK_CORP_ID 配置，请联系管理员。',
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
    assert.deepEqual(errors, [])
  },
)
