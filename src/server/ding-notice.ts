import { currentSlips } from '../api/slip-versions.ts'
import { randomUUID } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import { database, readState } from './store.ts'

let token: { value: string; until: number } | undefined
class UpstreamHttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super()
    this.status = status
  }
}
async function post(url: string, body: object) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
  if (!response.ok) throw new UpstreamHttpError(response.status)
  return response.json()
}
export async function appToken() {
  const { DINGTALK_APP_KEY: appKey, DINGTALK_APP_SECRET: appSecret } =
    process.env
  if (!token || token.until <= Date.now()) {
    if (!appKey?.trim() || !appSecret?.trim())
      throw new ORPCError('SERVICE_UNAVAILABLE', {
        message: '缺少钉钉 AppKey 或 AppSecret，请管理员检查配置并重启服务。',
      })
    try {
      const data = await post(
        'https://api.dingtalk.com/v1.0/oauth2/accessToken',
        { appKey, appSecret },
      )
      if (typeof data?.accessToken !== 'string' || !data.accessToken)
        throw new SyntaxError()
      token = {
        value: data.accessToken,
        until: Date.now() + Math.max(0, Number(data.expireIn) - 120) * 1000,
      }
    } catch (error) {
      let message = '服务器无法连接钉钉凭证接口，请检查出站网络。'
      if (error instanceof UpstreamHttpError)
        message = `钉钉凭证接口返回 HTTP ${error.status}，请管理员核对应用配置。`
      else if (error instanceof SyntaxError)
        message = '钉钉凭证接口返回了无效数据，请联系管理员。'
      else if (error instanceof Error && error.name === 'TimeoutError')
        message = '获取钉钉应用凭证超时，请稍后重试。'
      throw new ORPCError('SERVICE_UNAVAILABLE', { message })
    }
  }
  return token.value
}
export async function pushNotice(input: {
  month: string
  version: number
  employeeId: string
  reminder?: boolean
  expectedUserId: string
}) {
  const { month, version, employeeId, expectedUserId } = input
  const {
    DINGTALK_APP_KEY: appKey,
    DINGTALK_APP_SECRET: appSecret,
    DINGTALK_AGENT_ID: agent,
  } = process.env
  if (
    !appKey ||
    !appSecret ||
    !agent ||
    !/^\d+$/.test(agent) ||
    !Number.isSafeInteger(Number(agent)) ||
    Number(agent) < 1
  )
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: '请先配置钉钉应用凭据和 AgentId，并重启服务。',
    })
  const origin = process.env.PAYROLL_PUBLIC_ORIGIN
  if (
    !origin ||
    !URL.canParse(origin) ||
    !['http:', 'https:'].includes(new URL(origin).protocol) ||
    new URL(origin).origin !== origin ||
    !process.env.DINGTALK_CORP_ID
  )
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: '请配置企业 CorpId 和员工可访问的 HTTP 或 HTTPS 确认页地址。',
    })
  const accessToken = await appToken()
  const db = database(),
    key = [month, version, employeeId]
  // Reserve before sending: a timeout or crash can occur after DingTalk accepted the request.
  const receiptId = randomUUID()
  const now = Date.now(),
    lease = now + 60000
  let receiptUrl = origin + '/receipt/' + receiptId
  db.exec('BEGIN IMMEDIATE')
  try {
    const { state } = readState()
    const employee = state.employees.find((e) => e.id === employeeId)
    const entry = currentSlips(
      state.batches.find((b) => b.month === month),
    ).get(employeeId)
    if (
      !employee ||
      employee.dingUserId !== expectedUserId ||
      entry?.version.number !== version
    )
      throw new ORPCError('CONFLICT', {
        message: '收件人或工资条版本已变化，请刷新核对。',
      })
    if (entry.row.status === 'signed')
      throw new ORPCError('CONFLICT', {
        message: '工资条已确认，无法再次提醒或推送。',
      })
    if (input.reminder) {
      const prior = db
        .prepare(`UPDATE ding_notice SET sendingUntil=?, receiptUrl=COALESCE(receiptUrl, ? || '/receipt/' || receiptId)
      WHERE month=? AND version=? AND employeeId=? AND recipient=? AND confirmedAt IS NULL AND receiptId IS NOT NULL
      AND status IN ('accepted','unknown') AND sendingUntil<=? RETURNING receiptUrl`)
        .get(lease, origin, ...key, expectedUserId, now)
      if (!prior)
        throw new ORPCError('CONFLICT', {
          message: '无法再次提醒：请刷新核对确认状态、收件人或正在发送的通知。',
        })
      receiptUrl = String(prior.receiptUrl)
    } else {
      const reserved = db
        .prepare(`INSERT INTO ding_notice(month,version,employeeId,recipient,status,receiptId,receiptUrl,sendingUntil)
      VALUES(?,?,?,?,'unknown',?,?,?) ON CONFLICT(month,version,employeeId) DO UPDATE SET recipient=excluded.recipient,
      receiptId=excluded.receiptId,receiptUrl=excluded.receiptUrl,sendingUntil=excluded.sendingUntil,status='unknown'
      WHERE ding_notice.confirmedAt IS NULL AND ding_notice.status IN ('failed','legacy','withdrawn')`)
        .run(...key, expectedUserId, receiptId, receiptUrl, lease)
      if (!reserved.changes)
        throw new ORPCError('CONFLICT', {
          message: '该通知已提交，请刷新后查看。',
        })
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const [year, monthNumber] = month.split('-').map(Number)
  let status = 'unknown',
    task = null
  try {
    const data = await post(
      'https://oapi.dingtalk.com/topapi/message/corpconversation/asyncsend_v2?access_token=' +
        encodeURIComponent(accessToken),
      {
        agent_id: Number(agent),
        userid_list: expectedUserId,
        to_all_user: false,
        msg: {
          msgtype: 'action_card',
          action_card: {
            title: `${year}年${monthNumber}月工资条`,
            single_title: '查看并确认',
            single_url: receiptUrl,
            markdown: `您 ${year} 年 ${monthNumber} 月的工资条已发放，请核对并确认。`,
          },
        },
      },
    )
    if (data.errcode === 0 && data.task_id != null) {
      status = 'accepted'
      task = String(data.task_id)
    } else if (typeof data.errcode === 'number' && data.errcode !== 0) {
      status = 'failed'
      if (data.errcode === 40014 || data.errcode === 42001) token = undefined
    }
  } catch {
    /* Keep uncertain sends blocked until verified. */
  }
  if (input.reminder && status !== 'accepted') {
    // A rejected reminder must not invalidate the employee's earlier card.
    db.prepare(
      'UPDATE ding_notice SET sendingUntil=0 WHERE month=? AND version=? AND employeeId=? AND sendingUntil=? AND receiptUrl=?',
    ).run(...key, lease, receiptUrl)
  } else {
    db.prepare(
      'UPDATE ding_notice SET status=?,task=?,sendingUntil=0 WHERE month=? AND version=? AND employeeId=? AND sendingUntil=? AND receiptUrl=?',
    ).run(status, task, ...key, lease, receiptUrl)
  }
  return { status }
}
