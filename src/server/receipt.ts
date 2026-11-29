import { appToken } from './ding-notice.ts'
import { database, readState } from './store.ts'
import { limitedBody } from './body.ts'

export async function receipt(request: Request, id: string, nonce: string) {
  const db = database()
  const find = db.prepare(
    "SELECT * FROM ding_notice WHERE receiptId=? AND status IN ('unknown','accepted')",
  )
  if (!find.get(id)) return new Response('通知不存在。', { status: 404 })
  if (request.method === 'GET') {
    const corpId = process.env.DINGTALK_CORP_ID
    if (!corpId || !/^[a-zA-Z0-9_-]+$/.test(corpId))
      return new Response('企业身份配置有误。', { status: 503 })
    return new Response(
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>工资条确认</title>
<style>body{font:16px/1.7 system-ui;color:#302922;background:#f6f3ef;margin:0;padding:24px 16px}main{max-width:32rem;margin:auto;background:white;padding:24px;border-radius:16px}h1{font-size:22px}pre{white-space:pre-wrap;font:inherit}button{background:#913c20;color:white;border:0;border-radius:8px;padding:12px 24px;font:inherit}</style>
<main><h1>工资条确认</h1><p id="status" role="status">请在钉钉内打开，正在验证身份…</p><pre id="slip"></pre><button hidden id="confirm">确认收悉</button></main>
<script nonce="${nonce}" src="https://g.alicdn.com/dingding/dingtalk-jsapi/2.10.3/dingtalk.open.js"></script>
<script nonce="${nonce}">
const label=document.querySelector('#status'), button=document.querySelector('#confirm');
async function load(action){
 button.disabled=true;
 try {
  const code=await new Promise((resolve,reject)=>dd.runtime.permission.requestAuthCode({corpId:'${corpId}',onSuccess:r=>resolve(r.code),onFail:reject}));
  const response=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,code})});
  if(!response.ok){label.textContent=await response.text();return}
  const slip=await response.json();
  document.querySelector('#slip').textContent=slip.lines.join('\\n');
  label.textContent=slip.confirmedAt?'已确认收悉':slip.current?'请核对以下工资明细。':'此版本已更新，请从最新通知查看。';
  button.hidden=!!slip.confirmedAt||!slip.current;
 } catch {label.textContent='身份验证失败，请在本企业钉钉内重新打开。'}
 finally {button.disabled=false}
}
button.onclick=()=>load('confirm');
if(window.dd && dd.env.platform!=='notInDingTalk') dd.ready(()=>load('view'));
else label.textContent='请使用本企业的钉钉账号打开此通知。';
</script></html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )
  }
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const body = await limitedBody(request, 4096)
  let fields
  try {
    fields = JSON.parse(body?.toString() || '')
  } catch {
    return new Response('请求无效。', { status: 400 })
  }
  if (
    !fields ||
    !['view', 'confirm'].includes(fields.action) ||
    typeof fields.code !== 'string' ||
    !fields.code
  )
    return new Response('请求无效。', { status: 400 })
  let user
  try {
    const token = await appToken()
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
    if (!res.ok) throw Error()
    const result = await res.json()
    if (result.errcode === 0) user = result.result?.userid
  } catch {
    return new Response('钉钉身份服务暂不可用，请重试。', { status: 503 })
  }
  const row = find.get(id)
  if (!row || !user || user !== row.recipient)
    return new Response('仅收件人本人可查看。', { status: 403 })
  const { state } = readState()
  if (state.employees.find((e) => e.id === row.employeeId)?.dingUserId !== user)
    return new Response('员工绑定已变更。', { status: 403 })
  const batch = state.batches.find((b) => b.month === row.month)
  const slip = batch?.versions
    .find((v) => v.number === row.version)
    ?.slips.find((s) => s.id === row.employeeId)
  if (!slip) return new Response('工资条不存在。', { status: 404 })
  const current = batch?.versions.at(-1)?.number === row.version
  if (fields.action === 'confirm' && !current)
    return new Response('此版本已更新，请从最新通知确认。', { status: 409 })
  let confirmedAt = row.confirmedAt
  if (fields.action === 'confirm' && !confirmedAt) {
    confirmedAt = new Date().toISOString()
    db.prepare(
      'UPDATE ding_notice SET confirmedAt=COALESCE(confirmedAt,?) WHERE receiptId=?',
    ).run(confirmedAt, id)
  }
  const money = (n: number) => (n / 100).toFixed(2) + ' 元'
  return Response.json({
    current,
    confirmedAt,
    lines: [
      row.month + ' · 第 ' + row.version + ' 版',
      slip.name + ' · ' + slip.dept,
      '应发：' + money(slip.gross),
      '扣款：' + money(slip.withheld),
      '实发：' + money(slip.net),
      ...slip.details.map(([k, v]) => k + '：' + (v ?? '—')),
    ],
  })
}
