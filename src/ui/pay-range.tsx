import { FormError } from './form-error'
import Select from '@lobehub/ui/es/Select/index'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { InputNumber } from '@lobehub/ui/es/Input/index'
import { useState, useRef, useCallback } from 'react'
import type { Employee } from '../api/contract'
import { useWorkspace } from './context'
import { MonthPicker, Badge, Table, Totals } from './components'
import { money, period, periods, shift, revise, sum, statuses } from './model'
import { download } from './excel'
import { classes as c } from './styles'

export function PayRange({ employee }: { employee: Employee }) {
  const { state, month, save, notify } = useWorkspace()
  const [mode, setMode] = useState('recent'),
    [start, setStart] = useState(shift(month, -11)),
    [end, setEnd] = useState(month)
  const [[first, last], setRange] = useState([start, end])
  const [edit, setEdit] = useState<{
      month: string
      version?: number
      field: string
      gross: number | null
      withheld: number | null
    } | null>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const focusAmount = useCallback(
    (input: HTMLInputElement | null) => input?.focus(),
    [],
  )
  const output = useRef<HTMLDivElement>(null)
  function report(first: string, last: string) {
    const rows = periods(state, first, last).map((p) => ({
      month: p.month,
      version: p.version?.entries.get(employee.id)?.version,
      revisionNumber: p.version?.entries.get(employee.id)?.revisionNumber,
      slip: p.version?.entries.get(employee.id)?.row,
    }))
    const saved = rows.flatMap((r) => (r.slip ? [r.slip] : []))
    const totals = saved.length
      ? {
          gross: sum(saved, 'gross'),
          withheld: sum(saved, 'withheld'),
          net: sum(saved, 'net'),
        }
      : undefined
    return { rows, saved, totals, missing: rows.length - saved.length }
  }
  const { rows, saved, totals, missing } = report(first, last)
  const scope = '按每月最新版工资条汇总，包含待发放记录。'
  function calculate(exportExcel = false) {
    const from = mode === 'recent' ? shift(end, -11) : start
    setRange([from, end])
    if (!exportExcel || from > end) return
    const data = report(from, end)
    const amounts = (r?: typeof totals) =>
      r ? [r.gross / 100, r.withheld / 100, r.net / 100] : [null, null, null]
    const cols = ['应发（元）', '应发后扣款（元）', '实发（元）']
    download(
      '员工薪资汇总-' +
        // oxlint-disable-next-line no-control-regex -- Strip control bytes from the exported filename.
        employee.id.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 40) +
        '-' +
        from +
        '至' +
        end,
      '员工薪资汇总',
      [
        [
          '姓名',
          '工号',
          '档案部门',
          '起始月份',
          '结束月份',
          '有记录月数',
          '缺记录月数',
        ],
        [
          employee.name,
          employee.id,
          employee.dept,
          from,
          end,
          data.saved.length,
          data.missing,
        ],
        ['统计口径', scope],
        [],
        ['汇总', ...cols],
        ['合计', ...amounts(data.totals)],
        [],
        ['工资所属月', ...cols, '工资条状态', '版本'],
        ...data.rows.map((r) => [
          r.month,
          ...amounts(r.slip),
          r.slip ? statuses[r.slip.status] : '无记录',
          r.slip ? r.revisionNumber! : null,
        ]),
      ],
    )
  }
  function finish() {
    const old = edit
    setEdit(null)
    setMessage('')
    requestAnimationFrame(() =>
      output.current
        ?.querySelector<HTMLButtonElement>(
          '[data-edit-month="' +
            old?.month +
            '"][data-edit-field="' +
            old?.field +
            '"]',
        )
        ?.focus(),
    )
  }
  const gross = PayrollImport.cents(String(edit?.gross)),
    withheld = PayrollImport.cents(String(edit?.withheld)),
    net = gross - withheld
  const valid =
    [gross, withheld, net].every(Number.isSafeInteger) &&
    [edit?.gross, edit?.withheld].every((amount) =>
      /^-?\d+(\.\d{1,2})?$/.test(String(amount)),
    )
  return (
    <>
      <p className={c('muted')}>
        <strong className="pay-range-name">{employee.name}</strong> ·{' '}
        {employee.id} / {employee.dept}
      </p>
      <form
        className={c('range-form')}
        id="pay-range-form"
        onSubmit={(e) => {
          e.preventDefault()
          calculate(
            (e.nativeEvent as SubmitEvent).submitter?.id === 'export-pay-range',
          )
        }}
      >
        <label>
          统计范围
          <Select
            name="mode"
            placeholder="请选择统计范围"
            aria-label="统计范围"
            value={mode}
            disabled={!!edit}
            options={[
              { value: 'recent', label: '近 12 个月' },
              { value: 'custom', label: '自选区间' },
            ]}
            onChange={(value) => {
              if (typeof value !== 'string') return
              setMode(value)
              if (end && (value === 'recent' || start))
                setRange([value === 'recent' ? shift(end, -11) : start, end])
            }}
          />
        </label>
        <label hidden={mode === 'recent'}>
          起始月份
          <MonthPicker
            value={start}
            onChange={setStart}
            minYear={1999}
            disabled={!!edit || mode === 'recent'}
          />
        </label>
        <label>
          {mode === 'recent' ? '截止月份' : '结束月份'}
          <MonthPicker value={end} onChange={setEnd} disabled={!!edit} />
        </label>
        <LobeButton htmlType="submit" type="primary" disabled={!!edit}>
          计算
        </LobeButton>
        <LobeButton htmlType="submit" id="export-pay-range" disabled={!!edit}>
          导出 Excel
        </LobeButton>
      </form>
      <div ref={output} id="pay-range-result" aria-live="polite">
        {first > last ? (
          <FormError message="起始月份不能晚于结束月份。" />
        ) : (
          <>
            <h3>
              {period(first)} 至 {period(last)}
            </h3>
            <p className={c('muted')}>
              共 {rows.length} 个月，有记录 {saved.length} 个月，缺记录{' '}
              {missing} 个月。{scope}
            </p>
            <Totals row={totals} />
            {!!saved.length && (
              <p className={c('muted pay-edit-hint')}>
                点击应发或应发后扣款金额即可修改，实发会自动重算。
              </p>
            )}
            <Table
              scrollable={false}
              headers={[
                '工资所属月',
                '应发',
                '应发后扣款',
                '实发',
                { title: '工资条', align: 'center' },
              ]}
              rows={rows.map(({ month: m, slip, version, revisionNumber }) => {
                const editing = edit?.month === m
                return [
                  <>
                    {period(m)}
                    {editing && (
                      <>
                        <div className={c('pay-edit-controls')}>
                          <LobeButton
                            disabled={busy}
                            type="link"
                            onClick={async () => {
                              if (!valid) {
                                setMessage('请输入有效金额，最多两位小数。')
                                return
                              }
                              if (version?.number !== edit.version) {
                                setMessage(
                                  '该月工资条已更新，请取消后重新编辑。',
                                )
                                return
                              }
                              if (
                                slip &&
                                gross === slip.gross &&
                                withheld === slip.withheld
                              ) {
                                finish()
                                return
                              }
                              setBusy(true)
                              if (
                                await save(
                                  revise(state, m, employee.id, {
                                    gross,
                                    net,
                                    withheld,
                                  }),
                                )
                              ) {
                                finish()
                                notify('工资金额已保存。')
                              }
                              setBusy(false)
                            }}
                          >
                            保存
                          </LobeButton>
                          <LobeButton
                            disabled={busy}
                            type="link"
                            onClick={finish}
                          >
                            取消
                          </LobeButton>
                        </div>
                        <FormError message={message} />
                      </>
                    )}
                  </>,
                  ...(['gross', 'withheld'] as const).map((k, i) =>
                    editing ? (
                      <>
                        <label hidden htmlFor={'pay-range-' + k}>
                          {(i ? '应发后扣款' : '应发') + '（元）'}
                        </label>
                        <InputNumber
                          id={'pay-range-' + k}
                          placeholder="输入金额"
                          className={c('pay-edit-amount')}
                          step={0.01}
                          format={{
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 20,
                            useGrouping: false,
                          }}
                          aria-required
                          disabled={busy}
                          ref={edit.field === k ? focusAmount : undefined}
                          name={k}
                          value={edit[k]}
                          onChange={(amount) => {
                            setEdit({ ...edit, [k]: amount })
                            setMessage('')
                          }}
                        />
                      </>
                    ) : !slip && k === 'withheld' ? (
                      '—'
                    ) : (
                      <LobeButton
                        key={k}
                        disabled={!!edit}
                        type="link"
                        data-edit-month={m}
                        data-edit-field={k}
                        aria-label={
                          period(m) +
                          ' ' +
                          (i ? '应发后扣款' : '应发') +
                          ' ' +
                          (slip ? money(slip[k]) + '，点击编辑' : '，点击补录')
                        }
                        onClick={() =>
                          setEdit({
                            month: m,
                            version: version?.number,
                            field: k,
                            gross: slip ? slip.gross / 100 : null,
                            withheld: slip ? slip.withheld / 100 : 0,
                          })
                        }
                      >
                        {slip ? money(slip[k]) : '补录'}
                      </LobeButton>
                    ),
                  ),
                  editing
                    ? valid
                      ? money(net)
                      : '—'
                    : slip
                      ? money(slip.net)
                      : '—',
                  slip ? (
                    <>
                      <Badge status={slip.status} />{' '}
                      {revisionNumber && revisionNumber > 1 && (
                        <span className={c('muted')}>
                          第 {revisionNumber} 版
                        </span>
                      )}
                    </>
                  ) : (
                    <span className={c('muted')}>无记录</span>
                  ),
                ]
              })}
            />
          </>
        )}
      </div>
    </>
  )
}
