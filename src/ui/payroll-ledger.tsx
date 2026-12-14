import Tooltip from '@lobehub/ui/es/Tooltip/Tooltip'
import Divider from '@lobehub/ui/es/Divider/index'
import Select from '@lobehub/ui/es/Select/index'
import { Modal } from '@lobehub/ui/es/Modal/index'
import { useState } from 'react'
import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { useMutation } from '@tanstack/react-query'
import { payrollClient } from '../api/client'
import type { Slip, Version } from '../api/contract'
import { Badge, Button, Heading, Link, Month, Table } from './components'
import { BatchPush, usePushSelection } from './batch-push'
import { matching, SearchPanel, type SearchProps } from './employee-search'
import { latest, money, period, statuses, sum } from './model'
import { classes as c } from './styles'
import { useWorkspace } from './context'

export function SlipTable({
  rows,
  version,
  empty,
  selection,
  showTotal,
}: {
  selection?: ReturnType<typeof usePushSelection>
  rows: Slip[]
  version?: ReturnType<typeof latest>
  showTotal?: (total: number) => string
  empty?: string
}) {
  const {
    show,
    state,
    month,
    notify,
    page,
    noticeFor,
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
  async function copyAddress(address: string) {
    let copied = false
    try {
      await navigator.clipboard.writeText(address)
      copied = true
    } catch {
      // LAN HTTP pages may not expose the Clipboard API.
      const input = document.createElement('textarea')
      input.value = address
      input.readOnly = true
      input.style.position = 'fixed'
      input.style.opacity = '0'
      const focused = document.activeElement
      document.body.append(input)
      try {
        input.focus({ preventScroll: true })
        input.select()
        copied = document.execCommand('copy')
      } catch {
        copied = false
      } finally {
        input.remove()
        if (focused instanceof HTMLElement)
          focused.focus({ preventScroll: true })
      }
    }
    notify(
      copied
        ? '工资条地址已复制。'
        : '复制失败，请检查浏览器剪贴板权限后重试。',
      copied ? 'success' : 'error',
    )
  }
  function sendButton(row: Slip, version: Version, revisionNumber: number) {
    const user = state.employees.find((e) => e.id === row.id)?.dingUserId
    const status = version && noticeFor(month, version.number, row.id)?.status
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
        钉钉推送
      </LobeButton>
    )
    const tip = confirmed
      ? '员工已确认'
      : !user
        ? '该员工未设置钉钉 userId，无法推送钉钉消息'
        : noticesFailed
          ? '通知状态读取失败'
          : undefined
    return !tip ? (
      button
    ) : (
      <Tooltip title={tip}>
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
          ...(selection
            ? [{ title: selection.header, align: 'center' as const }]
            : []),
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
          const notice = noticeFor(month, ownVersion.number, row.id)
          const canWithdraw =
            row.status === 'sent' &&
            noticesReady &&
            notice?.receiptUrl &&
            notice.status !== 'confirmed'
          return [
            ...(selection ? [selection.cell(row)] : []),
            row.name,
            row.id,
            row.dept,
            money(row.gross),
            money(row.withheld),
            money(row.net),
            <div key="status">
              <Badge status={row.status} />
              {notice?.todoError && (
                <div>
                  <Tooltip title={notice.todoError}>
                    <span
                      role="status"
                      tabIndex={0}
                      aria-description={notice.todoError}
                    >
                      待办同步失败
                    </span>
                  </Tooltip>
                </div>
              )}
            </div>,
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
                {page === 'home' ? '查看工资明细' : '详情'}
              </Link>
              {page === 'delivery' && (
                <>
                  <Divider orientation="vertical" />
                  {sendButton(row, ownVersion, revisionNumber)}
                  {noticesReady && notice?.receiptUrl && (
                    <>
                      <Divider orientation="vertical" />
                      <LobeButton
                        type="link"
                        onClick={() => void copyAddress(notice.receiptUrl!)}
                      >
                        复制地址
                      </LobeButton>
                    </>
                  )}
                  {canWithdraw && (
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
                  {revisionNumber > 1 && (
                    <>
                      <Divider orientation="vertical" />
                      <Link
                        onClick={() =>
                          show({ kind: 'slipHistory', id: row.id })
                        }
                      >
                        历史版本
                      </Link>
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
function LedgerTable({
  rows,
  version,
  empty,
  showTotal,
}: {
  rows: Slip[]
  version: ReturnType<typeof latest>
  empty: string
  showTotal: (total: number) => string
}) {
  const { month, show } = useWorkspace()
  return (
    <Table
      fillHeight
      headers={[
        '员工',
        '工号',
        '部门',
        '应发',
        '应发后扣款',
        '实发',
        { title: '操作', fixed: 'right', align: 'center' },
      ]}
      empty={empty}
      showTotal={showTotal}
      rows={rows.map((row) => {
        const { version: ownVersion, revisionNumber } = version!.entries.get(
          row.id,
        )!
        return [
          row.name,
          row.id,
          row.dept,
          money(row.gross),
          money(row.withheld),
          money(row.net),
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
              详情
            </Link>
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
            {revisionNumber > 1 && (
              <>
                <Divider orientation="vertical" />
                <Link onClick={() => show({ kind: 'slipHistory', id: row.id })}>
                  历史版本
                </Link>
              </>
            )}
          </div>,
        ]
      })}
    />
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
  const { state, month, show } = useWorkspace()
  const version = latest(state, month)
  const all = version?.slips ?? []
  const List = delivery ? SlipTable : LedgerTable
  const rows =
      delivery && filter ? all.filter((r) => r.status === filter) : all,
    found = matching(rows, search)
  const selection = usePushSelection(delivery ? found : [], version)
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
      ? `找到 ${total} 条${delivery ? '工资条' : '薪资记录'}，共 ${rows.length} 条`
      : `共 ${total} 条${delivery ? '工资条' : '薪资记录'}`
  return (
    <>
      <Heading title={delivery ? '工资条' : '薪资台账'}>
        <Month />
        {(delivery || version) && <span className={c('muted')}>{stats}</span>}
      </Heading>
      <SearchPanel
        search={search}
        setSearch={(next) => {
          selection.clear()
          setSearch(next)
        }}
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
                onChange={(value) => {
                  selection.clear()
                  setFilter(typeof value === 'string' ? value : '')
                }}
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
          delivery ? (
            <BatchPush key={month} selection={selection} />
          ) : (
            <div className={c('actions')}>
              <Button onClick={() => show({ kind: 'ledgerForm', month })}>
                新增薪资记录
              </Button>
              <Button primary onClick={() => show({ kind: 'import' })}>
                导入工资表
              </Button>
            </div>
          )
        }
      >
        <List
          selection={delivery ? selection : undefined}
          key={JSON.stringify([month, search, filter])}
          rows={found}
          version={version}
          showTotal={count}
          empty={
            terms || (delivery && filter)
              ? '没有符合条件的工资条'
              : delivery
                ? '本月暂无工资条'
                : '当前月份暂无记录'
          }
        />
      </SearchPanel>
    </>
  )
}
