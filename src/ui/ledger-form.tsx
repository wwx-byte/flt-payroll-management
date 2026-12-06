import { useRef, useState } from 'react'
import { Button } from '@lobehub/ui/es/Button/index'
import { Input } from '@lobehub/ui/es/Input/index'
import Select from '@lobehub/ui/es/Select/index'
import { useWorkspace, type DialogView } from './context'
import type { Slip } from '../api/contract'
import { FormError } from './form-error'
import { latest, money, revise } from './model'
import { classes as c } from './styles'

function cents(value: string) {
  return /^-?\d+(?:\.\d{1,2})?$/.test(value) ? PayrollImport.cents(value) : NaN
}

function DetailNameSelect({
  value,
  onChange,
}: {
  value: string
  onChange: (label: string) => void
}) {
  const [custom, setCustom] = useState(false)
  const labels = new Set(PayrollImport.detailLabels)
  if (value) labels.add(value)
  const options = Array.from(labels, (label) => ({
    label,
    value: label as string | number,
  }))
  options.unshift({ label: '自定义项目', value: 0 })
  return (
    <>
      <Select
        aria-label="项目名称"
        showSearch
        placeholder="搜索或选择项目"
        listHeight={224}
        value={custom ? 0 : value || null}
        options={options}
        onChange={(label) => {
          if (typeof label === 'string') {
            setCustom(false)
            onChange(label)
          } else if (label === 0) {
            setCustom(true)
            onChange('')
          }
        }}
      />
      {custom && (
        <Input
          aria-label="自定义项目名称"
          placeholder="输入项目名称"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  )
}

export function LedgerForm({
  month,
  entry,
}: Omit<Extract<DialogView, { kind: 'ledgerForm' }>, 'kind'>) {
  const { state, save, show, notify } = useWorkspace()
  const row = entry?.row
  const entries = latest(state, month)?.entries
  const employees = state.employees.filter((e) => !entries?.has(e.id))
  const [id, setId] = useState(row?.id ?? '')
  const [dept, setDept] = useState(row?.dept ?? '')
  const [grossText, setGross] = useState(
    row ? (row.gross / 100).toFixed(2) : '',
  )
  const [withheldText, setWithheld] = useState(
    row ? (row.withheld / 100).toFixed(2) : '0',
  )
  const [lines, setLines] = useState(() =>
    (row?.details ?? []).map(([label, value], key) => ({
      key,
      label,
      value: String(value ?? ''),
      original: value,
    })),
  )
  const nextKey = useRef(lines.length)
  function updateLine(
    key: number,
    change: { label: string } | { value: string },
  ) {
    setLines((items) =>
      items.map((item) => (item.key === key ? { ...item, ...change } : item)),
    )
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const gross = cents(grossText),
    withheld = cents(withheldText)
  const sameAmounts = row && gross === row.gross && withheld === row.withheld
  const net = sameAmounts ? row.net : gross - withheld
  if (!entry && !employees.length)
    return (
      <p>
        {state.employees.length
          ? '本月所有在档员工均已有工资条。'
          : '请先在员工薪资档案中新增员工。'}
      </p>
    )
  return (
    <form
      className={c('form-grid')}
      onSubmit={async (event) => {
        event.preventDefault()
        if (busy) return
        if (!id) return setError('请选择员工。')
        if (entries?.get(id)?.version.number !== entry?.version)
          return setError('该员工本月工资条已更新，请关闭后重新打开。')
        if (!state.employees.some((e) => e.id === id))
          return setError('该员工档案已变更，请重新选择。')
        if (![gross, withheld, net].every(Number.isSafeInteger))
          return setError('请输入有效金额，最多两位小数。')
        const department = dept.trim()
        const details: Slip['details'] = []
        for (const line of lines) {
          if (!line.label.trim())
            return setError('请填写明细项目名称，或移除空行。')
          const text = line.value.trim()
          let value: string | number | null = line.original
          if (line.value !== String(line.original ?? '')) {
            const number = Number(text)
            value =
              text === ''
                ? null
                : /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) &&
                    Number.isFinite(number)
                  ? number
                  : line.value
          }
          details.push([line.label, value])
        }
        const detailsChanged =
          JSON.stringify(details) !== JSON.stringify(row?.details ?? [])
        if (sameAmounts && department === row.dept && !detailsChanged)
          return show(null)
        const change = sameAmounts
          ? { dept: department }
          : { dept: department, gross, withheld, net }
        setBusy(true)
        try {
          if (
            await save(
              revise(
                state,
                month,
                id,
                detailsChanged ? { ...change, details } : change,
              ),
            )
          ) {
            show(null)
            notify(entry ? '工资条已更新。' : '工资条已新增。')
          }
        } finally {
          setBusy(false)
        }
      }}
    >
      {row ? (
        <p>
          {row.name} · {row.id}
        </p>
      ) : (
        <label>
          员工
          <Select
            aria-label="员工"
            value={id || null}
            showSearch
            placeholder="搜索姓名或工号"
            options={employees.map((e) => ({
              value: e.id,
              label: e.name + ' · ' + e.id,
            }))}
            onChange={(value) => {
              if (typeof value !== 'string') return
              setId(value)
              setDept(employees.find((e) => e.id === value)?.dept ?? '')
              setError('')
            }}
          />
        </label>
      )}
      <label>
        本月部门
        <Input value={dept} onChange={(e) => setDept(e.target.value)} />
      </label>
      <label>
        应发（元）
        <Input
          inputMode="decimal"
          required
          value={grossText}
          onChange={(e) => setGross(e.target.value)}
        />
      </label>
      <label>
        应发后扣款（元）
        <Input
          inputMode="decimal"
          required
          value={withheldText}
          onChange={(e) => setWithheld(e.target.value)}
        />
      </label>
      <div>
        实发　<output>{Number.isSafeInteger(net) ? money(net) : '—'}</output>
      </div>
      <fieldset className="ledger-detail-fields">
        <legend>工资明细</legend>
        {lines.map((line, index) => (
          <div className="ledger-detail-row" key={line.key}>
            <label>
              项目名称
              <DetailNameSelect
                value={line.label}
                onChange={(label) => updateLine(line.key, { label })}
              />
            </label>
            <label>
              数值或说明
              <Input
                value={line.value}
                onChange={(e) =>
                  updateLine(line.key, { value: e.target.value })
                }
              />
            </label>
            <Button
              htmlType="button"
              aria-label={'移除第' + (index + 1) + '项明细'}
              onClick={() =>
                setLines((items) =>
                  items.filter((item) => item.key !== line.key),
                )
              }
            >
              移除
            </Button>
          </div>
        ))}
        <Button
          htmlType="button"
          onClick={() => {
            const line = {
              key: nextKey.current++,
              label: '',
              value: '',
              original: null,
            }
            setLines((items) => [...items, line])
          }}
        >
          添加明细项
        </Button>
      </fieldset>
      {error && <FormError message={error} />}
      <div className={c('actions')}>
        <Button htmlType="submit" type="primary" loading={busy}>
          保存
        </Button>
      </div>
    </form>
  )
}
