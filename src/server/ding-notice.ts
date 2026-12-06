import { randomUUID } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  database,
  currentPayrollRevision,
  readNoticeTemplate,
} from './store.ts'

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
const deliveryReasons: Record<string, string> = {
  '143103': '该应用每分钟发送人次已达上限。',
  '143104': '企业每分钟发送人次已达上限。',
  '143105': '该应用今天向此员工发送的通知已达上限。',
  '143106': '今天已向该员工发送过相同内容，请查看原工作通知。',
  '1430002': '消息内容未通过钉钉审核。',
  '1430004': '收件人受钉钉高管保护。',
}
function failure(reason: string, code?: number | string) {
  console.warn(
    '[ding-notice]',
    new Date().toISOString(),
    JSON.stringify({ reason, code }),
  )
  return {
    code: code == null ? undefined : String(code),
    status: 'failed',
    message: code === undefined ? reason : reason + '（' + code + '）',
  }
}

async function deliveryResult(
  accessToken: string,
  agent: number,
  task: number | string,
  recipient: string,
) {
  for (const delay of [0, 500, 1500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    const data = await post(
      'https://oapi.dingtalk.com/topapi/message/corpconversation/getsendresult?access_token=' +
        encodeURIComponent(accessToken),
      { agent_id: agent, task_id: task },
    )
    if (data?.errcode !== 0) {
      console.warn('[ding-notice] 发送结果查询失败', {
        code: Number(data?.errcode),
      })
      break
    }
    const result = data.send_result
    const blocked = result?.forbidden_list?.find(
      (item: { userid?: string }) => item?.userid === recipient,
    )
    if (blocked || result?.forbidden_user_id_list?.includes(recipient)) {
      const code = /^\d{1,12}$/.test(String(blocked?.code))
        ? String(blocked.code)
        : undefined
      return failure(
        (code && deliveryReasons[code]) || '钉钉限制了本次工作通知。',
        code,
      )
    }
    if (result?.invalid_user_id_list?.includes(recipient))
      return failure('钉钉收件人无效，请核对员工绑定的 userId。')
    if (result?.failed_user_id_list?.includes(recipient))
      return failure('钉钉报告该员工的工作通知发送失败。')
    if (
      result?.read_user_id_list?.includes(recipient) ||
      result?.unread_user_id_list?.includes(recipient)
    )
      return { status: 'accepted', message: '工作通知已送达。' }
  }
  return { status: 'unknown', message: '钉钉已受理，暂未查到最终发送结果。' }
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
  const db = database(),
    key = [month, version, employeeId]
  // Reserve before sending: a timeout or crash can occur after DingTalk accepted the request.
  const receiptId = randomUUID()
  const now = Date.now(),
    lease = now + 60000
  let attemptId: number | bigint
  let publicationId: number | bigint
  let receiptUrl = origin + '/receipt/' + receiptId
  db.exec('BEGIN IMMEDIATE')
  try {
    const entry = currentPayrollRevision(month, employeeId)
    if (entry?.version !== version)
      throw new ORPCError('CONFLICT', {
        message: '工资条版本已变化，请刷新核对。',
      })
    const employee = db
      .prepare('SELECT ding_user_id FROM employee WHERE number=?')
      .get(employeeId)
    if (employee?.ding_user_id !== expectedUserId)
      throw new ORPCError('CONFLICT', {
        message: '收件人或工资条版本已变化，请刷新核对。',
      })
    if (entry.status === 'signed')
      throw new ORPCError('CONFLICT', {
        message: '工资条已确认，无法再次提醒或推送。',
      })
    if (input.reminder) {
      const day = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
      }).format(now)
      const existing = db
        .prepare(
          'SELECT reminderDay FROM ding_notice WHERE month=? AND version=? AND employeeId=? AND recipient=?',
        )
        .get(...key, expectedUserId)
      if (existing?.reminderDay === day)
        throw new ORPCError('CONFLICT', {
          message: '今天已提交过签收提醒，请明天再试。',
        })
      const prior = db
        .prepare(`UPDATE payslip SET sendingUntil=?, reminderDay=?, receiptUrl=COALESCE(receiptUrl, ? || '/receipt/' || receiptId)
      WHERE active=1 AND month=? AND version=? AND employeeId=? AND recipient=? AND receiptId IS NOT NULL
      AND status IN ('accepted','unknown') AND sendingUntil<=? RETURNING payslip_id,receiptUrl`)
        .get(lease, day, origin, ...key, expectedUserId, now)
      if (!prior)
        throw new ORPCError('CONFLICT', {
          message: '无法再次提醒：请刷新核对确认状态、收件人或正在发送的通知。',
        })
      publicationId = Number(prior.payslip_id)
      receiptUrl = String(prior.receiptUrl)
    } else {
      const prior = db
        .prepare(
          'SELECT * FROM payslip WHERE month=? AND version=? AND employeeId=? AND active=1',
        )
        .get(...key)
      if (
        prior &&
        !['generated', 'failed', 'withdrawn', 'legacy'].includes(
          String(prior.status),
        )
      )
        throw new ORPCError('CONFLICT', {
          message: '该通知已提交，请刷新后查看。',
        })
      if (prior?.status === 'generated') {
        publicationId = Number(prior.payslip_id)
        db.prepare(
          "UPDATE payslip SET status='unknown',recipient=?,receiptId=?,receiptUrl=?,published_at=CURRENT_TIMESTAMP,sendingUntil=? WHERE payslip_id=?",
        ).run(expectedUserId, receiptId, receiptUrl, lease, publicationId)
        db.prepare(
          "UPDATE payroll_revision SET status='sent' WHERE revision_id=? AND status='draft'",
        ).run(prior.revision_id)
        db.exec('UPDATE payroll_meta SET rev=rev+1 WHERE id=1')
      } else if (
        prior?.status === 'failed' &&
        prior.recipient === expectedUserId &&
        prior.receiptId
      ) {
        publicationId = Number(prior.payslip_id)
        receiptUrl = String(
          prior.receiptUrl || origin + '/receipt/' + prior.receiptId,
        )
        db.prepare(
          "UPDATE payslip SET status='unknown',sendingUntil=?,receiptUrl=? WHERE payslip_id=?",
        ).run(lease, receiptUrl, publicationId)
      } else {
        if (prior)
          db.prepare(
            "UPDATE payslip SET active=0,status='withdrawn',withdrawn_at=COALESCE(withdrawn_at,CURRENT_TIMESTAMP) WHERE payslip_id=?",
          ).run(prior.payslip_id)
        const publication = db
          .prepare(`INSERT INTO payslip(revision_id,month,version,employeeId,recipient,status,receiptId,receiptUrl,sendingUntil,published_at)
          SELECT revision_id,month,batch_number,employee_number,?,'unknown',?,?,?,CURRENT_TIMESTAMP FROM payroll_revision
          WHERE month=? AND batch_number=? AND employee_number=?`)
          .run(expectedUserId, receiptId, receiptUrl, lease, ...key)
        if (!publication.changes)
          throw new ORPCError('CONFLICT', {
            message: '工资条版本已变更，请刷新核对。',
          })
        publicationId = publication.lastInsertRowid
      }
    }
    attemptId = db
      .prepare(
        "INSERT INTO delivery_attempt(payslip_id,kind,recipient,status,started_at) VALUES(?,?,?,'unknown',CURRENT_TIMESTAMP)",
      )
      .run(
        publicationId,
        input.reminder ? 'reminder' : 'send',
        expectedUserId,
      ).lastInsertRowid
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const [year, monthNumber] = month.split('-').map(Number)
  let message = '发送结果待核实，请先核对员工是否收到。'
  let status = 'unknown',
    task = null
  let code: string | undefined
  try {
    const template = readNoticeTemplate()
    const render = (text: string) =>
      text
        .replaceAll('{年}', String(year))
        .replaceAll('{月}', String(monthNumber))
    const cardUrl = new URL(receiptUrl)
    cardUrl.searchParams.set('showmenu', 'false')
    const accessToken = await appToken()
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
            title: render(template.title),
            single_title: render(template.button),
            single_url: cardUrl.href,
            markdown: render(template.body),
          },
        },
      },
    )
    if (data.errcode === 0 && data.task_id != null) {
      task = String(data.task_id)
      message = '钉钉已受理，暂未查到最终发送结果。'
      const outcome = await deliveryResult(
        accessToken,
        Number(agent),
        data.task_id,
        expectedUserId,
      )
      status = outcome.status
      message = outcome.message
      if ('code' in outcome) code = outcome.code
    } else if (typeof data.errcode === 'number' && data.errcode !== 0) {
      status = 'failed'
      code = String(data.errcode)
      message = failure(
        deliveryReasons[data.errcode] ||
          '钉钉拒绝推送，请核对应用和收件人配置。',
        data.errcode,
      ).message
      if (data.errcode === 40014 || data.errcode === 42001) token = undefined
    }
  } catch (error) {
    if (error instanceof ORPCError) {
      status = 'failed'
      message = error.message
    }
    console.warn(
      '[ding-notice]',
      task ? '发送结果查询异常' : '提交通知异常',
      error instanceof UpstreamHttpError ? error.status : 'NETWORK_OR_RESPONSE',
    )
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'UPDATE delivery_attempt SET finished_at=CURRENT_TIMESTAMP, status=?,task=?,error_code=?,message=? WHERE attempt_id=?',
    ).run(status, task, code ?? null, message, attemptId)
    if (input.reminder && status !== 'accepted') {
      db.prepare(
        'UPDATE payslip SET sendingUntil=0 WHERE payslip_id=? AND sendingUntil=?',
      ).run(publicationId, lease)
    } else {
      db.prepare(
        'UPDATE payslip SET status=?,task=?,sendingUntil=0 WHERE payslip_id=? AND sendingUntil=? AND active=1',
      ).run(status, task, publicationId, lease)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return { status, message }
}
