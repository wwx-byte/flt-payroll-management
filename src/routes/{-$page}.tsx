import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { authenticated } from '../server/auth'
import { Workplace } from '../ui/workplace'

import { pages, type Page } from '../ui/model'

const session = createServerFn({ method: 'GET' }).handler(() =>
  authenticated(getRequest()),
)
export const Route = createFileRoute('/{-$page}')({
  params: {
    parse: ({ page }) => {
      if (
        page !== undefined &&
        (!Object.hasOwn(pages, page) || page === 'home')
      )
        throw notFound()
      return { page: page as Exclude<Page, 'home'> | undefined }
    },
  },
  loader: async ({ params }) => {
    if (!(await session()))
      throw redirect({ to: '/login', search: { page: params.page } })
    return true
  },
  head: ({ params }) => ({
    meta: [{ title: pages[params.page ?? 'home']?.[0] ?? '薪酬工作台' }],
  }),
  component: () => <Workplace page={Route.useParams().page ?? 'home'} />,
})
