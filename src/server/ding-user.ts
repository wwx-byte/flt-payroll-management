import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { dingUserId } from '../api/contract.ts'
import { appToken } from './ding-notice.ts'

const searchPage = z.object({
  list: z.array(dingUserId),
  hasMore: z.boolean(),
})
const userDetails = z.object({
  userid: dingUserId,
  name: z.string(),
  job_number: z.string().optional(),
})

export async function findDingUser(input: {
  name: string
  employeeId: string
}) {
  const token = await appToken()
  const signal = AbortSignal.timeout(60000)
  async function query(
    url: string,
    body: object,
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
    })
    if (!response.ok)
      throw new ORPCError('SERVICE_UNAVAILABLE', {
        message: `钉钉通讯录查询失败（HTTP ${response.status}），请管理员检查姓名搜索、成员信息读取权限及通讯录可见范围。`,
      })
    return response.json()
  }
  const matches = new Set<string>()
  try {
    const candidates = new Set<string>()
    for (let offset = 0; ; offset += 100) {
      const page = searchPage.parse(
        await query(
          'https://api.dingtalk.com/v1.0/contact/users/search',
          {
            queryWord: input.name.trim(),
            offset,
            size: 100,
            fullMatchField: 1,
          },
          { 'x-acs-dingtalk-access-token': token },
        ),
      )
      const previousSize = candidates.size
      for (const userid of page.list) candidates.add(userid)
      if (!page.hasMore) break
      if (candidates.size === previousSize) throw Error()
    }
    for (const userid of candidates) {
      const data = z
        .object({ errcode: z.number(), result: z.unknown().optional() })
        .parse(
          await query(
            'https://oapi.dingtalk.com/topapi/v2/user/get?access_token=' +
              encodeURIComponent(token),
            { userid },
          ),
        )
      if (data.errcode !== 0)
        throw new ORPCError('SERVICE_UNAVAILABLE', {
          message: `钉钉员工详情查询失败（${data.errcode}），请管理员检查成员信息读取权限及通讯录可见范围。`,
        })
      const user = userDetails.parse(data.result)
      if (user.userid !== userid) throw Error()
      if (
        user.name.trim() === input.name.trim() &&
        user.job_number?.trim() === input.employeeId.trim()
      )
        matches.add(user.userid)
    }
  } catch (error) {
    if (error instanceof ORPCError) throw error
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: '无法完整查询钉钉员工信息，请检查网络、接口数据及权限后重试。',
    })
  }
  if (matches.size !== 1)
    throw new ORPCError('BAD_REQUEST', {
      message: matches.size
        ? '钉钉通讯录中有多位员工的姓名和工号相同，请核对后手动设置 userId。'
        : '未找到姓名和工号均匹配的钉钉员工，请核对姓名、工号以及应用通讯录可见范围。',
    })
  return { userId: [...matches][0]! }
}
