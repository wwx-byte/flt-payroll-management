import { toast, ToastHost } from '@lobehub/ui/es/Toast/index'
import { Modal } from '@lobehub/ui/es/Modal/index'
import DropdownMenu from '@lobehub/ui/es/DropdownMenu/index'
import { Wallet, LogOut, ChevronsUpDown, CircleUserRound } from 'lucide-react'
import { Link, useRouter } from '@tanstack/react-router'
import { useState, useEffect, useRef, useMemo } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import type { PayrollState } from '../api/contract'
import { payrollClient } from '../api/client'
import { type DialogView, WorkspaceContext } from './context'
import { pages, type Page } from './model'
import { loadExcel } from './excel'
import { classes as c } from './styles'
import { Dialogs } from './dialogs'
import { Dashboard, Analysis, type AnalysisOptions } from './reports'
import { Employees } from './employees'
import { SystemSettings } from './system-settings'
import { Ledger } from './payroll-ledger'
import { emptySearch } from './employee-search'

export function Workplace({ page }: { page: Page }) {
  const [cache] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: Infinity,
            retry: false,
            refetchOnWindowFocus: false,
          },
          mutations: { retry: false },
        },
      }),
  )
  return (
    <QueryClientProvider client={cache}>
      <PayrollWorkspace page={page} />
    </QueryClientProvider>
  )
}

const snapshotKey = ['payroll', 'state'] as const

function PayrollWorkspace({ page }: { page: Page }) {
  const cache = useQueryClient()
  const snapshot = useQuery({
    queryKey: snapshotKey,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const cached = cache.getQueryData<{ rev: number; state: PayrollState }>(
        snapshotKey,
      )
      if (
        cached &&
        (await payrollClient(location.origin).revision()).rev === cached.rev
      )
        return cached
      const [data] = await Promise.all([
        payrollClient(location.origin).read(),
        loadExcel(),
      ])
      return data
    },
  })
  const write = useMutation({
    mutationFn: (input: { rev: number; state: PayrollState }) =>
      payrollClient(location.origin).save(input),
  })
  const state = snapshot.data?.state
  const failed = snapshot.isError
  const saving = useRef(false)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const logoutForm = useRef<HTMLFormElement>(null)
  const router = useRouter()
  const [selectedMonth, setMonth] = useState<string>(),
    [filter, setFilter] = useState('')
  const [employees, searchEmployees] = useState(emptySearch),
    [slips, searchSlips] = useState(emptySearch)
  const [analysis, setAnalysis] = useState<AnalysisOptions>({
    mode: 'month',
    start: '',
    end: '',
  })
  const [view, setView] = useState<DialogView | null>(null),
    [error, setError] = useState('')
  const month =
    selectedMonth ??
    state?.batches
      .map((batch) => batch.month)
      .sort()
      .at(-1) ??
    '2026-10'
  const notices = useQuery({
    queryKey: ['ding-notices', month],
    enabled: !!state && page === 'delivery',
    queryFn: () => payrollClient(location.origin).notices({ month }),
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
  })
  const noticeMap = useMemo(
    () =>
      new Map(
        notices.data?.map((n) => [
          n.month + '/' + n.version + '/' + n.employeeId,
          n,
        ]),
      ),
    [notices.data],
  )
  function noticeFor(month: string, version: number, id: string) {
    return noticeMap.get(month + '/' + version + '/' + id)
  }
  useEffect(() => {
    if (
      snapshot.error &&
      'status' in snapshot.error &&
      snapshot.error.status === 401
    )
      location.reload()
  }, [snapshot.error])
  function notify(
    description: string,
    type: 'info' | 'success' | 'warning' | 'error' = 'info',
  ) {
    toast({ description, type, placement: 'top' })
  }
  function go(p: Page) {
    void router.navigate({
      to: '/{-$page}',
      params: { page: p === 'home' ? undefined : p },
    })
  }
  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', ({ pathChanged }) => {
        if (pathChanged) {
          setView(null)
          setFilter('')
        }
      }),
    [router],
  )
  function show(v: DialogView | null) {
    setError('')
    setView(v)
  }
  async function save(next: PayrollState) {
    if (saving.current || !snapshot.data) return false
    saving.current = true
    try {
      const { rev } = await write.mutateAsync({
        rev: snapshot.data.rev,
        state: next,
      })
      await cache.cancelQueries({ queryKey: snapshotKey })
      cache.setQueryData(snapshotKey, { rev, state: next })
      setError('')
      return true
    } catch (e) {
      const status =
        typeof e === 'object' && e && 'status' in e ? e.status : undefined
      const text =
        status === 401
          ? '请重新登录。'
          : status === 400
            ? '保存失败，请核对工资表和员工档案后重试。'
            : e instanceof Error
              ? e.message
              : '无法保存，请检查本机服务后重试。'
      if (view) setError(text)
      else notify(text, 'error')
      return false
    } finally {
      saving.current = false
    }
  }
  const content = state ? (
    <WorkspaceContext.Provider
      value={{
        state,
        month,
        setMonth,
        page,
        go,
        save,
        show,
        notify,
        noticeFor,
        noticesReady: notices.isSuccess,
        noticesFailed: notices.isError,
        refreshNotices: () =>
          Promise.all([notices.refetch(), snapshot.refetch()]),
      }}
    >
      {page === 'home' ? (
        <Dashboard />
      ) : page === 'employees' ? (
        <Employees search={employees} setSearch={searchEmployees} />
      ) : page === 'settings' ? (
        <SystemSettings />
      ) : page === 'analysis' ? (
        <Analysis options={analysis} set={setAnalysis} />
      ) : (
        <Ledger
          key={JSON.stringify([page, month])}
          delivery={page === 'delivery'}
          search={slips}
          setSearch={searchSlips}
          filter={filter}
          setFilter={setFilter}
        />
      )}
      {view && <Dialogs view={view} error={error} />}
    </WorkspaceContext.Provider>
  ) : (
    <p className={c('statusline' + (failed ? ' error' : ''))}>
      {failed
        ? '本机台账暂时无法读取。请检查服务并刷新页面。'
        : '正在读取本机薪资台账…'}
    </p>
  )
  return (
    <>
      <aside className={c('sidebar')}>
        <div className={c('brand')}>
          <span className={c('brandmark')} aria-hidden="true">
            <Wallet size={20} />
          </span>
          <span>薪酬工作台</span>
        </div>
        <nav aria-label="主导航" id="nav">
          {state &&
            (Object.keys(pages) as Page[]).map((k) => {
              const [label, Icon] = pages[k]
              return (
                <Link
                  key={k}
                  to="/{-$page}"
                  params={{ page: k === 'home' ? undefined : k }}
                  aria-current={page === k ? 'page' : undefined}
                >
                  <span className={c('navicon')} aria-hidden="true">
                    <Icon size={17} />
                  </span>
                  {label}
                </Link>
              )
            })}
        </nav>
        <form
          className={c('profile')}
          ref={logoutForm}
          method="post"
          action="/logout"
        >
          <DropdownMenu
            placement="topLeft"
            items={[
              {
                key: 'logout',
                label: '退出登录',
                icon: LogOut,
                onClick: () => setConfirmLogout(true),
              },
            ]}
          >
            <button type="button" className="profile-trigger">
              <CircleUserRound size={18} aria-hidden="true" />
              <span className="profile-name">人事管理员</span>
              <ChevronsUpDown size={14} aria-hidden="true" />
            </button>
          </DropdownMenu>
        </form>
      </aside>
      <Modal
        footerVariant="borderless"
        open={confirmLogout}
        title="退出登录"
        okText="确认退出"
        cancelText="取消"
        width={360}
        draggable={false}
        onCancel={() => setConfirmLogout(false)}
        onOk={() => logoutForm.current?.requestSubmit()}
      >
        确定退出登录？
      </Modal>
      <main>
        <div className={c('content')} id="app" data-page={page}>
          {content}
        </div>
      </main>
      <ToastHost position="top" />
    </>
  )
}
