import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  receiptAddress,
  publicReceiptOrigin,
} from '../src/server/receipt-url.ts'

test('工资条地址随公网配置迁移，保留确认编号并拒绝无效源', (t) => {
  const previous = process.env.PAYROLL_PUBLIC_ORIGIN
  t.after(() => {
    if (previous === undefined) delete process.env.PAYROLL_PUBLIC_ORIGIN
    else process.env.PAYROLL_PUBLIC_ORIGIN = previous
  })
  process.env.PAYROLL_PUBLIC_ORIGIN = 'https://public.example.test'
  assert.equal(
    receiptAddress(
      'synthetic-id',
      'http://192.168.1.2:8766/receipt/synthetic-id',
    ),
    'https://public.example.test/receipt/synthetic-id',
  )
  for (const invalid of [
    '',
    'bad',
    'ftp://example.test',
    'https://example.test/path',
    'https://user:pass@example.test',
  ]) {
    process.env.PAYROLL_PUBLIC_ORIGIN = invalid
    assert.equal(publicReceiptOrigin(), undefined)
  }
  assert.equal(
    receiptAddress('id', 'https://old.example.test/receipt/id'),
    'https://old.example.test/receipt/id',
  )
  assert.equal(receiptAddress('id', 'javascript:alert(1)'), '/receipt/id')
  assert.equal(
    receiptAddress('id', 'https://user:pass@example.test/receipt/id'),
    '/receipt/id',
  )
})
