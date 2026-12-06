import {
  DatePicker,
  datePickerLocaleZhCN,
} from '@lobehub/ui/es/DatePicker/index'
import Tag from '@lobehub/ui/es/Tag/index'
import LobeTable, { type TableSize } from '@lobehub/ui/es/Table/index'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import type { ReactNode } from 'react'
import { classes as c } from './styles'
import { money, statuses, type Amounts } from './model'
import { useWorkspace } from './context'

export function Button({
  children,
  onClick,
  primary = false,
  disabled = false,
}: {
  children: ReactNode
  onClick: () => void
  primary?: boolean
  disabled?: boolean
}) {
  return (
    <LobeButton
      htmlType="button"
      type={primary ? 'primary' : 'default'}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </LobeButton>
  )
}
export function Link({
  children,
  onClick,
}: {
  children: ReactNode
  onClick: () => void
}) {
  return (
    <LobeButton htmlType="button" type="link" onClick={onClick}>
      {children}
    </LobeButton>
  )
}
export function Badge({ status }: { status: keyof typeof statuses }) {
  return (
    <Tag
      color={
        status === 'signed'
          ? 'success'
          : status === 'sent'
            ? 'warning'
            : undefined
      }
    >
      {statuses[status]}
    </Tag>
  )
}
export function Heading({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  return (
    <div className={c('page-head')}>
      <div>
        <h1>{title}</h1>
      </div>
      <div className={c('actions')}>{children}</div>
    </div>
  )
}
export function Panel({
  title,
  sub,
  actions,
  children,
}: {
  title: string
  sub?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className={c('panel')}>
      <div className={c('section-head')}>
        <div>
          <h2>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        <div className={c('actions')}>{actions}</div>
      </div>
      {children}
    </section>
  )
}
export function Table({
  headers,
  rows,
  empty = '当前月份暂无记录',
  region,
  showTotal,
  fillHeight,
  scrollable = true,
  size = 'small',
}: {
  headers: (string | { title: ReactNode; fixed?: 'right'; align: 'center' })[]
  rows: ReactNode[][]
  empty?: string
  region?: string
  size?: TableSize
  scrollable?: boolean
  fillHeight?: boolean
  showTotal?: (total: number) => string
}) {
  if (!rows.length)
    return (
      <p className={c('empty')} role="status">
        {empty}
        {showTotal && ' · ' + showTotal(0)}
      </p>
    )
  return (
    <div
      className={scrollable ? c('tablebox') : undefined}
      role={region ? 'region' : undefined}
      tabIndex={region ? 0 : undefined}
      aria-label={region}
    >
      <LobeTable
        pagination={
          showTotal
            ? {
                defaultPageSize: 20,
                showTotal: (total) => (
                  <span role="status">{showTotal(total)}</span>
                ),
                showSizeChanger: false,
                size: 'small',
              }
            : false
        }
        scroll={
          scrollable
            ? { x: 'max-content', y: fillHeight ? '100%' : undefined }
            : {}
        }
        tableLayout={scrollable ? undefined : 'fixed'}
        size={size}
        columns={headers.map((header, i) => ({
          key: i,
          fixed: region && i === 0 ? 'left' : undefined,
          ...(typeof header === 'string' ? { title: header } : header),
          render: (_value, row: { cells: ReactNode[] }) => row.cells[i],
        }))}
        dataSource={rows.map((cells, key) => ({ key, cells }))}
      />
    </div>
  )
}
export function MonthPicker({
  value,
  onChange,
  id,
  minYear = 2000,
  disabled,
}: {
  value: string
  onChange: (month: string) => void
  id?: string
  minYear?: number
  disabled?: boolean
}) {
  return (
    <DatePicker
      picker="month"
      placeholder="请选择月份"
      format="YYYY-MM"
      locale={datePickerLocaleZhCN}
      id={id}
      value={value}
      disabled={disabled}
      allowClear={false}
      minDate={new Date(minYear, minYear === 1999 ? 1 : 0, 1)}
      maxDate={new Date(2099, 11, 31)}
      onChange={(_, month) => {
        if (month) onChange(month)
      }}
      getPopupContainer={(node) =>
        node.closest<HTMLElement>('[role="dialog"]') ?? document.body
      }
    />
  )
}
export function Month() {
  const { month, setMonth } = useWorkspace()
  return (
    <label>
      <span className={c('sr')}>薪资月份</span>
      <MonthPicker id="month" value={month} onChange={setMonth} />
    </label>
  )
}
export function Totals({ row }: { row?: Amounts }) {
  return (
    <dl className={c('slip-totals')}>
      {(['gross', 'withheld', 'net'] as const).map((key, i) => (
        <div key={key}>
          <dt>{['应发合计', '应发后扣款', '实发合计'][i]}</dt>
          <dd>{row ? money(row[key]) : '—'}</dd>
        </div>
      ))}
    </dl>
  )
}
