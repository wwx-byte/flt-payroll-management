import type { PayrollState, Slip, Version } from './contract'

type Batch = PayrollState['batches'][number]
export function currentSlips(batch?: Batch, throughVersion?: number) {
  const entries = new Map<
    string,
    { row: Slip; version: Version; revisionNumber: number }
  >()
  const numbers = new Map<string, number>()
  for (const version of batch?.versions ?? []) {
    if (throughVersion !== undefined && version.number > throughVersion) break
    // Full snapshots reset the roster, but retain each employee's revision sequence.
    if (!version.partial) entries.clear()
    for (const row of version.slips) {
      const revisionNumber = (numbers.get(row.id) ?? 0) + 1
      numbers.set(row.id, revisionNumber)
      entries.set(row.id, { row, version, revisionNumber })
    }
  }
  return entries
}
type ImportedSlip = Pick<
  Slip,
  'id' | 'name' | 'dept' | 'gross' | 'withheld' | 'net' | 'details'
>
export function samePay(a: ImportedSlip, b: ImportedSlip) {
  if (
    a.id !== b.id ||
    a.name !== b.name ||
    a.dept !== b.dept ||
    a.gross !== b.gross ||
    a.withheld !== b.withheld ||
    a.net !== b.net ||
    a.details.length !== b.details.length
  )
    return false
  // Column order can change when the same workbook is exported again.
  const keys = (row: ImportedSlip) =>
    row.details.map((pair) => JSON.stringify(pair)).sort()
  const right = keys(b)
  return keys(a).every((key, i) => key === right[i])
}
