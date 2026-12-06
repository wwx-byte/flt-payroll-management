import { ORPCError } from '@orpc/server'
import {
  clientReceiptErrors,
  unavailableMessage,
} from '../api/receipt-message.ts'
import type { Slip } from '../api/contract.ts'
import { appToken } from './ding-notice.ts'
import { database } from './store.ts'
import { signatureSchema } from '../api/signature.ts'
import { limitedBody } from './body.ts'

function employeeSlip(slip: Slip) {
  const {
    id,
    name,
    dept,
    gross,
    withheld,
    net,
    details,
    sourceEmployeeId,
    correction,
  } = slip
  return {
    id,
    name,
    dept,
    gross,
    withheld,
    net,
    details,
    sourceEmployeeId,
    sentAt: typeof slip.sentAt === 'string' ? slip.sentAt : undefined,
    correction: correction && {
      gross: correction.gross,
      withheld: correction.withheld,
      net: correction.net,
      previousVersion: correction.previousVersion,
      at: correction.at,
      reason: correction.reason,
    },
  }
}
export type SlipDetailsData = {
  month: string
  version: number
  current: boolean
  row: Pick<
    Slip,
    | 'id'
    | 'name'
    | 'dept'
    | 'gross'
    | 'withheld'
    | 'net'
    | 'details'
    | 'sourceEmployeeId'
    | 'correction'
  > & { sentAt?: unknown }
}

export function previewReceipt(
  month: string,
  version: number,
  employee: string,
) {
  const row = database()
    .prepare(`SELECT d.doc,r.revision_number,
    EXISTS(SELECT 1 FROM current_payroll_revision c WHERE c.revision_id=r.revision_id) AS current
    FROM payroll_revision r JOIN revision_document d USING(revision_id)
    WHERE r.month=? AND r.batch_number=? AND r.employee_number=?`)
    .get(month, version, employee)
  if (!row) return null
  const slip: Slip = JSON.parse(String(row.doc))
  return {
    month,
    version: Number(row.revision_number),
    current: !!row.current,
    row: employeeSlip(slip),
    signed: slip.status === 'signed',
  }
}

function isWithdrawn(id: string, notice?: { status?: unknown }) {
  return notice
    ? notice.status === 'withdrawn'
    : !!database()
        .prepare(
          'SELECT 1 FROM withdrawn_receipt WHERE receiptId=? UNION ALL SELECT 1 FROM payslip WHERE receiptId=? AND active=0',
        )
        .get(id, id)
}
function authFailure(
  stage: string,
  message: string,
  status: number,
  upstreamCode?: number,
) {
  console.warn(
    '[receipt]',
    new Date().toISOString(),
    JSON.stringify({ stage, message, status, upstreamCode }),
  )
  return new Response(message + '（' + stage + '）', { status })
}

export async function receipt(request: Request, id: string) {
  const db = database()
  const find = db.prepare(
    "SELECT payslip_id,revision_id,month,version,employeeId,recipient,status,confirmedAt FROM ding_notice WHERE receiptId=? AND (status IN ('unknown','accepted','withdrawn') OR published_at IS NOT NULL)",
  )
  const notice = find.get(id)
  if (isWithdrawn(id, notice))
    return new Response(unavailableMessage, { status: 410 })
  if (!notice) return new Response('通知不存在。', { status: 404 })
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const body = await limitedBody(request, 128 * 1024)
  let fields
  try {
    fields = JSON.parse(body?.toString() || '')
  } catch {
    return new Response('请求无效。', { status: 400 })
  }
  if (
    fields?.action === 'clientError' &&
    typeof fields.stage === 'string' &&
    Object.hasOwn(clientReceiptErrors, fields.stage)
  ) {
    const errorCode =
      fields.stage === 'AUTH_CODE' && Number.isSafeInteger(fields.errorCode)
        ? fields.errorCode
        : undefined
    console.warn(
      '[receipt] client',
      new Date().toISOString(),
      JSON.stringify({ stage: fields.stage, errorCode }),
    )
    return new Response(null, { status: 204 })
  }
  if (
    !fields ||
    !['view', 'confirm'].includes(fields.action) ||
    typeof fields.code !== 'string' ||
    !fields.code
  )
    return new Response('请求无效。', { status: 400 })
  const signature =
    fields.action === 'confirm'
      ? signatureSchema.safeParse(fields.signature)
      : undefined
  if (signature && !signature.success)
    return new Response('请先手写签名再提交。', { status: 400 })
  let token: string
  try {
    token = await appToken()
  } catch (error) {
    return authFailure(
      'APP_TOKEN',
      error instanceof ORPCError
        ? error.message
        : '获取钉钉应用凭证失败，请联系管理员。',
      503,
    )
  }
  let user: string
  try {
    const res = await fetch(
      'https://oapi.dingtalk.com/topapi/v2/user/getuserinfo?access_token=' +
        encodeURIComponent(token),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: fields.code }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      },
    )
    if (!res.ok)
      return authFailure(
        'IDENTITY_HTTP',
        '钉钉身份接口返回异常状态，请联系管理员。',
        503,
        res.status,
      )
    const result = await res.json()
    if (!Number.isSafeInteger(result?.errcode)) throw new SyntaxError()
    if (result.errcode !== 0)
      return authFailure(
        'IDENTITY_REJECTED',
        '钉钉未通过身份校验，请从原通知重新打开。若仍失败，请管理员核对钉钉错误码。',
        403,
        result.errcode,
      )
    if (
      typeof result.result?.userid !== 'string' ||
      !result.result.userid.trim()
    )
      return authFailure(
        'IDENTITY_USER_MISSING',
        '钉钉未返回员工身份，请联系管理员。',
        503,
      )
    user = result.result.userid
  } catch (error) {
    if (error instanceof SyntaxError)
      return authFailure(
        'IDENTITY_RESPONSE',
        '钉钉身份接口返回了无效数据，请联系管理员。',
        503,
      )
    if (error instanceof Error && error.name === 'TimeoutError')
      return authFailure(
        'IDENTITY_TIMEOUT',
        '钉钉身份接口响应超时，请稍后重试。',
        503,
      )
    return authFailure(
      'IDENTITY_NETWORK',
      '服务器无法连接钉钉身份接口，请稍后重试。',
      503,
    )
  }
  // Keep the identity and latest-version checks in the same transaction as the receipt.
  db.exec(fields.action === 'confirm' ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const response = finish(fields.action)
    db.exec('COMMIT')
    return response
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  function finish(action: string) {
    const row = find.get(id)
    if (isWithdrawn(id, row))
      return new Response(unavailableMessage, { status: 410 })
    if (!row || user !== row.recipient)
      return authFailure('RECIPIENT_MISMATCH', '仅收件人本人可查看。', 403)
    const binding = db
      .prepare(`SELECT e.ding_user_id FROM payroll_revision r JOIN payroll_entry p USING(entry_id)
      JOIN employee e USING(employee_key) WHERE r.revision_id=?`)
      .get(row.revision_id)
    if (binding?.ding_user_id !== user)
      return authFailure('BINDING_CHANGED', '员工绑定已变更。', 403)
    const slip = previewReceipt(
      String(row.month),
      Number(row.version),
      String(row.employeeId),
    )
    if (!slip) return new Response('工资条不存在。', { status: 404 })
    const current = slip.current
    if (action === 'confirm' && !current)
      return new Response('此版本已更新，请从最新通知确认。', { status: 409 })
    let confirmedAt = row.confirmedAt
    if (action === 'confirm' && !confirmedAt && !slip.signed) {
      confirmedAt = new Date().toISOString()
      db.prepare(
        'INSERT INTO payslip_receipt(confirmedAt,signature,payslip_id,recipient) VALUES(?,?,?,?)',
      ).run(confirmedAt, JSON.stringify(signature!.data), row.payslip_id, user)
    }
    return Response.json({
      month: row.month,
      version: slip.version,
      row: slip.row,
      current,
      signed: slip.signed || !!confirmedAt,
      confirmedAt,
    })
  }
}

export function receiptConfig(id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    return {
      error: '工资条链接无效，请联系管理员。',
      status: 400,
    }
  const notice = database()
    .prepare(
      "SELECT status FROM ding_notice WHERE receiptId=? AND (status IN ('unknown','accepted','withdrawn') OR published_at IS NOT NULL)",
    )
    .get(id)
  if (isWithdrawn(id, notice)) return { error: unavailableMessage, status: 410 }
  if (!notice) return { error: '通知不存在，请联系管理员。', status: 404 }
  const corpId = process.env.DINGTALK_CORP_ID
  if (!corpId?.trim())
    return {
      error: '当前缺少 DINGTALK_CORP_ID 配置，请联系管理员。',
      status: 503,
    }
  if (!/^[a-zA-Z0-9_-]+$/.test(corpId))
    return { error: '企业身份配置有误，请联系管理员。', status: 503 }
  const clientId = process.env.DINGTALK_APP_KEY?.trim()
  if (!clientId)
    return {
      error: '当前缺少 DINGTALK_APP_KEY 配置，请联系管理员。',
      status: 503,
    }
  return { corpId, clientId }
}
