import { groupDetails } from '../api/slip-groups'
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
  employeeView = false,
  confirmed = false,
  confirmation,
}: SlipDetailsData & { employeeView?: boolean; confirmed?: boolean }) {
  const groups = groupDetails(row.details)
  const correction = row.correction
  return (
    <>
      <p className={c('muted')}>
        {!employeeView && `${period(month)} · `}
        {!employeeView && version > 1 && `第 ${version} 版 · `}
        {!employeeView && !current && '历史版本 · '}
        {row.name} / {row.id} · {row.dept}
      </p>
      {row.sourceEmployeeId && (
        <p className={c('muted')}>原表工号 {row.sourceEmployeeId}</p>
      )}
      <Totals row={row} />
      {correction?.reason && (
        <div className={c('statusline')}>
          <strong>金额更正</strong>
          <br />
          {!employeeView && correction.previousVersion > 1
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
      {correction && <h3>工资条分项</h3>}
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
      {confirmed && (
        <Alert
          role="status"
          type="success"
          variant="soft"
          showIcon
          title="已核实并确认"
        />
      )}
      {confirmed && confirmation && (
        <section aria-label="签收记录">
          {confirmation.confirmedAt && (
            <p>确认时间：{dateTime(confirmation.confirmedAt)}</p>
          )}
          {confirmation.signatureImage && (
            <figure>
              <figcaption>手写签名</figcaption>
              <img
                alt="手写签名"
                src={confirmation.signatureImage}
                style={{ width: '100%', maxWidth: 320 }}
              />
            </figure>
          )}
          {!confirmation.signature && !confirmation.signatureImage && (
            <p>此签收记录未保存可显示的签名。</p>
          )}
          {confirmation.signature && (
            <figure>
              <figcaption>手写签名</figcaption>
              <svg
                role="img"
                aria-label="手写签名"
                viewBox="0 0 1000 400"
                style={{ width: '100%', maxWidth: 320 }}
              >
                {confirmation.signature.map((stroke, i) => (
                  <polyline
                    key={i}
                    points={stroke.map((p) => p.join(',')).join(' ')}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </svg>
            </figure>
          )}
        </section>
      )}
    </>
  )
}
