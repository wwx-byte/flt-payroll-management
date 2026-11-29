import { useState } from 'react'
import { Modal } from '@lobehub/ui/es/Modal/index'
import { Button } from '@lobehub/ui/es/Button/index'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { authenticated } from '../server/auth'
import { previewReceipt } from '../server/receipt'
import { slipTitle } from '../ui/model'
import { ReceiptContent } from '../ui/receipt'
import { loadPayrollParser } from '../ui/excel'

const params = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  version: z.coerce.number().int().positive(),
  employee: z.string().min(1),
})
const preview = createServerFn({ method: 'GET' })
  .validator(params)
  .handler(({ data }) => {
    if (!authenticated(getRequest())) throw redirect({ to: '/login' })
    const slip = previewReceipt(data.month, data.version, data.employee)
    if (!slip) throw notFound()
    return slip
  })
export const Route = createFileRoute('/receipt-preview')({
  ssr: false,
  validateSearch: params,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const slip = await preview({ data: deps })
    await loadPayrollParser()
    return slip
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData ? slipTitle(loaderData.month) : '工资条' }],
  }),
  component: ReceiptPreview,
})

function ReceiptPreview() {
  const slip = Route.useLoaderData()
  const [complete, setComplete] = useState(false)
  return (
    <>
      <ReceiptContent
        slip={slip}
        signed={slip.signed}
        onSubmit={() => setComplete(true)}
      />
      <Modal
        open={complete}
        title="签收预览完成"
        draggable={false}
        footerVariant="borderless"
        onCancel={() => setComplete(false)}
        footer={
          <Button type="primary" onClick={() => setComplete(false)}>
            知道了
          </Button>
        }
      >
        本次预览未保存签名。请在钉钉工资条通知中完成正式签收。
      </Modal>
    </>
  )
}
