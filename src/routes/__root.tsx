import common from '@lobehub/ui/i18n/resources/zhCn/common'
import table from '@lobehub/ui/i18n/resources/zhCn/table'
import ConfigProvider from '@lobehub/ui/es/ConfigProvider/index'
import { motion } from 'motion/react'
import lobeGlobal from '@lobehub/ui/global.css?url'
import lobeTheme from '@lobehub/ui/theme.css?url'
import lobeStyles from '@lobehub/ui/style.css?url'
import {
  createRootRoute,
  HeadContent,
  Scripts,
  Outlet,
  useRouterState,
} from '@tanstack/react-router'
import css from '../ui/workplace.css?url'
export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width,initial-scale=1' },
      { name: 'color-scheme', content: 'light' },
      { title: '薪酬工作台' },
    ],
    links: [
      { rel: 'icon', href: '/favicon.ico', sizes: '16x16 32x32 48x48 64x64' },
      {
        rel: 'icon',
        href: '/favicon.svg',
        type: 'image/svg+xml',
        sizes: 'any',
      },
      { rel: 'stylesheet', href: lobeGlobal },
      { rel: 'stylesheet', href: lobeTheme },
      { rel: 'stylesheet', href: lobeStyles },
      { rel: 'stylesheet', href: css },
      ...(import.meta.env.DEV
        ? [{ rel: 'stylesheet', href: '/virtual:stylex.css' }]
        : []),
    ],
  }),
  component: Document,
})
function Document() {
  const signedIn = useRouterState({
    select: (state) =>
      state.matches.some(
        (match) => match.routeId === '/{-$page}' && match.loaderData === true,
      ),
  })
  return (
    <html lang="zh-CN" data-theme="light">
      <head>
        <HeadContent />
      </head>
      <body data-mode={signedIn ? 'production' : 'login'}>
        <ConfigProvider
          motion={motion}
          locale="zh-CN"
          resources={[common, table]}
          enableCustomFonts={false}
        >
          <Outlet />
        </ConfigProvider>
        <Scripts />
      </body>
    </html>
  )
}
