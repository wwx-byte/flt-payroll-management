import { useQuery } from '@tanstack/react-query'
import { payrollClient } from '../api/client'
import { currentSlips } from '../api/slip-versions'
import { FormError } from './form-error'
import { Drawer } from '@lobehub/ui/es/Drawer/index'
import { Modal } from '@lobehub/ui/es/Modal/index'
import { useEffect, useRef, type ReactNode } from 'react'
import { SlipDetails } from './slip-details'
import { type DialogView, useWorkspace } from './context'
import { Link, Table } from './components'
import { EditEmployeeForm, EmployeeForm, History } from './employee-dialogs'
import { EmployeeUserIds } from './employee-user-ids'
import { ImportDialog } from './import-dialog'
import { LedgerForm } from './ledger-form'
import { PayRange } from './pay-range'
import { classes as c } from './styles'
import { dateTime, latest, money } from './model'

export function Dialogs({ view, error }: { view: DialogView; error: string }) {
  const { state, month, show, page } = useWorkspace()
  const selected =
    view.kind === 'slip' ? view.version.slips[view.index] : undefined
  const versionNumber = view.kind === 'slip' ? view.version.number : 0
  const confirmation = useQuery({
    queryKey: ['confirmation', month, versionNumber, selected?.id],
    enabled: page !== 'ledger' && selected?.status === 'signed',
    queryFn: () =>
      payrollClient(location.origin).confirmation({
        month,
        version: versionNumber,
        employeeId: selected!.id,
      }),
  })
  const alert = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  let title: string, content: ReactNode
  switch (view.kind) {
    case 'ledgerForm':
      title = (view.entry ? '编辑' : '新增') + '薪资记录 · ' + view.month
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
    case 'editEmployee':
      title = '编辑'
      content = (
        <EditEmployeeForm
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
    case 'slipHistory': {
      const batch = state.batches.find((b) => b.month === month)!
      const revisions = batch.versions.flatMap((version) => {
        const index = version.slips.findIndex((row) => row.id === view.id)
        return index < 0 ? [] : [{ version, index, row: version.slips[index] }]
      })
      title =
        (page === 'ledger' ? '薪资台账' : '工资条') +
        '历史版本 · ' +
        revisions.at(-1)!.row.name +
        '（' +
        view.id +
        '）'
      content = (
        <Table
          headers={['版本', '保存时间', '来源', '实发合计', '操作']}
          rows={revisions
            .map(({ version, index, row }, i) => [
              '第 ' + (i + 1) + ' 版',
              dateTime(version.createdAt),
              version.sourceType === 'historical'
                ? '历史导入 · ' + version.source
                : version.source,
              money(row.net),
              <Link
                key="detail"
                onClick={() => show({ kind: 'slip', version, index })}
              >
                查看详情
              </Link>,
            ])
            .reverse()}
        />
      )
      break
    }
    case 'slip': {
      const version = view.version.number
      const row = view.version.slips[view.index]
      const current =
        latest(state, month)?.entries.get(row.id)?.version.number === version
      title = '工资明细'
      content = (
        <>
          {view.version.sourceType === 'historical' && (
            <p className={c('muted')}>来源：历史导入 · {view.version.source}</p>
          )}
          {confirmation.isError && (
            <FormError message="签收记录读取失败，请重新打开工资明细。" />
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
            confirmed={page !== 'ledger' && row.status === 'signed'}
            confirmation={confirmation.data}
          />
        </>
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
  if (
    view.kind === 'range' ||
    view.kind === 'ledgerForm' ||
    view.kind === 'slip'
  )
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
    <Modal
      open
      title={title}
      onCancel={() => show(null)}
      footer={null}
      footerVariant="borderless"
      draggable={false}
      maskClosable={false}
      width={view.kind === 'history' ? 'min(1260px, calc(100vw - 24px))' : 720}
    >
      {body}
    </Modal>
  )
}
