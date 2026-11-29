import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { Input } from '@lobehub/ui/es/Input/index'
import { Wallet } from 'lucide-react'
import ledgerArt from './payroll-ledger.webp?url'
import { classes as c } from './styles'
export function Login({ error, page }: { error: string; page?: string }) {
  return (
    <main className="login-page">
      <div className="login-layout">
        <div className="login-brand">
          <div className="login-brand-name">
            <Wallet size={22} aria-hidden="true" />
            <span>薪酬工作台</span>
          </div>
          <img src={ledgerArt} alt="" width={1080} height={810} />
        </div>
        <section className="login-fields" aria-labelledby="login-title">
          <h1 id="login-title">登录</h1>
          {['401', '429'].includes(error) && (
            <p className={c('statusline error')} role="alert">
              {error === '429'
                ? '尝试次数过多，请一分钟后再试。'
                : '账号或密码不正确。'}
            </p>
          )}
          <form
            method="post"
            action={page ? '/login?page=' + encodeURIComponent(page) : '/login'}
            className={c('form-grid')}
          >
            {page && (
              <Input
                type="hidden"
                name="page"
                value={page}
                readOnly
                style={{ display: 'none' }}
              />
            )}
            <label>
              账号
              <Input
                name="username"
                required
                autoComplete="username"
                autoFocus
              />
            </label>
            <label>
              密码
              <Input
                name="password"
                type="password"
                required
                autoComplete="current-password"
              />
            </label>
            <LobeButton htmlType="submit" type="primary">
              登录
            </LobeButton>
          </form>
        </section>
      </div>
    </main>
  )
}
