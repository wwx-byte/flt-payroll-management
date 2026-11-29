import { unavailableMessage } from '../api/receipt-message'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@lobehub/ui/es/Button/index'
import type { Signature } from '../api/signature'
import { SignaturePad } from './signature-pad'
import type { SlipDetailsData } from '../server/receipt'
import { slipTitle } from './model'
import { SlipDetails } from './slip-details'
import { loadPayrollParser } from './excel'
import { classes as c } from './styles'

type DingTalk = {
  env: { platform: string }
  ready: (callback: () => void) => void
  runtime: {
    permission: {
      requestAuthCode: (options: {
        corpId: string
        onSuccess: (result: { code: string }) => void
        onFail: (error: unknown) => void
      }) => void
    }
  }
}
declare global {
  interface Window {
    dd?: DingTalk
  }
}
type ReceiptData = SlipDetailsData & {
  signed: boolean
}

export function Receipt({ corpId }: { corpId: string }) {
  const [unavailable, setUnavailable] = useState(false)
  const [status, setStatus] = useState('正在验证钉钉身份…')
  const [slip, setSlip] = useState<ReceiptData>()
  const [busy, setBusy] = useState(true)
  const load = useCallback(
    async (action: 'view' | 'confirm', signature?: Signature) => {
      setBusy(true)
      try {
        const code = await new Promise<string>((resolve, reject) =>
          window.dd!.runtime.permission.requestAuthCode({
            corpId,
            onSuccess: (result) => resolve(result.code),
            onFail: reject,
          }),
        )
        const response = await fetch(location.pathname, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, code, signature }),
        })
        if (!response.ok) {
          if (response.status === 410) {
            setSlip(undefined)
            setUnavailable(true)
            return
          }
          const message = await response.text()
          if (
            action === 'confirm' &&
            (response.status === 400 || response.status >= 500)
          ) {
            return message
          }
          setSlip(undefined)
          setStatus(message)
          return
        }
        const data: ReceiptData = await response.json()
        await loadPayrollParser()
        setSlip(data)
        setStatus('')
      } catch {
        if (action === 'confirm') {
          return '签名提交未完成，请重试。'
        }
        setSlip(undefined)
        setStatus('身份验证失败，请在本企业钉钉内重新打开。')
      } finally {
        setBusy(false)
      }
    },
    [corpId],
  )
  useEffect(() => {
    function start() {
      if (window.dd && window.dd.env.platform !== 'notInDingTalk')
        window.dd.ready(() => void load('view'))
      else {
        setStatus('请使用本企业的钉钉账号打开此通知。')
        setBusy(false)
      }
    }
    const script = document.createElement('script')
    script.src =
      'https://g.alicdn.com/dingding/dingtalk-jsapi/2.10.3/dingtalk.open.js'
    script.onload = start
    script.onerror = () => {
      setStatus('钉钉身份服务暂不可用，请重新打开。')
      setBusy(false)
    }
    document.head.append(script)
    return () => {
      script.onload = null
      script.onerror = null
      script.remove()
    }
  }, [load])
  if (unavailable) return <ReceiptError message={unavailableMessage} />
  return (
    <ReceiptContent
      slip={slip}
      signed={!!slip?.signed}
      status={status}
      busy={busy}
      onSubmit={(signature) => load('confirm', signature)}
    />
  )
}

export function ReceiptContent({
  slip,
  signed,
  status,
  busy = false,
  onSubmit,
}: {
  slip?: SlipDetailsData
  signed: boolean
  status?: string
  busy?: boolean
  onSubmit: (signature: Signature) => Promise<string | undefined> | void
}) {
  const [signing, setSigning] = useState(false)
  const [submitError, setSubmitError] = useState('')
  if (signing && slip?.current && !signed)
    return (
      <SignaturePad
        busy={busy}
        error={submitError}
        onCancel={() => setSigning(false)}
        onSubmit={async (signature) => {
          const error = await onSubmit(signature)
          if (error) setSubmitError(error)
          else setSigning(false)
        }}
      />
    )
  const message =
    status ||
    (slip && !slip.current && !signed ? '此版本已更新，请从最新通知查看。' : '')
  return (
    <main className="receipt-page">
      <section className={c('panel')}>
        <h1>{slip ? slipTitle(slip.month) : '工资条'}</h1>
        {message && <p role="status">{message}</p>}
        {slip && <SlipDetails {...slip} showMonth={false} confirmed={signed} />}
        {slip?.current && !signed && (
          <footer className="receipt-actions">
            <Button
              type="primary"
              loading={busy}
              onClick={() => {
                setSubmitError('')
                setSigning(true)
              }}
            >
              确认
            </Button>
          </footer>
        )}
      </section>
    </main>
  )
}

export function ReceiptError({ message }: { message: string }) {
  return (
    <main className="receipt-error">
      <h1>无法打开工资条</h1>
      <p role="alert">{message}</p>
    </main>
  )
}
