import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findDingUser } from '../src/server/ding-user.ts'

test('钉钉按姓名分页搜索并去重，核对姓名和工号后唯一匹配', async (t) => {
  const previous = { ...process.env }
  t.after(() => {
    process.env = previous
  })
  process.env.DINGTALK_APP_KEY = 'test'
  process.env.DINGTALK_APP_SECRET = 'test'
  let mode = 'match'
  const calls = []
  const matched = { userid: 'user-001', name: '测试员工', job_number: '001' }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('/oauth2/'))
      return Response.json({ accessToken: 'test-token', expireIn: 7200 })
    const body = JSON.parse(options.body)
    calls.push({ url: String(url), body })
    if (mode === 'network') throw Error('private upstream information')
    if (String(url).includes('/users/search')) {
      assert.equal(
        String(url),
        'https://api.dingtalk.com/v1.0/contact/users/search',
      )
      assert.equal(options.headers['x-acs-dingtalk-access-token'], 'test-token')
      assert.deepEqual(body, {
        queryWord: '测试员工',
        offset: body.offset,
        size: 100,
        fullMatchField: 1,
      })
      if (mode === 'search-permission')
        return Response.json(
          { message: 'private upstream information' },
          { status: 403 },
        )
      if (mode === 'malformed') return Response.json({ list: 'invalid' })
      if (mode === 'missing') return Response.json({ list: [], hasMore: false })
      if (mode === 'bad-page')
        return Response.json({ list: ['wrong-number'], hasMore: true })
      return Response.json({
        list:
          body.offset === 0
            ? ['wrong-number', 'wrong-name', 'no-number']
            : [
                'user-001',
                'user-001',
                ...(mode === 'ambiguous' ? ['another-user'] : []),
                ...(mode === 'detail-permission' ? ['unreadable'] : []),
              ],
        hasMore: body.offset === 0,
      })
    }
    assert.equal(
      String(url),
      'https://oapi.dingtalk.com/topapi/v2/user/get?access_token=test-token',
    )
    if (body.userid === 'unreadable')
      return Response.json({
        errcode: 60011,
        errmsg: 'private upstream information',
      })
    const result = { ...matched, userid: body.userid }
    if (body.userid === 'wrong-number' || mode === 'mismatch')
      result.job_number = '1'
    if (body.userid === 'wrong-name') result.name = '同工号他人'
    if (body.userid === 'no-number') delete result.job_number
    if (mode === 'wrong-user') result.userid = 'unexpected-user'
    return Response.json({ errcode: 0, result })
  })
  const input = { name: ' 测试员工 ', employeeId: '001' }
  assert.deepEqual(await findDingUser(input), { userId: 'user-001' })
  assert.ok(calls.some(({ body }) => body.offset === 100))
  assert.equal(calls.filter(({ body }) => body.userid === 'user-001').length, 1)
  for (const [value, code, message] of [
    ['missing', 'BAD_REQUEST', /未找到姓名和工号均匹配/],
    ['mismatch', 'BAD_REQUEST', /未找到姓名和工号均匹配/],
    ['ambiguous', 'BAD_REQUEST', /多位员工/],
    ['search-permission', 'SERVICE_UNAVAILABLE', /HTTP 403.*权限/],
    ['detail-permission', 'SERVICE_UNAVAILABLE', /60011.*权限/],
    ['network', 'SERVICE_UNAVAILABLE', /无法完整查询/],
    ['malformed', 'SERVICE_UNAVAILABLE', /无法完整查询/],
    ['bad-page', 'SERVICE_UNAVAILABLE', /无法完整查询/],
    ['wrong-user', 'SERVICE_UNAVAILABLE', /无法完整查询/],
  ]) {
    mode = value
    await assert.rejects(findDingUser(input), (error) => {
      assert.equal(error.code, code)
      assert.match(error.message, message)
      assert.ok(!error.message.includes('private upstream information'))
      return true
    })
  }
})
