import type { Slip } from './contract'

type DetailItem = {
  title: string
  value: string | number | null
  unit: string
  subtotal: boolean
}

const detailGroups = [
  {
    title: '出勤与计薪',
    fields: ['应出勤（H）', '计薪出勤（H）', '加班基数', '考勤异常'],
  },
  {
    title: '工资与绩效',
    fields: ['基本工资', '技能工资', '绩效基数', '绩效分数', '绩效工资'],
    subtotal: '工资与绩效小计',
  },
  {
    title: '津贴、补贴与加班',
    fields: [
      '学历工资',
      '司龄工资',
      '保密工资',
      '住宿补贴',
      '通讯补贴',
      '交通补贴',
      '餐费补贴',
      '交通及餐费补贴',
      '平时加班',
      '周末加班费',
      '法定加班费',
      '奖金',
    ],
    subtotal: '增加项小计',
  },
  {
    title: '应发前扣减与调整',
    fields: ['事假扣款', '病假', '旷工扣款', '试用期扣款', '调整项'],
    subtotal: '扣减项小计',
  },
  {
    title: '代缴及其他扣款',
    fields: ['个人社保', '个人公积金', '个税', '住宿扣款'],
  },
  { title: '其他明细', fields: [] },
]
const subtotalFor = (label: string) =>
  detailGroups.find((group) => group.fields.includes(label))?.subtotal
const sourceUnits = new Map([
  ['应出勤（H）', '小时'],
  ['计薪出勤（H）', '小时'],
  ['绩效分数', ''],
  ['考勤异常', ''],
  ['加班基数', ''],
  ['绩效基数', ''],
  ['备注', ''],
])
export function groupDetails(details: Slip['details']) {
  const groups = detailGroups.map((group) => ({
    title: group.title,
    items: [] as DetailItem[],
  }))
  for (const [oldLabel, value] of details) {
    const label = String(oldLabel ?? '')
      .replace(/\s/g, '')
      .replace(/\(H\)/i, '（H）')
    const legacy = label.match(/^小计（(.+)所在组）$/)
    const title = (legacy && subtotalFor(legacy[1])) || label
    const group = detailGroups.findIndex(
      (section) => section.fields.includes(title) || section.subtotal === title,
    )
    const unit = sourceUnits.get(title) ?? (group >= 0 ? '元' : '')
    groups[group >= 0 ? group : groups.length - 1].items.push({
      title,
      value,
      unit,
      subtotal: detailGroups.some((section) => section.subtotal === title),
    })
  }
  // The workbook groups determine subtotal labels; only rearrange the displayed details.
  const attendance = groups[0]
  const performance = groups[1]
  const exceptions = attendance.items.filter(
    (item) => item.title === '考勤异常',
  )
  if (exceptions.length) {
    attendance.items = attendance.items.filter(
      (item) => item.title !== '考勤异常',
    )
    const score = performance.items.findLastIndex(
      (item) => item.title === '绩效分数',
    )
    const wages = performance.items.findIndex(
      (item) => item.title === '绩效工资' || item.subtotal,
    )
    performance.items.splice(
      score >= 0 ? score + 1 : wages >= 0 ? wages : performance.items.length,
      0,
      ...exceptions,
    )
  }
  return groups.filter((group) => group.items.length)
}
