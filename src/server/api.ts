import { implement, ORPCError } from '@orpc/server'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import { contract } from '../api/contract'
import { readConfirmation } from './receipt'
import { pushNotice } from './ding-notice'
import { receiptAddress } from './receipt-url'
import { findDingUser } from './ding-user'
import {
  database,
  readState,
  readNoticeTemplate,
  saveState,
  systemSettings,
  withdrawSlip,
} from './store'

const api = implement(contract)
const read = api.read.handler(() => readState())
const save = api.save.handler(({ input }) => {
  try {
    return saveState(input.rev, input.state)
  } catch (error) {
    if (error instanceof ORPCError) throw error
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: '本机数据库暂时不可用，请重试。',
      cause: error,
    })
  }
})
export const handler = new OpenAPIHandler({
  findDingUser: api.findDingUser.handler(({ input }) => findDingUser(input)),
  confirmation: api.confirmation.handler(({ input }) =>
    readConfirmation(input.month, input.version, input.employeeId),
  ),
  noticeTemplate: api.noticeTemplate.handler(() => readNoticeTemplate()),
  saveNoticeTemplate: api.saveNoticeTemplate.handler(({ input }) => {
    database()
      .prepare(
        "UPDATE notice_template SET title=?,body=?,button=? WHERE kind='send'",
      )
      .run(input.title, input.body, input.button)
    return input
  }),
  settings: api.settings.handler(() => systemSettings()),
  saveSettings: api.saveSettings.handler(({ input }) => {
    database()
      .prepare('UPDATE system_settings SET verify_receipt_user=? WHERE id=1')
      .run(Number(input.verifyReceiptUser))
    return systemSettings()
  }),
  revision: api.revision.handler(() => ({
    rev: Number(
      database().prepare('SELECT rev FROM payroll_meta WHERE id=1').get()!.rev,
    ),
  })),
  read,
  save,
  withdraw: api.withdraw.handler(({ input }) => withdrawSlip(input)),
  push: api.push.handler(({ input }) => pushNotice(input)),
  notices: api.notices.handler(({ input }) =>
    database()
      .prepare(
        "SELECT n.month,n.version,n.employeeId,n.confirmedAt,CASE WHEN n.status<>'withdrawn' AND (n.published_at IS NOT NULL OR n.status IN ('unknown','accepted')) THEN n.receiptId END AS linkId,n.receiptUrl,CASE WHEN n.confirmedAt IS NOT NULL THEN 'confirmed' ELSE n.status END AS status,t.state AS todoState,t.error AS todoError FROM ding_notice n LEFT JOIN ding_todo t USING(payslip_id)" +
          ('month' in input ? ' WHERE n.month=?' : '') +
          ('version' in input && input.version !== undefined
            ? ' AND n.version=?'
            : ''),
      )
      .all(
        ...('month' in input ? [input.month] : []),
        ...('version' in input && input.version !== undefined
          ? [input.version]
          : []),
      )
      .map((row) => ({
        month: String(row.month),
        version: Number(row.version),
        employeeId: String(row.employeeId),
        status: String(row.status),
        confirmedAt:
          typeof row.confirmedAt === 'string' ? row.confirmedAt : undefined,
        todoState:
          typeof row.todoState === 'string' ? row.todoState : undefined,
        todoError:
          typeof row.todoError === 'string' ? row.todoError : undefined,
        receiptUrl: row.linkId
          ? receiptAddress(String(row.linkId), row.receiptUrl)
          : undefined,
      })),
  ),
})
