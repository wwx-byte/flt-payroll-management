import { Modal } from '@lobehub/ui/es/Modal/index'
import { useRef, useState } from 'react'
import { payrollClient } from '../api/client'
import { Button, Table } from './components'
import { useWorkspace } from './context'

type Result = {
  id: string
  name: string
  userId?: string
  status: '待保存' | '已更新' | '未变更' | '已跳过' | '未保存'
  error?: string
}

export function EmployeeUserIdSync() {
  const { state, save } = useWorkspace()
  const [results, setResults] = useState<Result[] | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  async function sync() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setResults([])
    const next = structuredClone(state)
    const records: Result[] = []
    const client = payrollClient(location.origin)
    try {
      for (const employee of next.employees) {
        const result: Result = {
          id: employee.id,
          name: employee.name,
          userId: employee.dingUserId,
          status: '已跳过',
        }
        try {
          const { userId } = await client.findDingUser({
            name: employee.name,
            employeeId: employee.id,
          })
          if (
            next.employees.some(
              (other) =>
                other.id !== employee.id && other.dingUserId === userId,
            )
          )
            throw Error('匹配到的 userId 已绑定其他员工。')
          result.userId = userId
          result.status = employee.dingUserId === userId ? '未变更' : '待保存'
          employee.dingUserId = userId
        } catch (error) {
          result.error =
            error instanceof Error
              ? error.message
              : '获取 userId 失败，请重试。'
        }
        records.push(result)
        setResults([...records])
      }
      const saved =
        !records.some((r) => r.status === '待保存') || (await save(next))
      setResults(
        records.map((r) =>
          r.status === '待保存'
            ? {
                ...r,
                status: saved ? '已更新' : '未保存',
                error: saved ? undefined : '保存失败，请刷新后重试。',
              }
            : r,
        ),
      )
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        disabled={busy || !state.employees.length}
        onClick={() => void sync()}
      >
        同步 userId
      </Button>
      {results && (
        <Modal
          open
          title={busy ? '正在同步 userId' : 'userId 同步结果'}
          closable={!busy}
          maskClosable={false}
          onCancel={() => {
            if (!running.current) setResults(null)
          }}
          footer={
            <Button disabled={busy} onClick={() => setResults(null)}>
              完成
            </Button>
          }
          width={820}
        >
          <p role="status">
            {busy
              ? `已处理 ${results.length} / ${state.employees.length} 人`
              : ['已更新', '未变更', '已跳过', '未保存']
                  .map(
                    (status) =>
                      `${status} ${results.filter((r) => r.status === status).length} 人`,
                  )
                  .join('，')}
          </p>
          <Table
            headers={['姓名', '工号', 'userId', '结果']}
            rows={results.map((r) => [
              r.name,
              r.id,
              r.userId || '—',
              r.status + (r.error ? '：' + r.error : ''),
            ])}
            empty="正在查询"
          />
        </Modal>
      )}
    </>
  )
}
