import { dingUserId } from '../api/contract.ts'
import { slipTitle } from '../api/receipt-message.ts'
import { appToken } from './ding-notice.ts'
import { receiptAddress } from './receipt-url.ts'
import { database } from './store.ts'

class TodoFailure extends Error {
  readonly missing: boolean
  constructor(message: string, missing = false) {
    super(message)
    this.missing = missing
  }
}

async function request(path: string, method = 'GET', body?: object) {
  const token = await appToken()
  let response: Response
  try {
    response = await fetch('https://api.dingtalk.com/v1.0/todo/users/' + path, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-acs-dingtalk-access-token': token,
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new TodoFailure('无法连接钉钉待办接口，将自动重试。')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const missing =
      response.status === 404 ||
      (typeof data?.code === 'string' &&
        data.code.startsWith('todo.task') &&
        data.message === 'task not exist')
    const code =
      typeof data?.code === 'string' && /^[\w.-]{1,100}$/.test(data.code)
        ? '，' + data.code
        : ''
    throw new TodoFailure(
      `钉钉待办接口失败（HTTP ${response.status}${code}），请检查待办读写权限、发起人及应用可见范围。`,
      missing,
    )
  }
  return data
}

async function unionId(userId: string) {
  if (!dingUserId.safeParse(userId).success)
    throw new TodoFailure('待办发起人或员工 user_id 无效。')
  const token = await appToken()
  const response = await fetch(
    'https://oapi.dingtalk.com/topapi/v2/user/get?access_token=' +
      encodeURIComponent(token),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userid: userId }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    },
  )
  const data = await response.json()
  if (
    !response.ok ||
    data?.errcode !== 0 ||
    data.result?.userid !== userId ||
    typeof data.result?.unionid !== 'string' ||
    !data.result.unionid.trim()
  )
    throw new TodoFailure(
      '获取待办用户 unionId 失败，请检查成员信息读权限、user_id 和通讯录可见范围。',
    )
  return data.result.unionid as string
}

function taskId(data: unknown) {
  const id =
    data && typeof data === 'object' && 'id' in data ? data.id : undefined
  if (typeof id !== 'string' || !id.trim() || id.length > 256)
    throw new TodoFailure('钉钉待办返回了无效数据，将自动核对后重试。')
  return id
}

function readJob(id: number) {
  return database()
    .prepare('SELECT * FROM ding_todo_state WHERE payslip_id=?')
    .get(id)!
}

async function syncJob(id: number) {
  const db = database()
  let row = readJob(id)
  if (!row.task_id) {
    if (row.attempted) {
      // A timed-out create may already exist: recover it before any new create or cleanup.
      try {
        const recovered = await request(
          `${encodeURIComponent(String(row.creator_union_id))}/tasks/sources/${encodeURIComponent('payroll-' + row.receiptId)}`,
        )
        const remoteId = taskId(recovered)
        db.prepare('UPDATE ding_todo SET task_id=? WHERE payslip_id=?').run(
          remoteId,
          id,
        )
      } catch (error) {
        if (!(error instanceof TodoFailure && error.missing)) throw error
      }
    }
    row = readJob(id)
    if (!row.task_id && row.desired !== 'open') {
      db.prepare(
        'UPDATE ding_todo SET state=?,error=NULL,attempts=0,next_attempt=0 WHERE payslip_id=?',
      ).run(row.desired, id)
      return
    }
    if (!row.task_id) {
      const creator = row.creator_union_id
        ? String(row.creator_union_id)
        : await unionId(String(row.creator_user_id))
      const executor = row.executor_union_id
        ? String(row.executor_union_id)
        : await unionId(String(row.recipient))
      const address = receiptAddress(String(row.receiptId), row.receiptUrl)
      if (
        typeof address !== 'string' ||
        !URL.canParse(address) ||
        !['http:', 'https:'].includes(new URL(address).protocol) ||
        new URL(address).username ||
        new URL(address).password
      )
        throw new TodoFailure('待办缺少有效的工资条公网地址。')
      db.prepare(
        'UPDATE ding_todo SET creator_union_id=?,executor_union_id=? WHERE payslip_id=?',
      ).run(creator, executor, id)
      // Recheck after directory lookups: a signature, withdrawal or correction may have arrived.
      if (readJob(id).desired !== 'open') return syncJob(id)
      db.prepare('UPDATE ding_todo SET attempted=1 WHERE payslip_id=?').run(id)
      const created = await request(
        `${encodeURIComponent(creator)}/tasks?operatorId=${encodeURIComponent(creator)}`,
        'POST',
        {
          creatorId: creator,
          executorIds: [executor],
          sourceId: 'payroll-' + row.receiptId,
          subject: '请确认' + slipTitle(String(row.month)),
          description: '请核对工资条并提交手写签名。',
          detailUrl: { appUrl: address, pcUrl: address },
          isOnlyShowExecutor: true,
        },
      )
      db.prepare(
        "UPDATE ding_todo SET task_id=?,state='open' WHERE payslip_id=?",
      ).run(taskId(created), id)
    }
  }
  // Re-read after remote calls so concurrent confirmation/withdrawal is not overwritten.
  for (let step = 0; step < 2; step++) {
    row = readJob(id)
    if (row.desired === 'open') {
      if (row.state === 'deleted')
        throw new TodoFailure(
          '旧待办已删除，请撤回工资条后重新推送以创建新待办。',
        )
      db.prepare(
        "UPDATE ding_todo SET state='open',error=NULL,attempts=0,next_attempt=0 WHERE payslip_id=?",
      ).run(id)
      return
    }
    const path = `${encodeURIComponent(String(row.creator_union_id))}/tasks/${encodeURIComponent(String(row.task_id))}?operatorId=${encodeURIComponent(String(row.creator_union_id))}`
    if (row.state !== row.desired) {
      try {
        const result = await request(
          path,
          row.desired === 'deleted' ? 'DELETE' : 'PUT',
          row.desired === 'done' ? { done: true } : undefined,
        )
        if (result?.result !== true)
          throw new TodoFailure('钉钉未确认待办状态更新，将自动重试。')
      } catch (error) {
        if (!(error instanceof TodoFailure && error.missing)) throw error
      }
      db.prepare(
        'UPDATE ding_todo SET state=?,error=NULL,attempts=0,next_attempt=0 WHERE payslip_id=?',
      ).run(row.desired, id)
    }
  }
}

let running: Promise<void> | undefined
export function syncDingTodos() {
  if (running) return running
  running = reconcile().finally(() => {
    running = undefined
  })
  return running
}

async function reconcile() {
  const db = database()
  const creator = process.env.DINGTALK_TODO_CREATOR_USER_ID?.trim()
  const now = Date.now()
  if (creator) {
    db.prepare(`UPDATE ding_todo SET creator_user_id=?,creator_union_id=NULL,next_attempt=0
      WHERE attempted=0 AND task_id IS NULL AND creator_user_id<>?`).run(
      creator,
      creator,
    )
    db.prepare(`INSERT OR IGNORE INTO ding_todo(payslip_id,creator_user_id)
      SELECT p.payslip_id,? FROM payslip p JOIN current_payroll_revision r USING(revision_id)
      JOIN payroll_entry e USING(entry_id) JOIN employee u USING(employee_key)
      WHERE p.active=1 AND p.status IN ('accepted','unknown') AND p.receiptId IS NOT NULL
      AND p.sendingUntil<=? AND u.ding_user_id=p.recipient AND r.status!='signed'
      AND NOT EXISTS(SELECT 1 FROM payslip_receipt c WHERE c.payslip_id=p.payslip_id)`).run(
      creator,
      now,
    )
  }
  db.prepare(`UPDATE ding_todo SET error=NULL,attempts=0,next_attempt=0
    WHERE error IS NOT NULL AND payslip_id IN
      (SELECT payslip_id FROM ding_todo_state WHERE state=desired)`).run()
  const jobs = db
    .prepare(`SELECT payslip_id FROM ding_todo_state
    WHERE state<>desired AND (next_attempt<=? OR target<>desired) AND lease_until<=? AND sendingUntil<=? AND (desired<>'open' OR ?=1)
    ORDER BY (desired<>'open') DESC,next_attempt,payslip_id LIMIT 20`)
    .all(now, now, now, Number(Boolean(creator)))
  for (const job of jobs) {
    const id = Number(job.payslip_id)
    const lease = Date.now() + 120000
    if (
      !db
        .prepare(
          'UPDATE ding_todo SET lease_until=?,target=(SELECT desired FROM ding_todo_state WHERE payslip_id=?) WHERE payslip_id=? AND lease_until<=?',
        )
        .run(lease, id, id, Date.now()).changes
    )
      continue
    try {
      await syncJob(id)
    } catch (error) {
      const message =
        error instanceof TodoFailure
          ? error.message
          : '待办同步失败，请检查钉钉配置和网络，将自动重试。'
      db.prepare(
        'UPDATE ding_todo SET error=?,attempts=attempts+1,next_attempt=? WHERE payslip_id=?',
      ).run(
        message,
        Date.now() +
          Math.min(
            600000,
            30000 * 2 ** Math.min(Number(readJob(id).attempts), 5),
          ),
        id,
      )
      console.warn('[ding-todo]', message)
    } finally {
      db.prepare(
        'UPDATE ding_todo SET lease_until=0 WHERE payslip_id=? AND lease_until=?',
      ).run(id, lease)
    }
  }
}

let timer: ReturnType<typeof setInterval> | undefined
export function wakeDingTodos() {
  if (timer)
    void syncDingTodos().catch(() =>
      console.warn('[ding-todo] 待办同步暂不可用，稍后自动重试。'),
    )
}
export function startDingTodoSync() {
  if (timer) return
  timer = setInterval(wakeDingTodos, 30000)
  timer.unref()
  wakeDingTodos()
}
