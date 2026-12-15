import { FormError } from './form-error'
import { useRef, useState, type PointerEvent } from 'react'
import { Eraser } from 'lucide-react'
import { Button } from '@lobehub/ui/es/Button/index'
import {
  hasInk,
  maxSignaturePoints,
  type Signature,
  type SignaturePoint,
} from '../api/signature'

export function SignaturePad({
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  error: string
  onCancel: () => void
  onSubmit: (strokes: Signature) => void
}) {
  const [strokes, setStrokes] = useState<Signature>([])
  const pointer = useRef<number | null>(null)
  const count = useRef(0)
  const [full, setFull] = useState(false)
  function point(e: PointerEvent<SVGSVGElement>): SignaturePoint {
    const svg = e.currentTarget
    const cursor = svg.createSVGPoint()
    cursor.x = e.clientX
    cursor.y = e.clientY
    const { x, y } = cursor.matrixTransform(svg.getScreenCTM()!.inverse())
    return [
      Math.round(Math.max(0, Math.min(1000, x))),
      Math.round(Math.max(0, Math.min(400, y))),
    ]
  }
  function append(e: PointerEvent<SVGSVGElement>) {
    if (busy || pointer.current !== e.pointerId) return
    if (count.current >= maxSignaturePoints) {
      setFull(true)
      return
    }
    const next = point(e)
    count.current++
    setStrokes((previous) => {
      const stroke = previous[previous.length - 1]!
      const last = stroke[stroke.length - 1]!
      if (last[0] === next[0] && last[1] === next[1]) return previous
      return [...previous.slice(0, -1), [...stroke, next]]
    })
  }
  return (
    <main
      className="signature-viewport"
      aria-label="手写签名"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) onCancel()
      }}
    >
      <svg
        aria-label="手写签名区"
        role="img"
        viewBox="0 0 1000 400"
        preserveAspectRatio="none"
        className="receipt-signature"
        onPointerDown={(e) => {
          if (busy || full || pointer.current !== null || e.button !== 0) return
          if (strokes.length >= 256 || count.current >= maxSignaturePoints) {
            setFull(true)
            return
          }
          pointer.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          const first = point(e)
          count.current++
          setStrokes((previous) => [...previous, [first]])
        }}
        onPointerMove={append}
        onPointerUp={(e) => {
          append(e)
          if (pointer.current === e.pointerId) pointer.current = null
        }}
        onLostPointerCapture={(e) => {
          if (pointer.current === e.pointerId) pointer.current = null
        }}
      >
        {strokes.map((stroke, index) => (
          <polyline
            key={index}
            points={stroke.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      {!strokes.length && (
        <span className="signature-placeholder">请签名确认</span>
      )}
      {(full || error) && (
        <FormError message={full ? '笔迹过长，请清空重签。' : error} />
      )}
      <footer className="signature-tools">
        {strokes.length > 0 && (
          <Button
            aria-label="清空重签"
            title="清空重签"
            type="text"
            icon={Eraser}
            disabled={busy}
            onClick={() => {
              count.current = 0
              setFull(false)
              setStrokes([])
              pointer.current = null
            }}
          />
        )}
        <Button autoFocus disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button
          aria-label="提交签名"
          type="primary"
          loading={busy}
          disabled={busy || full || !hasInk(strokes)}
          onClick={() => onSubmit(strokes)}
        >
          提交
        </Button>
      </footer>
    </main>
  )
}
