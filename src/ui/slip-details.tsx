import { Alert } from '@lobehub/ui/es/Alert/index'
import type { SlipDetailsData } from '../server/receipt'
import { Totals } from './components'
import { classes as c } from './styles'
import { dateTime, money, period } from './model'

export function SlipDetails({
  month,
  version,
  current,
  row,
  showMonth = true,
  confirmed = false,
}: SlipDetailsData & { showMonth?: boolean; confirmed?: boolean }) {
  const groups = PayrollImport.groupDetails(row.details)
  const correction = row.correction
  return (
    <>
      <p className={c('muted')}>
        {showMonth && `${period(month)} · `}
        {version > 1 && `第 ${version} 版 · `}
        {!current && '历史版本 · '}
        {row.name} / {row.id} · {row.dept}
      </p>
      {row.sourceEmployeeId && (
        <p className={c('muted')}>原表工号 {row.sourceEmployeeId}</p>
      )}
      {confirmed && (
        <Alert
          role="status"
          type="success"
          variant="soft"
          showIcon
          title="已核实并确认"
        />
      )}
      <Totals row={row} />
      {correction?.reason && (
        <div className={c('statusline')}>
          <strong>金额更正</strong>
          <br />
          {correction.previousVersion > 1
            ? `原为第 ${correction.previousVersion} 版`
            : '更正前'}
          ：应发 {money(correction.gross)} · 应发后扣款{' '}
          {money(correction.withheld)} · 实发 {money(correction.net)}
          <br />
          更正时间 {dateTime(correction.at)}
          <br />
          原因：{correction.reason}
        </div>
      )}
      {correction && <h3>原工资表分项</h3>}
      {groups.length ? (
        <div className={c('slip-groups')}>
          {groups.map((g) => (
            <section key={g.title} className={c('slip-group')}>
              <h3>{g.title}</h3>
              <dl className={c('slip-fields')}>
                {g.items.map((item, i) => (
                  <div
                    key={i}
                    className={item.subtotal ? 'subtotal' : undefined}
                  >
                    <dt>{item.title}</dt>
                    <dd>
                      {typeof item.value === 'number'
                        ? item.unit === '元'
                          ? money(Math.round(item.value * 100))
                          : item.value.toLocaleString('zh-CN', {
                              maximumFractionDigits: 4,
                            }) + (item.unit ? ' ' + item.unit : '')
                        : (item.value ?? '—')}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      ) : (
        <p className={c('muted')}>该工资条没有保存分项明细。</p>
      )}
      {typeof row.sentAt === 'string' && (
        <p className={c('muted')}>模拟发放时间 {dateTime(row.sentAt)}</p>
      )}
    </>
  )
}
