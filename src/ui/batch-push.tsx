import { Modal } from '@lobehub/ui/es/Modal/index'
import { useRef, useState } from 'react'
import { payrollClient } from '../api/client'
import type { Slip } from '../api/contract'
import { Button } from './components'
import { useWorkspace } from './context'
import type { latest } from './model'

type Recipient = {
  employeeId: string
  name: string
  expectedUserId: string
  version: number
  revisionNumber: number
}

export function usePushSelection(
  rows: Slip[],
  version: ReturnType<typeof latest>,
) {
  const { month, state, noticesReady, noticeFor } = useWorkspace()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const users = new Map(
    state.employees.map((employee) => [employee.id, employee.dingUserId]),
  )
  const eligible = rows.flatMap((row) => {
    const entry = version?.entries.get(row.id)
    const user = users.get(row.id)
    if (!entry || !user || row.status !== 'draft') return []
    const status = noticeFor(month, entry.version.number, row.id)?.status
    if (status && !['generated', 'withdrawn', 'failed'].includes(status))
      return []
    return [
      {
        employeeId: row.id,
        name: row.name,
        expectedUserId: user,
        version: entry.version.number,
        revisionNumber: entry.revisionNumber,
      },
    ]
  })
  const key = (r: Recipient) =>
    JSON.stringify([month, r.employeeId, r.version, r.expectedUserId])
  const byId = new Map(eligible.map((r) => [r.employeeId, key(r)]))
  const chosen = eligible.filter((r) => selected.has(key(r)))
  const clear = () => setSelected(new Set())
  return {
    chosen,
    clear,
    header: (
      <input
        type="checkbox"
        aria-label="全选当前筛选结果中可推送的工资条"
        disabled={!noticesReady || !eligible.length}
        checked={chosen.length > 0 && chosen.length === eligible.length}
        ref={(node) => {
          if (node)
            node.indeterminate =
              chosen.length > 0 && chosen.length < eligible.length
        }}
        onChange={(e) =>
          setSelected(new Set(e.target.checked ? byId.values() : []))
        }
      />
    ),
    cell(row: Slip) {
      const id = byId.get(row.id)
      return (
        <input
          key="select"
          type="checkbox"
          aria-label={'选择工资条 ' + row.id}
          checked={!!id && selected.has(id)}
          disabled={!noticesReady || !id}
          onChange={(e) => {
            if (!id) return
            const checked = e.target.checked
            setSelected((prev) => {
              const next = new Set(prev)
              if (checked) next.add(id)
              else next.delete(id)
              return next
            })
          }}
        />
      )
    },
  }
}

export function BatchPush({
  selection,
}: {
  selection: ReturnType<typeof usePushSelection>
}) {
  const { month, noticesReady, refreshNotices } = useWorkspace()
  const [recipients, setRecipients] = useState<Recipient[] | null>(null)
  const [results, setResults] = useState<Map<string, string> | null>(null)
  const [sending, setSending] = useState(false)
  const running = useRef(false)
  async function send() {
    if (running.current || results || !recipients?.length || !noticesReady)
      return
    running.current = true
    setSending(true)
    setResults(new Map())
    const client = payrollClient(location.origin)
    try {
      for (const { employeeId, expectedUserId, version } of recipients) {
        let message: string
        try {
          const result = await client.push({
            month,
            employeeId,
            expectedUserId,
            version,
            reminder: false,
          })
          message = result.message
        } catch (error) {
          message =
            error instanceof Error
              ? error.message
              : '推送结果待核实，请刷新后查看。'
        }
        setResults((previous) => new Map(previous).set(employeeId, message))
      }
    } finally {
      selection.clear()
      try {
        await refreshNotices()
      } finally {
        running.current = false
        setSending(false)
      }
    }
  }

  return (
    <>
      <Button
        primary
        disabled={!noticesReady || !selection.chosen.length}
        onClick={() => {
          setRecipients(selection.chosen)
          setResults(null)
        }}
      >
        批量推送
      </Button>
      {recipients && (
        <Modal
          open
          title={month + ' 工资条批量推送'}
          onCancel={() => {
            if (!running.current) setRecipients(null)
          }}
          maskClosable={false}
          footer={
            results ? (
              <Button disabled={sending} onClick={() => setRecipients(null)}>
                完成
              </Button>
            ) : (
              <Button
                primary
                disabled={!recipients?.length || !noticesReady}
                onClick={() => void send()}
              >
                确认推送（{recipients.length} 人）
              </Button>
            )
          }
        >
          {results && (
            <p role="status">
              已处理 {results.size} / {recipients.length} 人
            </p>
          )}
          <ul className="batch-push-list">
            {recipients.map((r) => (
              <li key={r.employeeId}>
                {r.name}（{r.employeeId}，钉钉 {r.expectedUserId}） · 第{' '}
                {r.revisionNumber} 版
                {results && (
                  <div>{results.get(r.employeeId) ?? '等待结果'}</div>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  )
}
