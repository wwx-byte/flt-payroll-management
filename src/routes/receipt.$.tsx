import { unavailableMessage } from '../api/receipt-message'
import { z } from 'zod'
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { receiptConfig } from '../server/receipt'
import { Receipt, ReceiptError } from '../ui/receipt'

const config = createServerFn({ method: 'GET' })
  .validator(z.string())
  .handler(({ data }) => receiptConfig(data))

export const Route = createFileRoute('/receipt/$')({
  loader: ({ params }) => config({ data: params._splat ?? '' }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? '工资条确认' }],
  }),
  component: ReceiptPage,
})

function ReceiptPage() {
  const config = Route.useLoaderData()
  const { _splat } = Route.useParams()
  if (config.verifyReceiptUser === false)
    return (
      <Receipt title={config.title} initialSlip={config.slip} key={_splat} />
    )
  if (config.corpId !== undefined)
    return (
      <Receipt
        title={config.title}
        key={_splat}
        corpId={config.corpId}
        clientId={config.clientId}
      />
    )
  return (
    <ReceiptError
      message={config.status === 503 ? unavailableMessage : config.error}
    />
  )
}
