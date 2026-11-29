import { implement, ORPCError } from '@orpc/server'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import { contract } from '../api/contract'
import { pushNotice } from './ding-notice'
import { database, readState, saveState } from './store'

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
  read,
  save,
  push: api.push.handler(({ input }) => pushNotice(input)),
  notices: api.notices.handler(({ input }) =>
    database()
      .prepare(
        "SELECT employeeId,CASE WHEN confirmedAt IS NOT NULL THEN 'confirmed' ELSE status END AS status FROM ding_notice WHERE month=? AND version=?",
      )
      .all(input.month, input.version)
      .map((row) => ({
        employeeId: String(row.employeeId),
        status: String(row.status),
      })),
  ),
})
