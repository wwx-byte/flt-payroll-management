import { FormError } from './form-error'
import { currentSlips, samePay } from '../api/slip-versions'
import { Input } from '@lobehub/ui/es/Input/index'
import { useRef, useState } from 'react'
import { useWorkspace } from './context'
import { MonthPicker, Button, Table } from './components'
import { money, sum } from './model'
import { download } from './excel'
import { classes as c } from './styles'
import { sampleRows } from './sample'

type Preview = ReturnType<typeof PayrollImport.parse> & {
  name: string
  file: string
}
export function ImportDialog() {
  const { state, month, setMonth, go, save, show, notify } = useWorkspace()
  const [chosen, choose] = useState(month),
    [preview, setPreview] = useState<Preview>(),
    [error, setError] = useState('')
  const generation = useRef(0)
  async function read(file?: File) {
    const id = ++generation.current
    setPreview(undefined)
    setError('')
    if (!file) return
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('文件超过 10 MB。')
      const named = file.name.match(
        /(20\d{2})\s*(?:年|[-_.])\s*(\d{1,2})(?=月|\D|$)/,
      )
      if (named && +named[2] >= 1 && +named[2] <= 12)
        choose(named[1] + '-' + named[2].padStart(2, '0'))
      const bytes = await file.arrayBuffer()
      if (generation.current !== id) return
      const wb = XLSX.read(bytes, { type: 'array' })
      const sheets = wb.SheetNames.map((name) => ({
        name,
        ...PayrollImport.parse(
          XLSX.utils.sheet_to_json(wb.Sheets[name], {
            header: 1,
            raw: true,
            defval: null,
          }),
          { departmentOptional: true },
        ),
      }))
      const candidates = sheets.filter(
        (s) => s.rows.length || !s.errors[0]?.startsWith('找不到表头'),
      )
      if (candidates.length > 1)
        throw Error(
          '文件内有多个工资明细工作表，请保留本次发放的单个工作表后重新导入。',
        )
      const found = candidates[0] || sheets[0]
      if (!found) throw Error('文件没有可读取的工作表。')
      const mismatches = found.rows.filter((row) =>
        state.employees.some((e) => e.id === row.id && e.name !== row.name),
      )
      if (mismatches.length)
        found.errors.push(
          mismatches.length + ' 个工号对应的姓名与档案不一致。请核对文件。',
        )
      if (found.errors.length)
        throw Error(
          found.errors.slice(0, 8).join('\n') +
            (found.errors.length > 8
              ? '\n共 ' + found.errors.length + ' 项错误'
              : ''),
        )
      setPreview({ ...found, file: file.name })
    } catch (e) {
      if (id === generation.current)
        setError(e instanceof Error ? e.message : '无法读取工资表。')
    }
  }
  const existing = currentSlips(state.batches.find((b) => b.month === chosen))
  const departments = new Map(state.employees.map((e) => [e.id, e.dept]))
  const changed =
    preview?.rows
      .map((row) => ({
        ...row,
        dept:
          existing.get(row.id)?.row.dept ??
          departments.get(row.id) ??
          (row.dept || '待补充'),
      }))
      .filter((row) => {
        const previous = existing.get(row.id)
        return !previous || !samePay(previous.row, row)
      }) ?? []
  async function accept() {
    if (!preview || !changed.length) return
    const next = structuredClone(state)
    for (const { id, name, dept } of changed)
      if (!next.employees.some((e) => e.id === id))
        next.employees.push({ id, name, dept, history: [] })
    let batch = next.batches.find((b) => b.month === chosen)
    if (!batch) {
      batch = { month: chosen, versions: [] }
      next.batches.push(batch)
    }
    batch.versions.push({
      partial: true,
      number: batch.versions.length + 1,
      source: preview.file,
      createdAt: new Date().toISOString(),
      slips: changed.map((row) => ({ ...row, status: 'draft' })),
    })
    if (await save(next)) {
      setMonth(chosen)
      go('ledger')
      show(null)
      notify('已保存 ' + changed.length + ' 条薪资记录。')
    }
  }
  return (
    <>
      <div className={c('form-grid')}>
        <label>
          薪资所属月份
          <MonthPicker id="import-month" value={chosen} onChange={choose} />
        </label>
        <label>
          工资表文件
          <Input
            id="file"
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => read(e.target.files?.[0])}
          />
        </label>
      </div>
      <div className={c('actions')}>
        <Button
          onClick={() =>
            download('虚拟工资条样表-2026年11月', '工资条', sampleRows())
          }
        >
          下载虚拟样表
        </Button>
      </div>
      <div id="import-result" aria-live="polite">
        <FormError message={error} />
        {preview && (
          <>
            <p className={c('statusline')}>
              工作表 {preview.name} · {preview.rows.length} 人 · 待新建档案{' '}
              {
                preview.rows.filter(
                  (r) => !state.employees.some((e) => e.id === r.id),
                ).length
              }{' '}
              人<br />
              应发 {money(sum(preview.rows, 'gross'))} · 扣款{' '}
              {money(sum(preview.rows, 'withheld'))} · 实发{' '}
              {money(sum(preview.rows, 'net'))}
            </p>
            {existing.size > 0 && (
              <p className={c('statusline warn')}>
                新增或变更 {changed.length} 人，明细相同{' '}
                {preview.rows.length - changed.length} 人。
              </p>
            )}
            <Table
              headers={['姓名', '工号', '应发', '实发']}
              rows={preview.rows
                .slice(0, 5)
                .map((r) => [r.name, r.id, money(r.gross), money(r.net)])}
            />
            <div className={c('actions signature-actions')}>
              <Button primary disabled={!changed.length} onClick={accept}>
                保存至月度台账
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
