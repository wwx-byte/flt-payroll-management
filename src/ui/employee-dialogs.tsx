import {
  DatePicker,
  datePickerLocaleZhCN,
} from '@lobehub/ui/es/DatePicker/index'
import Select from '@lobehub/ui/es/Select/index'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { Input } from '@lobehub/ui/es/Input/index'
import { useState } from 'react'
import { Form, useForm } from '@lobehub/ui/form'
import { dingUserId, type Employee, type Standard } from '../api/contract'
import { useWorkspace } from './context'
import { Link, Table } from './components'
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
        <span>部门 {employee.dept}</span>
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
  const { state, save, show, notify } = useWorkspace()
  const form = useForm({
    initialValues: {
      id: '',
      name: '',
      dept: '',
      date: null as string | null,
      type: '试用期' as Standard['type'],
      amount: '',
      note: '',
    },
    async onSubmit(values) {
      const next = structuredClone(state)
      if (employee) {
        const { date, type, amount, note } = values
        if (!date) return
        const history = next.employees.find(
          (e) => e.id === employee.id,
        )!.history
        const index = history.findIndex((r) => r.date && r.date > date)
        history.splice(index < 0 ? history.length : index, 0, {
          date,
          type,
          amount: PayrollImport.cents(amount),
          note: note.trim(),
        })
        if (await save(next)) {
          show({ kind: 'history', id: employee.id })
          notify('薪资记录已保存。')
        }
      } else {
        next.employees.push({
          id: values.id.trim(),
          name: values.name.trim(),
          dept: values.dept.trim(),
          history: [],
        })
        if (await save(next)) {
          show(null)
          notify('员工档案已创建。')
        }
      }
    },
  })
  return (
    <Form form={form} id="edit-form" layout="vertical">
      {employee ? (
        <>
          <Form.Field name="type" label="生效类型">
            <Select
              aria-label="生效类型"
              placeholder="请选择生效类型"
              options={['试用期', '转正', '调薪'].map((value) => ({
                value,
                label: value,
              }))}
            />
          </Form.Field>
          <Form.Field
            name="date"
            label="生效日期"
            required="请选择生效日期。"
            getValue={(_, date) => date || null}
            deps={['type']}
            validate={(date, values) =>
              employee.history.some(
                (r) => r.date === date && r.type === values.type,
              )
                ? '该生效日期和类型下已经有薪资记录。'
                : undefined
            }
          >
            <DatePicker
              aria-label="生效日期"
              locale={datePickerLocaleZhCN}
              format="YYYY-MM-DD"
              placeholder="请选择生效日期"
              getPopupContainer={(node) =>
                node.closest<HTMLElement>('[role="dialog"]') ?? document.body
              }
            />
          </Form.Field>
          <Form.Field
            name="amount"
            label="月薪（元）"
            validate={(value) =>
              /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) <= 100000000
                ? undefined
                : '请输入 0 至 1 亿元的月薪，最多两位小数。'
            }
          >
            <Input
              aria-required
              inputMode="decimal"
              placeholder="输入月薪金额"
            />
          </Form.Field>
          <Form.Field name="note" label="备注">
            <Input placeholder="输入备注（选填）" maxLength={200} />
          </Form.Field>
        </>
      ) : (
        <>
          {(
            [
              ['id', '工号', 40],
              ['name', '姓名', 60],
              ['dept', '部门', 60],
            ] as const
          ).map(([key, label, max]) => (
            <Form.Field
              key={key}
              name={key}
              label={label}
              validate={(value) => {
                if (!value.trim()) return '请输入' + label + '。'
                if (
                  key === 'id' &&
                  state.employees.some((e) => e.id === value.trim())
                )
                  return '工号已存在。'
              }}
            >
              <Input
                aria-required
                placeholder={'输入' + label}
                maxLength={max}
              />
            </Form.Field>
          ))}
        </>
      )}
      <LobeButton htmlType="submit" type="primary">
        保存
      </LobeButton>
    </Form>
  )
}

export function EditEmployeeForm({ employee }: { employee: Employee }) {
  const { state, save, show, notify } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const form = useForm({
    initialValues: {
      name: employee.name,
      dept: employee.dept,
      dingUserId: employee.dingUserId || '',
    },
    async onSubmit(values) {
      if (busy) return
      const value = values.dingUserId.trim()
      const name = values.name.trim()
      const dept = values.dept.trim()
      if (
        name === employee.name &&
        dept === employee.dept &&
        value === (employee.dingUserId || '')
      ) {
        show(null)
        return
      }
      const next = structuredClone(state)
      const target = next.employees.find((other) => other.id === employee.id)!
      target.name = name
      target.dept = dept
      if (value) target.dingUserId = value
      else delete target.dingUserId
      setBusy(true)
      if (await save(next)) {
        show(null)
        notify('员工信息已更新。')
      }
      setBusy(false)
    },
  })
  return (
    <Form layout="vertical" form={form}>
      <label>
        工号
        <Input value={employee.id} readOnly />
      </label>
      <Form.Field
        name="name"
        label="姓名"
        validate={(value) => (value.trim() ? undefined : '请输入姓名。')}
      >
        <Input maxLength={60} disabled={busy} autoFocus />
      </Form.Field>
      <Form.Field
        name="dept"
        label="部门"
        validate={(value) => (value.trim() ? undefined : '请输入部门。')}
      >
        <Input maxLength={60} disabled={busy} />
      </Form.Field>
      <Form.Field
        name="dingUserId"
        label="钉钉 userId"
        extra="留空解除绑定"
        validate={(input) => {
          const value = input.trim()
          if (
            value &&
            (!dingUserId.safeParse(value).success ||
              state.employees.some(
                (other) =>
                  other.id !== employee.id && other.dingUserId === value,
              ))
          )
            return 'userId 格式无效或已绑定其他员工。'
        }}
      >
        <Input placeholder="输入钉钉 userId" disabled={busy} />
      </Form.Field>
      <LobeButton htmlType="submit" type="primary" loading={busy}>
        保存
      </LobeButton>
    </Form>
  )
}
