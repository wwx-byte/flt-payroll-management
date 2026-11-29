import { FormError } from './form-error'
import { useRef, useState } from 'react'
import { dingUserId } from '../api/contract'
import { Button, Table } from './components'
import { useWorkspace } from './context'

const header = ['姓名', '工号', 'UserId']

export function EmployeeUserIds() {
  const { state, save, notify, show } = useWorkspace()
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const [error, setError] = useState('')

  async function importFile(file: File) {
    setError('')
    setBusy(true)
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('文件超过 10 MB。')
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      const sheet = book.Sheets[book.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true })
      if (
        rows[0]?.length !== header.length ||
        !header.every(
          (v, i) => String(rows[0][i]).toLowerCase() === v.toLowerCase(),
        )
      )
        throw Error('表头须依次为姓名、工号、userId。')
      const formatted = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        raw: false,
      })
      let changed = 0
      const employees = new Map(state.employees.map((e) => [e.id, e]))
      const seen = new Set<string>()
      for (const [i, row] of rows.entries()) {
        if (!i || !String(row[2] ?? '').trim()) continue
        const location = '第 ' + (i + 1) + ' 行'
        const [name, id, userId] = header.map((_, col) => {
          const value = row[col]
          if (typeof value === 'number') {
            if (!Number.isSafeInteger(value) || Math.abs(value) >= 1e15)
              throw Error(location + '的' + header[col] + '请使用文本格式。')
            const display = String(formatted[i][col])
            return /^\d+$/.test(display) ? display : String(value)
          }
          if (value != null && typeof value !== 'string')
            throw Error(location + '的' + header[col] + '请使用文本格式。')
          return String(value ?? '').trim()
        })
        if (!name || !id) throw Error(location + '的姓名和工号不能为空。')
        const employee = employees.get(id)
        if (employee && employee.name !== name)
          throw Error(location + '的工号与姓名不匹配。')
        if (seen.has(id)) throw Error(location + '的工号重复。')
        seen.add(id)
        if (!dingUserId.safeParse(userId).success)
          throw Error(location + '的 userId 格式无效。')
        if (employee?.dingUserId === userId) continue
        employees.set(id, {
          ...(employee ?? { id, name, dept: '待补充', history: [] }),
          dingUserId: userId,
        })
        changed++
      }
      if (!changed) {
        show(null)
        notify('没有需要更新的 userId。')
        return
      }
      const assigned = new Set<string>()
      const next = [...employees.values()]
      for (const { dingUserId: value } of next) {
        if (value && assigned.has(value))
          throw Error('同一个 userId 不能绑定多位员工。')
        if (value) assigned.add(value)
      }
      if (await save({ ...state, employees: next })) {
        show(null)
        notify('已更新 ' + changed + ' 位员工的 userId。')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取 Excel 文件。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <ul>
        <li>支持 .xlsx、.xls 文件，最大 10 MB。数据放在第一个工作表。</li>
        <li>首行表头依次为姓名、工号、UserId，第三列表头不区分大小写。</li>
        <li>
          已有工号须匹配档案姓名。新工号会自动建档，部门暂记为「待补充」。工号和
          UserId 建议使用文本格式，以保留前导零和长数字。
        </li>
        <li>
          可只填写部分员工。空白 UserId 会跳过，同一 UserId 只能绑定一位员工。
        </li>
      </ul>
      <h3>示例数据</h3>
      <Table
        scrollable={false}
        headers={header}
        rows={[
          ['陈晨', '0001', 'demo_001'],
          ['李欣', '0002', 'demo_002'],
          ['周宁', '0003', 'demo_003'],
        ]}
      />
      <FormError message={error} />
      <input
        hidden
        ref={picker}
        type="file"
        accept=".xlsx,.xls"
        aria-label="userId 文件"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importFile(file)
        }}
      />
      <Button primary disabled={busy} onClick={() => picker.current?.click()}>
        选择文件并导入
      </Button>
    </>
  )
}
