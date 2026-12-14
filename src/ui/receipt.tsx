import {
  clientReceiptErrors,
  dingTalkSdkUrl,
  safeSdkError,
  type AuthApi,
  type AuthFailure,
  type ClientReceiptError,
  unavailableMessage,
} from '../api/receipt-message'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@lobehub/ui/es/Button/index'
import type { Signature } from '../api/signature'
import { SignaturePad } from './signature-pad'
import type { SlipDetailsData } from '../server/receipt'
import { SlipDetails } from './slip-details'
import { classes as c } from './styles'

type DingTalk = {
  env: { platform: string }
  ready: (callback: () => void) => void
  checkJsApi?: (options: {
    jsApiList: string[]
  }) => Promise<Record<string, boolean>>
  runtime?: {
    permission?: {
      requestAuthCode?: (options: {
        corpId: string
        onSuccess: (result: { code: string }) => void
        onFail: (error: unknown) => void
      }) => void | Promise<{ code?: string } | void>
    }
  }
  requestAuthCode?: (options: {
    corpId: string
    clientId: string
    success: (result: { code: string }) => void
    fail: (error: unknown) => void
  }) => void | Promise<{ code?: string } | void>
}
declare global {
  interface Window {
    dd?: DingTalk
  }
}
type ReceiptData = SlipDetailsData & {
  signed: boolean
}

class ReceiptTimeout extends Error {
  constructor(readonly stage: ClientReceiptError) {
    super(stage)
  }
}

function withTimeout<T>(operation: Promise<T>, stage: ClientReceiptError) {
  let timer: number
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new ReceiptTimeout(stage)), 15000)
    }),
  ]).finally(() => window.clearTimeout(timer))
}

function clientFailure(
  stage: ClientReceiptError,
  auth?: {
    jsApi: AuthApi
    failure: AuthFailure
  },
  error?: unknown,
) {
  const diagnostic =
    (stage === 'AUTH_CODE' || stage === 'AUTH_CODE_TIMEOUT') && auth
      ? { ...auth, ...(stage === 'AUTH_CODE' ? safeSdkError(error) : {}) }
      : undefined
  void fetch(location.pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'clientError', stage, ...diagnostic }),
  }).catch(() => {})
  return clientReceiptErrors[stage]
}

export function Receipt({
  title,
  corpId,
  clientId,
  initialSlip,
}: {
  title: string
  corpId?: string
  clientId?: string
  initialSlip?: ReceiptData
}) {
  const [unavailable, setUnavailable] = useState(false)
  const [status, setStatus] = useState(initialSlip ? '' : '正在读取工资条…')
  const [slip, setSlip] = useState<ReceiptData | undefined>(initialSlip)
  const [busy, setBusy] = useState(!initialSlip)
  const load = useCallback(
    async (action: 'view' | 'confirm', signature?: Signature) => {
      setBusy(true)
      let stage: ClientReceiptError = 'SDK_UNAVAILABLE'
      let auth: { jsApi: AuthApi; failure: AuthFailure } | undefined
      try {
        let code: string | undefined
        if (corpId && clientId) {
          const dd = window.dd!
          const modern = dd.requestAuthCode
          const legacy = dd.runtime?.permission?.requestAuthCode
          // The SDK can expose a method even when the native client is too old.
          const capabilities = await withTimeout(
            Promise.resolve(
              dd.checkJsApi?.({
                jsApiList: [
                  'requestAuthCode',
                  'runtime.permission.requestAuthCode',
                ],
              }),
            ),
            'SDK_CHECK_TIMEOUT',
          )
          const useModern = modern && capabilities?.requestAuthCode !== false
          if (
            !useModern &&
            (!legacy ||
              capabilities?.['runtime.permission.requestAuthCode'] === false)
          )
            throw Error()
          stage = 'AUTH_CODE'
          const jsApi = useModern ? 'modern' : 'legacy'
          auth = { jsApi, failure: 'invoke_exception' }
          const result = await withTimeout(
            new Promise<{ code?: string } | undefined>((resolve, reject) => {
              const fail = (error: unknown) => {
                auth = { jsApi, failure: 'fail_callback' }
                reject(error)
              }
              const call = useModern
                ? modern({ corpId, clientId, success: resolve, fail })
                : legacy!({ corpId, onSuccess: resolve, onFail: fail })
              if (call && typeof call.then === 'function')
                void call.then((value) => {
                  if (value) resolve(value)
                }, reject)
            }),
            'AUTH_CODE_TIMEOUT',
          )
          code = result?.code
          if (typeof code !== 'string' || !code.trim()) {
            auth = { jsApi, failure: 'empty_code' }
            throw Error()
          }
        }
        stage = 'RECEIPT_NETWORK'
        const controller = new AbortController()
        const networkTimer = window.setTimeout(() => controller.abort(), 30000)
        let data: ReceiptData
        try {
          const response = await fetch(location.pathname, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, code, signature }),
            signal: controller.signal,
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
            const message = [401, 403, 503].includes(response.status)
              ? unavailableMessage
              : await response.text()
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
          data = await response.json()
        } finally {
          window.clearTimeout(networkTimer)
        }
        if (!data?.row || typeof data.signed !== 'boolean') throw Error()
        if (data.current === false) {
          setSlip(undefined)
          setUnavailable(true)
          return
        }
        setSlip(data)
        setStatus('')
      } catch (error) {
        if (error instanceof ReceiptTimeout) {
          stage = error.stage
          if (auth && stage === 'AUTH_CODE_TIMEOUT') auth.failure = 'timeout'
        }
        const message = clientFailure(stage, auth, error)
        if (action === 'confirm') return message
        setSlip(undefined)
        setStatus(message)
      } finally {
        setBusy(false)
      }
    },
    [corpId, clientId],
  )
  useEffect(() => {
    let active = true
    if (initialSlip) return
    if (!corpId) {
      queueMicrotask(() => {
        if (active) void load('view')
      })
      return () => {
        active = false
      }
    }
    const script = document.createElement('script')
    script.src = dingTalkSdkUrl
    async function start() {
      let stage: ClientReceiptError = 'SDK_LOAD'
      try {
        await withTimeout(
          new Promise<void>((resolve, reject) => {
            script.onload = () => resolve()
            script.onerror = () => reject(Error())
            document.head.append(script)
          }),
          'SDK_LOAD_TIMEOUT',
        )
        if (!active) return
        stage = 'SDK_UNAVAILABLE'
        const dd = window.dd
        if (dd?.env?.platform === 'notInDingTalk') {
          stage = 'OUTSIDE_DINGTALK'
          throw Error()
        }
        if (!dd?.ready) throw Error()
        await withTimeout(
          new Promise<void>((resolve) => dd.ready(resolve)),
          'SDK_READY_TIMEOUT',
        )
        if (active) await load('view')
      } catch (error) {
        if (!active) return
        setStatus(
          clientFailure(error instanceof ReceiptTimeout ? error.stage : stage),
        )
        setBusy(false)
      }
    }
    void start()
    return () => {
      active = false
      script.onload = null
      script.onerror = null
      script.remove()
    }
  }, [load, corpId, initialSlip])
  if (unavailable) return <ReceiptError message={unavailableMessage} />
  return (
    <ReceiptContent
      title={title}
      slip={slip}
      signed={!!slip?.signed}
      status={status}
      busy={busy}
      onSubmit={(signature) => load('confirm', signature)}
    />
  )
}

export function ReceiptContent({
  title,
  slip,
  signed,
  status,
  busy = false,
  onSubmit,
}: {
  title: string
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
    (slip && !slip.current && !signed ? '请从最新工资条通知进入签收。' : '')
  return (
    <main className="receipt-page">
      <section className={c('panel')}>
        <h1>{title}</h1>
        {message && <p role="status">{message}</p>}
        {slip && <SlipDetails {...slip} employeeView confirmed={signed} />}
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
