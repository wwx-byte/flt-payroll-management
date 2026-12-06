import { implement, ORPCError } from '@orpc/server'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import { contract } from '../api/contract'
import { pushNotice } from './ding-notice'
import { database, readState, saveState, withdrawSlip } from './store'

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
        "SELECT month,version,employeeId,CASE WHEN confirmedAt IS NOT NULL THEN 'confirmed' ELSE status END AS status FROM ding_notice" +
          ('month' in input ? ' WHERE month=?' : '') +
          ('version' in input && input.version !== undefined
            ? ' AND version=?'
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
      })),
  ),
})
