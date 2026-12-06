import { useState, type ChangeEvent } from 'react'
import type { NoticeTemplate } from '../api/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Switch from '@lobehub/ui/es/Switch/index'
import { payrollClient } from '../api/client'
import { Heading, Panel, Button } from './components'
import { useWorkspace } from './context'

export function SystemSettings() {
  const { notify } = useWorkspace()
  const cache = useQueryClient()
  const key = ['system-settings']
  const settings = useQuery({
    queryKey: key,
    queryFn: () => payrollClient(location.origin).settings(),
    refetchOnMount: 'always',
  })
  const save = useMutation({
    mutationFn: (verifyReceiptUser: boolean) =>
      payrollClient(location.origin).saveSettings({ verifyReceiptUser }),
    onSuccess: (data) => {
      cache.setQueryData(key, data)
      notify('系统配置已保存。', 'success')
    },
    onError: () => notify('保存失败，请刷新页面重试。', 'error'),
  })
  return (
    <>
      <Heading title="系统配置" />
      <Panel title="工资条访问">
        {settings.isError ? (
          <>
            <p>系统配置读取失败。</p>
            <Button onClick={() => void settings.refetch()}>重试</Button>
          </>
        ) : settings.data ? (
          <Switch
            variant="a2ui"
            label="验证钉钉 user_id"
            aria-label="验证钉钉 user_id"
            description="关闭后，任何持有有效工资条链接的人都可以查看并手写签收，包括已发出的链接。"
            checked={settings.data.verifyReceiptUser}
            disabled={save.isPending || settings.isFetching}
            onChange={(checked) => save.mutate(checked)}
          />
        ) : (
          <p>正在读取系统配置…</p>
        )}
      </Panel>
      <NoticeSettings />
    </>
  )
}

function NoticeSettings() {
  const template = useQuery({
    queryKey: ['notice-template'],
    queryFn: () => payrollClient(location.origin).noticeTemplate(),
    refetchOnMount: 'always',
  })
  return (
    <Panel
      title="钉钉工作通知"
      sub="首次推送和再次提醒共用此模板，可用 {年}、{月} 引用工资所属年月。"
    >
      {template.isError ? (
        <Button onClick={() => void template.refetch()}>
          重新读取通知模板
        </Button>
      ) : template.data ? (
        <TemplateEditor template={template.data} />
      ) : (
        <p>正在读取通知模板…</p>
      )}
    </Panel>
  )
}

function TemplateEditor({ template }: { template: NoticeTemplate }) {
  const [draft, setDraft] = useState<NoticeTemplate>()
  const value = draft ?? template
  const cache = useQueryClient()
  const { notify } = useWorkspace()
  const save = useMutation({
    mutationFn: () => payrollClient(location.origin).saveNoticeTemplate(value),
    onSuccess: (updated) => {
      cache.setQueryData(['notice-template'], updated)
      setDraft(undefined)
      notify('通知模板已保存。', 'success')
    },
    onError: () => notify('通知模板保存失败，请重试。', 'error'),
  })
  return (
    <fieldset className="notice-template" disabled={save.isPending}>
      {(
        [
          ['title', '标题', 100],
          ['body', '正文', 2000],
          ['button', '按钮文字', 30],
        ] as const
      ).map(([field, label, max]) => {
        const props = {
          value: value[field],
          maxLength: max,
          onChange: (
            event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
          ) => setDraft({ ...value, [field]: event.target.value }),
        }
        return (
          <label key={field}>
            {label}
            {field === 'body' ? (
              <textarea rows={3} {...props} />
            ) : (
              <input {...props} />
            )}
          </label>
        )
      })}
      <Button
        disabled={
          !draft ||
          Object.values(value).some((text) => !text.trim()) ||
          save.isPending
        }
        onClick={() => save.mutate()}
      >
        保存通知模板
      </Button>
    </fieldset>
  )
}
