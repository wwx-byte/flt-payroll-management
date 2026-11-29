import type { PayrollState, Slip, Version } from './contract'

type Batch = PayrollState['batches'][number]
export function currentSlips(batch?: Batch) {
  const entries = new Map<string, { row: Slip; version: Version }>()
  if (!batch) return entries
  // Legacy versions are full snapshots; newer partial versions replace only listed employees.
  const start = Math.max(
    0,
    batch.versions.findLastIndex((v) => !v.partial),
  )
  for (const version of batch.versions.slice(start))
    for (const row of version.slips) entries.set(row.id, { row, version })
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
