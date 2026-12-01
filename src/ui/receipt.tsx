import {
  clientReceiptErrors,
  type ClientReceiptError,
  unavailableMessage,
} from '../api/receipt-message'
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

function clientFailure(stage: ClientReceiptError, error?: unknown) {
  const sdkCode =
    stage === 'AUTH_CODE' &&
    typeof error === 'object' &&
    error !== null &&
    'errorCode' in error
      ? error.errorCode
      : undefined
  const errorCode =
    typeof sdkCode === 'number' && Number.isSafeInteger(sdkCode)
      ? sdkCode
      : undefined
  void fetch(location.pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'clientError', stage, errorCode }),
  }).catch(() => {})
  return (
    clientReceiptErrors[stage] +
    '（' +
    [stage, errorCode].filter((v) => v !== undefined).join(' / ') +
    '）'
  )
}

export function Receipt({ corpId }: { corpId: string }) {
  const [unavailable, setUnavailable] = useState(false)
  const [status, setStatus] = useState('正在验证钉钉身份…')
  const [slip, setSlip] = useState<ReceiptData>()
  const [busy, setBusy] = useState(true)
  const load = useCallback(
    async (action: 'view' | 'confirm', signature?: Signature) => {
      setBusy(true)
      let stage: ClientReceiptError = 'AUTH_CODE'
      try {
        const code = await new Promise<string>((resolve, reject) =>
          window.dd!.runtime.permission.requestAuthCode({
            corpId,
            onSuccess: (result) => resolve(result?.code),
            onFail: reject,
          }),
        )
        if (!code) throw Error()
        stage = 'RECEIPT_NETWORK'
        const response = await fetch(location.pathname, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, code, signature }),
        })
        stage = 'RECEIPT_RESPONSE'
        if (!response.ok) {
          if (response.status === 410) {
            setSlip(undefined)
            setUnavailable(true)
            return
          }
          if (!response.headers.get('content-type')?.startsWith('text/plain'))
            throw Error()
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
        if (!data?.row || typeof data.signed !== 'boolean') throw Error()
        stage = 'RECEIPT_ASSET'
        await loadPayrollParser()
        setSlip(data)
        setStatus('')
      } catch (error) {
        const message = clientFailure(stage, error)
        if (action === 'confirm') return message
        setSlip(undefined)
        setStatus(message)
      } finally {
        setBusy(false)
      }
    },
    [corpId],
  )
  useEffect(() => {
    function fail(stage: ClientReceiptError) {
      setStatus(clientFailure(stage))
      setBusy(false)
    }
    function start() {
      const dd = window.dd
      if (dd?.env?.platform === 'notInDingTalk') return fail('OUTSIDE_DINGTALK')
      if (!dd?.ready) return fail('SDK_UNAVAILABLE')
      dd.ready(() => {
        if (!dd.runtime?.permission?.requestAuthCode)
          return fail('SDK_UNAVAILABLE')
        void load('view')
      })
    }
    const script = document.createElement('script')
    script.src =
      'https://g.alicdn.com/dingding/dingtalk-jsapi/2.10.3/dingtalk.open.js'
    script.onload = start
    script.onerror = () => fail('SDK_LOAD')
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
