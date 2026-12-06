import { currentSlips } from '../api/slip-versions'
import { FormError } from './form-error'
import { useRouter } from '@tanstack/react-router'
import { Drawer, DrawerTitle } from '@lobehub/ui/es/Drawer/index'
import { Modal } from '@lobehub/ui/es/Modal/index'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@lobehub/ui/es/Button/index'
import { SlipDetails } from './slip-details'
import { type DialogView, useWorkspace } from './context'
import { Badge, Link, Table } from './components'
import { DingUserForm, EmployeeForm, History } from './employee-dialogs'
import { EmployeeUserIds } from './employee-user-ids'
import { ImportDialog } from './import-dialog'
import { LedgerForm } from './ledger-form'
import { PayRange } from './pay-range'
import { classes as c } from './styles'
import { dateTime, latest, money } from './model'

export function Dialogs({ view, error }: { view: DialogView; error: string }) {
  const router = useRouter()
  const [previewOpen, setPreviewOpen] = useState(false)
  const { state, month, show } = useWorkspace()
  const alert = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  let previewDrawer: ReactNode = null
  let footer: ReactNode = null
  let title: string, content: ReactNode
  switch (view.kind) {
    case 'ledgerForm':
      title = (view.entry ? '编辑' : '新增') + '工资条 · ' + view.month
      content = <LedgerForm month={view.month} entry={view.entry} />
      break
    case 'import':
      title = '导入工资表'
      content = <ImportDialog />
      break
    case 'importUserIds':
      title = '导入 userId'
      content = <EmployeeUserIds />
      break
    case 'addEmployee':
      title = '新增员工'
      content = <EmployeeForm />
      break
    case 'dingUser':
      title = '绑定钉钉账号'
      content = (
        <DingUserForm
          employee={state.employees.find((e) => e.id === view.id)!}
        />
      )
      break
    case 'addHistory':
    case 'history':
    case 'range': {
      const employee = state.employees.find((e) => e.id === view.id)!
      title =
        view.kind === 'history'
          ? '薪资档案 · ' + employee.name
          : view.kind === 'range'
            ? '薪资汇总'
            : '新增薪资记录'
      content =
        view.kind === 'history' ? (
          <History employee={employee} />
        ) : view.kind === 'range' ? (
          <PayRange employee={employee} />
        ) : (
          <EmployeeForm employee={employee} />
        )
      break
    }
    case 'versions': {
      title = '历史工资条版本'
      const versions = state.batches.find((b) => b.month === month)!.versions
      content = (
        <Table
          headers={['版本', '保存时间', '来源', '操作']}
          rows={versions.map((v) => [
            v.number > 1 ? '第 ' + v.number + ' 版' : '—',
            dateTime(v.createdAt),
            v.sourceType === 'historical' ? '历史导入 · ' + v.source : v.source,
            <Link
              key="version"
              onClick={() => show({ kind: 'version', version: v })}
            >
              查看员工工资条
            </Link>,
          ])}
        />
      )
      break
    }
    case 'version': {
      const version = state.batches
        .find((b) => b.month === month)!
        .versions.find((v) => v.number === view.version.number)!
      title =
        version.number > 1 ? '第 ' + version.number + ' 版 · 工资条' : '工资条'
      content = (
        <Table
          headers={[
            '员工',
            '工号',
            '实发合计',
            { title: '确认情况', align: 'center' },
            '操作',
          ]}
          rows={version.slips.map((r, index) => [
            r.name,
            r.id,
            money(r.net),
            <Badge key="status" status={r.status} />,
            <Link
              key="detail"
              onClick={() => show({ kind: 'slip', version, index })}
            >
              查看详情
            </Link>,
          ])}
        />
      )
      break
    }
    case 'slip': {
      const version = view.version.number
      const row = view.version.slips[view.index]
      const current =
        latest(state, month)?.entries.get(row.id)?.version.number === version
      const preview = router.buildLocation({
        to: '/receipt-preview',
        search: { month, version, employee: row.id },
      })
      title = '工资明细'
      content = (
        <>
          {view.version.sourceType === 'historical' && (
            <p className={c('muted')}>来源：历史导入 · {view.version.source}</p>
          )}
          <SlipDetails
            month={month}
            version={
              currentSlips(
                state.batches.find((b) => b.month === month),
                version,
              ).get(row.id)!.revisionNumber
            }
            row={row}
            current={current}
          />
        </>
      )
      footer = (
        <Button type="primary" onClick={() => setPreviewOpen(true)}>
          预览
        </Button>
      )
      if (previewOpen)
        previewDrawer = (
          <Drawer
            open
            maskClosable
            noHeader
            placement="right"
            width="min(390px, calc(100vw - 32px))"
            styles={{
              content: { padding: 0 },
              bodyContent: { height: '100%', padding: 0 },
            }}
            onClose={() => setPreviewOpen(false)}
          >
            <DrawerTitle className={c('sr')}>员工确认页预览</DrawerTitle>
            <iframe
              className="receipt-preview-frame"
              title="员工确认页"
              src={preview.href}
            />
          </Drawer>
        )
    }
  }
  const body = (
    <div>
      {error && (
        <div ref={alert}>
          <FormError message={error} />
        </div>
      )}
      {content}
    </div>
  )
  if (view.kind === 'range' || view.kind === 'ledgerForm')
    return (
      <Drawer
        open
        title={title}
        placement="right"
        maskClosable={view.kind !== 'ledgerForm'}
        width="min(760px, 100vw)"
        onClose={() => show(null)}
      >
        {body}
      </Drawer>
    )
  return (
    <>
      <Modal
        open={!previewOpen}
        title={title}
        onCancel={() => show(null)}
        footer={footer}
        footerVariant="borderless"
        styles={{ footer: { justifyContent: 'center' } }}
        draggable={false}
        maskClosable={false}
        width={
          view.kind === 'history' ? 'min(1260px, calc(100vw - 24px))' : 720
        }
      >
        {body}
      </Modal>
      {previewDrawer}
    </>
  )
}
