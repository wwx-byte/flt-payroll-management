import { z } from 'zod'
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { receiptConfig } from '../server/receipt'
import { Receipt } from '../ui/receipt'

const config = createServerFn({ method: 'GET' })
  .validator(z.string())
  .handler(({ data }) => receiptConfig(data))

export const Route = createFileRoute('/receipt/$')({
  loader: ({ params }) => config({ data: params._splat ?? '' }),
  head: () => ({ meta: [{ title: '工资条确认' }] }),
  component: ReceiptPage,
})

function ReceiptPage() {
  const config = Route.useLoaderData()
  if (config.corpId !== undefined) return <Receipt corpId={config.corpId} />
  return (
    <main className="receipt-error">
      <h1>无法打开工资条</h1>
      <p role="alert">{config.error}</p>
    </main>
  )
}
