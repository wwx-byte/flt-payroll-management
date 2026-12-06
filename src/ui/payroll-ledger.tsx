import Tooltip from '@lobehub/ui/es/Tooltip/Tooltip'
import Divider from '@lobehub/ui/es/Divider/index'
import Select from '@lobehub/ui/es/Select/index'
import { Modal } from '@lobehub/ui/es/Modal/index'
import { useState } from 'react'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { useMutation } from '@tanstack/react-query'
import { payrollClient } from '../api/client'
import type { Slip, Version } from '../api/contract'
import {
  Badge,
  Button,
  Department,
  Heading,
  Link,
  Month,
  Table,
} from './components'
import { matching, SearchPanel, type SearchProps } from './employee-search'
import { latest, money, period, revise, statuses, sum } from './model'
import { classes as c } from './styles'
import { useWorkspace } from './context'

export function SlipTable({
  rows,
  version,
  delivery,
  empty,
  showTotal,
}: {
  rows: Slip[]
  version?: ReturnType<typeof latest>
  delivery: boolean
  showTotal?: (total: number) => string
  empty?: string
}) {
  const {
    show,
    state,
    month,
    save,
    notify,
    page,
    noticeStatus,
    noticesReady,
    noticesFailed,
    refreshNotices,
  } = useWorkspace()
  const [recipient, setRecipient] = useState<{
    row: Slip
    user: string
    version: number
    reminder: boolean
    revisionNumber: number
  } | null>(null)
  const [withdrawTarget, setWithdrawTarget] = useState<{
    employeeId: string
    name: string
    month: string
    version: number
  } | null>(null)
  const withdraw = useMutation({
    mutationFn: (input: {
      month: string
      version: number
      employeeId: string
    }) => payrollClient(location.origin).withdraw(input),
    onSuccess: () => notify('工资条已撤回。'),
    onError: (error) => notify(error.message, 'error'),
    onSettled: () => refreshNotices().then(() => {}),
  })
  const push = useMutation({
    mutationFn: (input: {
      month: string
      version: number
      employeeId: string
      reminder: boolean
      expectedUserId: string
    }) => payrollClient(location.origin).push(input),
    onSuccess: ({ status, message }) =>
      notify(
        message,
        status === 'accepted'
          ? 'success'
          : status === 'failed'
            ? 'error'
            : 'warning',
      ),
    onError: (error) => notify(error.message, 'error'),
    onSettled: () => refreshNotices().then(() => {}),
  })
  function sendButton(row: Slip, version: Version, revisionNumber: number) {
    const user = state.employees.find((e) => e.id === row.id)?.dingUserId
    const status = version && noticeStatus(month, version.number, row.id)
    const reminder = status === 'accepted' || status === 'unknown'
    const confirmed = row.status === 'signed' || status === 'confirmed'
    const blocked = !user || !noticesReady || push.isPending || confirmed
    const button = (
      <LobeButton
        htmlType="button"
        type="link"
        disabled={blocked}
        onClick={() => {
          if (user && version)
            setRecipient({
              row,
              user,
              reminder,
              revisionNumber,
              version: version.number,
            })
        }}
      >
        {confirmed
          ? '员工已确认'
          : reminder
            ? '再次提醒'
            : noticesFailed
              ? '通知状态读取失败'
              : status === 'failed'
                ? '重试推送'
                : '钉钉推送'}
      </LobeButton>
    )
    return user || confirmed ? (
      button
    ) : (
      <Tooltip title="该员工未设置钉钉 userId，无法推送钉钉消息">
        <span tabIndex={0}>{button}</span>
      </Tooltip>
    )
  }
  return (
    <>
      <Modal
        footerVariant="borderless"
        open={!!recipient}
        title={recipient?.reminder ? '再次提醒' : '钉钉推送'}
        okText="确认推送"
        cancelText="取消"
        draggable={false}
        maskClosable={false}
        confirmLoading={push.isPending}
        onCancel={() => {
          if (!push.isPending) setRecipient(null)
        }}
        onOk={() => {
          if (!recipient || !version || push.isPending) return
          push.mutate(
            {
              month,
              version: recipient.version,
              employeeId: recipient.row.id,
              expectedUserId: recipient.user,
              reminder: recipient.reminder,
            },
            { onSettled: () => setRecipient(null) },
          )
        }}
      >
        {recipient && (
          <p>
            {recipient.row.name}（{recipient.row.id}，钉钉 {recipient.user}） ·{' '}
            {month}
            {recipient.revisionNumber > 1 &&
              ` 第 ${recipient.revisionNumber} 版`}
          </p>
        )}
        {recipient?.reminder && <p>发送结果待核实时，请先核对员工是否收到。</p>}
      </Modal>
      <Modal
        open={!!withdrawTarget}
        title="撤回工资条"
        okText="确认撤回"
        cancelText="取消"
        footerVariant="borderless"
        draggable={false}
        confirmLoading={withdraw.isPending}
        onCancel={() => {
          if (!withdraw.isPending) setWithdrawTarget(null)
        }}
        onOk={() => {
          if (!withdrawTarget || withdraw.isPending) return
          const { month, version, employeeId } = withdrawTarget
          withdraw.mutate(
            { month, version, employeeId },
            { onSettled: () => setWithdrawTarget(null) },
          )
        }}
      >
        {withdrawTarget && (
          <p>
            确定撤回{withdrawTarget.name}（{withdrawTarget.employeeId}）的
            {period(withdrawTarget.month)}
            工资条吗？撤回后，员工将无法通过原链接查看或确认。
          </p>
        )}
      </Modal>
      <Table
        fillHeight={page !== 'home'}
        size={page === 'home' ? 'small' : 'middle'}
        showTotal={showTotal}
        headers={[
          '员工',
          '工号',
          '部门',
          '应发',
          '应发后扣款',
          '实发',
          { title: '状态', align: 'center' },
          page === 'home'
            ? '操作'
            : { title: '操作', fixed: 'right', align: 'center' },
        ]}
        empty={empty}
        rows={rows.map((row) => {
          const { version: ownVersion, revisionNumber } = version!.entries.get(
            row.id,
          )!
          return [
            row.name,
            row.id,
            delivery ? (
              row.dept
            ) : (
              <Department
                {...row}
                onSave={async (dept) => {
                  if (!(await save(revise(state, month, row.id, { dept }))))
                    return false
                  notify('本月工资条部门已更新。')
                  return true
                }}
              />
            ),
            money(row.gross),
            money(row.withheld),
            money(row.net),
            <Badge key="status" status={row.status} />,
            <div key="actions" className="table-row-actions">
              <Link
                onClick={() =>
                  show({
                    kind: 'slip',
                    version: ownVersion,
                    index: ownVersion.slips.indexOf(row),
                  })
                }
              >
                {page === 'home' ? '查看工资明细' : '工资明细'}
              </Link>
              {page === 'ledger' && (
                <>
                  <Divider orientation="vertical" />
                  <Link
                    onClick={() =>
                      show({
                        kind: 'ledgerForm',
                        month,
                        entry: { row, version: ownVersion.number },
                      })
                    }
                  >
                    编辑
                  </Link>
                </>
              )}
              {page === 'delivery' && delivery && (
                <>
                  <Divider orientation="vertical" />
                  {sendButton(row, ownVersion, revisionNumber)}
                  {row.status !== 'signed' && version && (
                    <>
                      <Divider orientation="vertical" />
                      <LobeButton
                        type="link"
                        disabled={withdraw.isPending}
                        onClick={() =>
                          setWithdrawTarget({
                            name: row.name,
                            month,
                            version: ownVersion.number,
                            employeeId: row.id,
                          })
                        }
                      >
                        撤回
                      </LobeButton>
                    </>
                  )}
                </>
              )}
            </div>,
          ]
        })}
      />
    </>
  )
}
export function Ledger({
  delivery,
  search,
  setSearch,
  filter,
  setFilter,
}: SearchProps & {
  delivery: boolean
  filter: string
  setFilter: (s: string) => void
}) {
  const { state, month, show } = useWorkspace(),
    version = latest(state, month),
    all = version?.slips || []
  const rows =
      delivery && filter ? all.filter((r) => r.status === filter) : all,
    found = matching(rows, search)
  const counts = { draft: 0, sent: 0, signed: 0 }
  for (const row of all) counts[row.status]++
  const stats = delivery
    ? `待发放 ${counts.draft} 人　·　待确认 ${counts.sent} 人　·　已确认 ${counts.signed} 人`
    : version
      ? all.length +
        ' 人　·　应发 ' +
        money(sum(all, 'gross')) +
        '　·　实发 ' +
        money(sum(all, 'net'))
      : period(month)
  const terms = Object.values(search).some((s) => s.trim())
  const count = (total: number) =>
    terms
      ? `找到 ${total} 条工资条，共 ${rows.length} 条`
      : `共 ${total} 条工资条`
  const history = version && version.number > 1 && (
    <Button onClick={() => show({ kind: 'versions' })}>查看历史版本</Button>
  )
  return (
    <>
      <Heading title={delivery ? '工资条' : '月度薪资台账'}>
        <Month />
        {(delivery || version) && <span className={c('muted')}>{stats}</span>}
      </Heading>
      <SearchPanel
        {...{ search, setSearch }}
        scope={delivery ? 'payslip' : 'ledger'}
        extraFilter={
          delivery && (
            <label className="status-filter">
              确认状态
              <Select
                aria-label="确认状态"
                style={{ width: 144 }}
                allowClear
                placeholder="请选择状态"
                value={filter || null}
                onChange={(value) =>
                  setFilter(typeof value === 'string' ? value : '')
                }
                options={Object.entries(statuses).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </label>
          )
        }
        clearExtraFilter={delivery && filter ? () => setFilter('') : undefined}
        action={
          <div className={c('actions')}>
            {history}
            {!delivery && (
              <>
                <Button onClick={() => show({ kind: 'ledgerForm', month })}>
                  新增工资条
                </Button>
                <Button primary onClick={() => show({ kind: 'import' })}>
                  导入工资表
                </Button>
              </>
            )}
          </div>
        }
      >
        <SlipTable
          key={JSON.stringify([month, search, filter])}
          rows={found}
          version={version}
          delivery={delivery}
          showTotal={count}
          empty={
            terms || (delivery && filter)
              ? '没有符合条件的工资条'
              : '当前月份暂无记录'
          }
        />
      </SearchPanel>
    </>
  )
}
