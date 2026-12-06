export const dingTalkSdkUrl =
  'https://g.alicdn.com/dingding/dingtalk-jsapi/3.2.9/dingtalk.open.js'
export const unavailableMessage = '当前工资条暂不可查看，请联系管理员。'

export const clientReceiptErrors = {
  SDK_LOAD: '钉钉组件加载失败，请检查网络后重新打开通知。',
  SDK_UNAVAILABLE: '未能初始化钉钉免登组件，请更新钉钉后重新打开。',
  OUTSIDE_DINGTALK: '请使用本企业的钉钉账号打开此通知。',
  AUTH_CODE:
    '钉钉未签发免登码。请确认当前企业，或请管理员核对 CorpId 和应用可信域名。',
  RECEIPT_NETWORK: '无法连接工资条服务，请检查网络后重新打开通知。',
  RECEIPT_RESPONSE:
    '工资条服务返回了异常响应，请联系管理员检查服务和反向代理。',
  RECEIPT_ASSET: '工资明细组件加载失败，请检查网络后重新打开通知。',
}
export type ClientReceiptError = keyof typeof clientReceiptErrors
