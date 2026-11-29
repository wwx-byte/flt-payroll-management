import {
  DatePicker,
  datePickerLocaleZhCN,
} from '@lobehub/ui/es/DatePicker/index'
import Select from '@lobehub/ui/es/Select/index'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { Input } from '@lobehub/ui/es/Input/index'
import { useState, type FormEvent } from 'react'
import { dingUserId, type Employee, type Standard } from '../api/contract'
import { useWorkspace } from './context'
import { Link, Table } from './components'
import { EmployeeDept } from './employees'
import { money, standardAmount } from './model'
import { classes as c } from './styles'

export function History({ employee }: { employee: Employee }) {
  const { show } = useWorkspace(),
    priced = (s: string) => /工资|补贴|加班基数/.test(s)
  const labels = [
    ...new Set(
      employee.history.flatMap((r) => (r.details || []).map(([k]) => k)),
    ),
  ]
  const details = [
    ...labels.filter(priced),
    ...labels.filter((l) => l !== '综合薪资' && !priced(l)),
  ]
  const sourced = employee.history.some((r) => r.source)
  return (
    <div className={c('standard-history')}>
      <div className={c('muted employee-profile-fields')}>
        <span>工号 {employee.id}</span>
        <div>
          部门 <EmployeeDept employee={employee} />
        </div>
      </div>
      <Table
        region={details.length ? '薪资记录与分项' : undefined}
        empty="暂无薪资变动记录"
        headers={[
          '生效时间',
          '类型',
          '综合薪资',
          ...details,
          '备注',
          ...(sourced ? ['来源'] : []),
        ]}
        rows={employee.history.map((r) => {
          const values = new Map(r.details)
          return [
            r.date?.slice(0, 7) ?? '待确认',
            r.type,
            standardAmount(r),
            ...details.map((l) => {
              const v = values.get(l)
              return typeof v === 'number' && priced(l)
                ? money(Math.round(v * 100))
                : (v ?? '—')
            }),
            r.note ? (
              <span className={c('salary-standard-note')}>{r.note}</span>
            ) : (
              '—'
            ),
            ...(sourced
              ? [
                  r.source ? (
                    <span className={c('salary-standard-note')}>
                      {r.source.file} · 第 {r.source.row} 行
                    </span>
                  ) : (
                    '—'
                  ),
                ]
              : []),
          ]
        })}
      />
      <div className={c('actions signature-actions')}>
        <Link onClick={() => show({ kind: 'addHistory', id: employee.id })}>
          新增薪资记录
        </Link>
        <Link onClick={() => show({ kind: 'range', id: employee.id })}>
          薪资汇总
        </Link>
      </div>
    </div>
  )
}
export function EmployeeForm({ employee }: { employee?: Employee }) {
  const { state, save, show, notify } = useWorkspace(),
    [error, setError] = useState('')
  const [date, setDate] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget),
      read = (key: string) => String(data.get(key) ?? '').trim()
    const next = structuredClone(state)
    if (!employee) {
      const id = read('id'),
        name = read('name'),
        dept = read('dept')
      if (!id || !name || !dept) {
        setError('工号、姓名和部门均为必填。')
        return
      }
      if (next.employees.some((e) => e.id === id)) {
        setError('工号已存在。')
        return
      }
      next.employees.push({ id, name, dept, history: [] })
      if (await save(next)) {
        show(null)
        notify('员工档案已创建。')
      }
      return
    }
    const history = next.employees.find((e) => e.id === employee.id)!.history,
      type = read('type') as Standard['type']
    if (!date) {
      setError('请选择生效日期。')
      return
    }
    const amount = PayrollImport.cents(read('amount'))
    if (!Number.isSafeInteger(amount)) {
      setError('请输入有效的月薪金额。')
      return
    }
    if (history.some((r) => r.date === date && r.type === type)) {
      setError('该生效日期和类型下已经有薪资记录。')
      return
    }
    const index = history.findIndex((r) => r.date && r.date > date)
    history.splice(index < 0 ? history.length : index, 0, {
      date,
      type,
      amount,
      note: read('note'),
    })
    if (await save(next)) {
      show({ kind: 'history', id: employee.id })
      notify('薪资记录已保存。')
    }
  }
  return (
    <form id="edit-form" onSubmit={submit}>
      <div className={c('form-grid')}>
        {employee ? (
          <>
            <label>
              生效类型
              <Select
                name="type"
                aria-label="生效类型"
                defaultValue="试用期"
                options={['试用期', '转正', '调薪'].map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </label>
            <label>
              生效日期
              <DatePicker
                locale={datePickerLocaleZhCN}
                format="YYYY-MM-DD"
                value={date || null}
                aria-required="true"
                onChange={(_, value) => setDate(value ?? '')}
                getPopupContainer={(node) =>
                  node.closest<HTMLElement>('[role="dialog"]') ?? document.body
                }
              />
            </label>
            <label>
              月薪（元）
              <Input
                name="amount"
                type="number"
                min="0"
                max="100000000"
                step="0.01"
                required
              />
            </label>
            <label>
              备注
              <Input name="note" maxLength={200} />
            </label>
          </>
        ) : (
          <>
            <label>
              工号
              <Input name="id" required maxLength={40} />
            </label>
            <label>
              姓名
              <Input name="name" required maxLength={60} />
            </label>
            <label>
              部门
              <Input name="dept" required maxLength={60} />
            </label>
          </>
        )}
      </div>
      <p id="form-error" className={c('muted')} role="alert">
        {error}
      </p>
      <LobeButton htmlType="submit" type="primary">
        保存
      </LobeButton>
    </form>
  )
}

export function DingUserForm({ employee }: { employee: Employee }) {
  const { state, save, show, notify } = useWorkspace()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className={c('form-grid')}
      onSubmit={async (event) => {
        event.preventDefault()
        if (busy) return
        const value = String(
          new FormData(event.currentTarget).get('dingUserId') ?? '',
        ).trim()
        if (value === (employee.dingUserId || '')) {
          show(null)
          return
        }
        if (
          value &&
          (!dingUserId.safeParse(value).success ||
            state.employees.some(
              (other) => other.id !== employee.id && other.dingUserId === value,
            ))
        ) {
          setError('userId 格式无效或已绑定其他员工。')
          return
        }
        const next = structuredClone(state)
        const target = next.employees.find((other) => other.id === employee.id)!
        if (value) target.dingUserId = value
        else delete target.dingUserId
        setBusy(true)
        if (await save(next)) {
          show(null)
          notify('钉钉绑定已更新。')
        }
        setBusy(false)
      }}
    >
      <p>
        {employee.name} · {employee.id}
      </p>
      <label>
        钉钉 userId
        <Input
          name="dingUserId"
          defaultValue={employee.dingUserId || ''}
          disabled={busy}
          autoFocus
        />
      </label>
      <p className={c('muted')}>留空解除绑定</p>
      {error && <p role="alert">{error}</p>}
      <LobeButton htmlType="submit" type="primary" loading={busy}>
        保存
      </LobeButton>
    </form>
  )
}
