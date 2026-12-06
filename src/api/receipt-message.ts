export const slipTitle = (month: string) =>
  `${month.slice(0, 4)}年${Number(month.slice(5))}月-工资条`

export const dingTalkSdkUrl =
  'https://g.alicdn.com/dingding/dingtalk-jsapi/3.2.9/dingtalk.open.js'
export const unavailableMessage = '当前工资条暂不可查看，请联系管理员。'

export const clientReceiptErrors = {
  SDK_LOAD_TIMEOUT: unavailableMessage,
  SDK_READY_TIMEOUT: unavailableMessage,
  SDK_CHECK_TIMEOUT: unavailableMessage,
  AUTH_CODE_TIMEOUT: unavailableMessage,
  SDK_LOAD: unavailableMessage,
  SDK_UNAVAILABLE: unavailableMessage,
  OUTSIDE_DINGTALK: unavailableMessage,
  AUTH_CODE: unavailableMessage,
  RECEIPT_NETWORK: '无法连接工资条服务，请检查网络后重新打开通知。',
  RECEIPT_RESPONSE:
    '工资条服务返回了异常响应，请联系管理员检查服务和反向代理。',
  RECEIPT_ASSET: '工资明细组件加载失败，请检查网络后重新打开通知。',
}
export type ClientReceiptError = keyof typeof clientReceiptErrors

export type AuthApi = 'modern' | 'legacy'
export type AuthFailure =
  | 'fail_callback'
  | 'empty_code'
  | 'invoke_exception'
  | 'timeout'

// Keep diagnostic phrases verbatim, but never forward arbitrary SDK payloads,
// identifiers, URLs or user-provided text to the server.
const safePhrases =
  /(?:invalid|missing|illegal|unknown|bad|wrong) (?:corp\s?id|client\s?id|app\s?key|parameter|params?|arguments?|domain)|(?:permission|access) denied|(?:unauthorized|forbidden|unsupported|not supported|not allowed|network error|system error|internal error|not in (?:ding\s?talk|whitelist))|(?:无效|错误)的?(?:参数|域名|企业ID)|(?:参数|域名|权限|企业ID|应用ID|corpId|clientId)(?:不合法|不正确|不匹配|未配置|无效|错误|不足|校验失败)|无权限|不支持|不在(?:可信域名|白名单)(?:内|中)?/gi

export function safeSdkError(error: unknown) {
  const fields =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : {}
  const rawCode =
    fields.errorCode ?? fields.errCode ?? fields.errcode ?? fields.code
  const errorCode =
    typeof rawCode === 'number' && Number.isSafeInteger(rawCode)
      ? rawCode
      : typeof rawCode === 'string' &&
          /^(?:-?\d{1,9}|(?:ERR_|ERROR_)?(?:INVALID|MISSING|ILLEGAL|ACCESS|PERMISSION|AUTH|API|NETWORK|SYSTEM|INTERNAL|NOT)(?:_(?:CORP|CLIENT|APP|ID|KEY|DOMAIN|CODE|DENIED|ERROR|FAILED|SUPPORTED|FOUND|PARAMS?|PARAMETER|TIMEOUT)){1,4})$/.test(
            rawCode,
          )
        ? rawCode
        : undefined
  const rawMessage =
    typeof error === 'string'
      ? error
      : (fields.errorMessage ??
        fields.errMsg ??
        fields.errmsg ??
        fields.message)
  const errorMessage =
    typeof rawMessage === 'string' && rawMessage.trim()
      ? rawMessage.slice(0, 1024).match(safePhrases)?.slice(0, 4).join(' / ') ||
        '[redacted]'
      : undefined
  return { errorCode, errorMessage }
}
