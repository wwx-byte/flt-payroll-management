import { classes as c } from './styles'
import Divider from '@lobehub/ui/es/Divider/index'
import type { Employee } from '../api/contract'
import { Button, Department, Heading, Link, Table } from './components'
import { matching, SearchPanel, type SearchProps } from './employee-search'
import { recentStandard } from './model'
import { useWorkspace } from './context'

export function EmployeeDept({ employee }: { employee: Employee }) {
  const { state, save, notify } = useWorkspace()
  return (
    <Department
      {...employee}
      onSave={async (dept) => {
        const next = structuredClone(state)
        next.employees.find((e) => e.id === employee.id)!.dept = dept
        if (!(await save(next))) return false
        notify('员工部门已更新。')
        return true
      }}
    />
  )
}
export function Employees({ search, setSearch }: SearchProps) {
  const { state, show } = useWorkspace()
  const rows = matching(state.employees, search),
    terms = Object.values(search).some((s) => s.trim())
  return (
    <>
      <Heading title="员工薪资档案" />
      <SearchPanel
        {...{ search, setSearch }}
        scope="employee"
        action={
          <div className={c('actions')}>
            <Button onClick={() => show({ kind: 'importUserIds' })}>
              导入 userId
            </Button>
            <Button primary onClick={() => show({ kind: 'addEmployee' })}>
              新增员工
            </Button>
          </div>
        }
      >
        <Table
          fillHeight
          size="middle"
          key={JSON.stringify([search.id, search.name, search.dept])}
          showTotal={(total) =>
            terms
              ? `找到 ${total} 位员工，共 ${state.employees.length} 位`
              : `共 ${total} 位员工`
          }
          headers={[
            '姓名',
            '工号',
            '部门',
            { title: '钉钉 userId', align: 'center' },
            '最近薪资',
            { title: '操作', fixed: 'right', align: 'center' },
          ]}
          empty="没有找到匹配的员工"
          rows={rows.map((e) => [
            e.name,
            e.id,
            <EmployeeDept key="department" employee={e} />,
            <Link
              key="ding-user-id"
              onClick={() => show({ kind: 'dingUser', id: e.id })}
            >
              {e.dingUserId || '设置'}
            </Link>,
            recentStandard(e),
            <div key="actions" className="table-row-actions">
              <Link onClick={() => show({ kind: 'history', id: e.id })}>
                薪资记录
              </Link>
              <Divider orientation="vertical" />
              <Link onClick={() => show({ kind: 'range', id: e.id })}>
                薪资汇总
              </Link>
            </div>,
          ])}
        />
      </SearchPanel>
    </>
  )
}
