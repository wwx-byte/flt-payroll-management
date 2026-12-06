import { currentSlips } from '../api/slip-versions.ts'
import {
  LayoutDashboard,
  Users,
  BookOpen,
  FileCheck,
  ChartColumn,
} from 'lucide-react'
import type { PayrollState, Slip, Employee, Standard } from '../api/contract'
export const pages = {
  home: ['薪酬总览', LayoutDashboard],
  employees: ['员工薪资档案', Users],
  ledger: ['月度薪资台账', BookOpen],
  delivery: ['工资条', FileCheck],
  analysis: ['薪酬分析', ChartColumn],
} as const
export type Page = keyof typeof pages
export const statuses = {
  draft: '待发放',
  sent: '待确认',
  signed: '已确认',
}
export const money = (value: number) =>
  '¥' +
  (value / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
export const period = (value: string) =>
  value.slice(0, 4) + ' 年 ' + Number(value.slice(5)) + ' 月'
export const slipTitle = (month: string) =>
  `${month.slice(0, 4)}年${Number(month.slice(5))}月工资条`
export const dateTime = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    hour12: false,
    timeZone: 'Asia/Shanghai',
  })
export const standardAmount = (record: Standard) =>
  record.amount == null ? '待确认' : money(record.amount)
export function recentStandard(employee: Employee) {
  const recent = employee.history.reduce<Standard | undefined>(
    (best, r) => (r.date && (!best?.date || r.date >= best.date) ? r : best),
    undefined,
  )
  return recent
    ? standardAmount(recent)
    : employee.history.length
      ? '待确认'
      : '—'
}
export function shift(month: string, offset: number) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7)
}
export function latest(state: PayrollState, month: string) {
  const batch = state.batches.find((b) => b.month === month)
  const last = batch?.versions.at(-1)
  if (!last) return undefined
  const entries = currentSlips(batch)
  return {
    ...last,
    entries,
    slips: Array.from(entries.values(), (entry) => entry.row),
  }
}
export function periods(state: PayrollState, start: string, end: string) {
  const result: { month: string; version?: ReturnType<typeof latest> }[] = []
  for (let month = start; month <= end; month = shift(month, 1))
    result.push({ month, version: latest(state, month) })
  return result
}
export type Amounts = Pick<Slip, 'gross' | 'withheld' | 'net'>
export const sum = (rows: Amounts[], field: keyof Amounts) =>
  rows.reduce((n, row) => n + row[field], 0)
export function departments(rows: Slip[]) {
  const groups = new Map<string, Slip[]>()
  for (const r of rows) {
    const group = groups.get(r.dept) || []
    group.push(r)
    groups.set(r.dept, group)
  }
  return Array.from(groups, ([name, slips]) => ({
    name,
    count: new Set(slips.map((r) => r.id)).size,
    gross: sum(slips, 'gross'),
    withheld: sum(slips, 'withheld'),
    net: sum(slips, 'net'),
    n: slips.length,
  })).sort((a, b) => b.gross - a.gross)
}
export function revise(
  state: PayrollState,
  month: string,
  id: string,
  change: ({ dept: string } | (Amounts & { dept?: string })) & {
    details?: Slip['details']
  },
) {
  const next = structuredClone(state)
  let batch = next.batches.find((b) => b.month === month)
  if (!batch) {
    batch = { month, versions: [] }
    next.batches.push(batch)
  }
  const previous = currentSlips(batch).get(id)
  let slip: Slip
  if (previous) slip = { ...previous.row }
  else {
    const employee = next.employees.find((e) => e.id === id)
    if (!employee || !('gross' in change)) throw new Error('找不到工资记录。')
    slip = {
      id,
      name: employee.name,
      dept: employee.dept,
      ...change,
      status: 'draft',
      details: [],
    }
  }
  const now = new Date().toISOString()
  if (previous && 'gross' in change)
    slip.correction = {
      at: now,
      previousVersion: previous.revisionNumber,
      gross: slip.gross,
      withheld: slip.withheld,
      net: slip.net,
    }
  Object.assign(slip, change)
  slip.status = 'draft'
  delete slip.signature
  delete slip.sentAt
  batch.versions.push({
    partial: true,
    number: batch.versions.length + 1,
    source:
      (!previous
        ? '补录工资金额'
        : change.details
          ? '修改工资条明细'
          : 'gross' in change
            ? '修改工资金额'
            : '修改工资条部门') +
      ' · ' +
      id,
    createdAt: now,
    slips: [slip],
  })
  return next
}
