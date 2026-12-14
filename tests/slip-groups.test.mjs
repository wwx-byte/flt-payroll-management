import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { groupDetails } from '../src/api/slip-groups.ts'

test('服务端明细分组保持历史导入器的分组、单位和小计顺序', () => {
  const legacy = runInNewContext(
    readFileSync(new URL('../dist/import.js', import.meta.url), 'utf8') +
      '\nPayrollImport',
  )
  for (const details of [
    [],
    legacy.detailLabels.map((label, i) => [label, i ? 123.45 : null]),
    [
      [' 应出勤(H) ', 168],
      ['考勤异常', '缺卡'],
      ['绩效分数', 95],
      ['绩效工资', 100],
      ['小计（绩效工资所在组）', 200],
      ['未知分项', '保留'],
    ],
    [['考勤异常', '迟到']],
  ]) {
    assert.deepEqual(
      groupDetails(details),
      JSON.parse(JSON.stringify(legacy.groupDetails(details))),
    )
  }
})
