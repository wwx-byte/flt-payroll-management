import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { pages, type Page } from '../ui/model'
import { Login } from '../ui/login'

const loginError = createServerFn({ method: 'GET' }).handler(
  () => getRequestHeader('x-payroll-login-error') ?? '',
)
export const Route = createFileRoute('/login')({
  validateSearch: (search): { page?: Page } => ({
    page:
      typeof search.page === 'string' && Object.hasOwn(pages, search.page)
        ? (search.page as Page)
        : undefined,
  }),
  loader: () => loginError(),
  head: () => ({ meta: [{ title: '登录薪酬工作台' }] }),
  component: () => (
    <Login error={Route.useLoaderData()} page={Route.useSearch().page} />
  ),
})
