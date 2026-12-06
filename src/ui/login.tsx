import { Button as LobeButton } from '@lobehub/ui/es/Button/index'
import { Input } from '@lobehub/ui/es/Input/index'
import { useRef } from 'react'
import { Form, useForm } from '@lobehub/ui/form'
import { FormError } from './form-error'
import { Wallet } from 'lucide-react'
import ledgerArt from './payroll-ledger.webp?url'
import { classes as c } from './styles'
export function Login({ error, page }: { error: string; page?: string }) {
  const ref = useRef<HTMLFormElement>(null)
  const form = useForm({
    initialValues: { username: '', password: '' },
    onSubmit: () => ref.current?.submit(),
  })
  return (
    <main className="login-page">
      <div className="login-layout">
        <div className="login-brand">
          <div className="login-brand-name">
            <Wallet size={22} aria-hidden="true" />
            <span>薪酬工作台</span>
          </div>
          <img
            src={ledgerArt}
            draggable={false}
            alt=""
            width={1080}
            height={810}
          />
        </div>
        <section className="login-fields" aria-labelledby="login-title">
          <h1 id="login-title">登录</h1>
          {['401', '429'].includes(error) && (
            <FormError
              message={
                error === '429'
                  ? '尝试次数过多，请一分钟后再试。'
                  : '账号或密码不正确。'
              }
            />
          )}
          <Form
            layout="vertical"
            form={form}
            ref={ref}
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
            <Form.Field
              name="username"
              label="账号"
              validate={(value) => (value.trim() ? undefined : '请输入账号。')}
            >
              <Input
                name="username"
                placeholder="输入账号"
                aria-required
                autoComplete="username"
                autoFocus
              />
            </Form.Field>
            <Form.Field name="password" label="密码" required="请输入密码。">
              <Input
                name="password"
                placeholder="输入密码"
                type="password"
                aria-required
                autoComplete="current-password"
              />
            </Form.Field>
            <LobeButton htmlType="submit" type="primary">
              登录
            </LobeButton>
          </Form>
        </section>
      </div>
    </main>
  )
}
