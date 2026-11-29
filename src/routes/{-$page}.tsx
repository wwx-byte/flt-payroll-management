import { createFileRoute, notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { authenticated } from '../server/auth'
import { Workplace } from '../ui/workplace'
import { Login } from '../ui/login'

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
  loader: () => session(),
  head: ({ loaderData, params }) => ({
    meta: [
      {
        title: loaderData ? pages[params.page ?? 'home'][0] : '登录薪酬工作台',
      },
    ],
  }),
  component: Index,
})
function Index() {
  const signedIn = Route.useLoaderData()
  const page = Route.useParams().page ?? 'home'
  return signedIn ? <Workplace page={page} /> : <Login error="" page={page} />
}
