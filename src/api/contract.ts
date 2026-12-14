import { signatureSchema } from './signature.ts'
import { oc } from '@orpc/contract'
import { z } from 'zod'

const cents = z.int()
const month = z.string().regex(/^20\d{2}-(?:0[1-9]|1[0-2])$/)
const text = z.string().refine((value) => value.trim().length > 0)
const details = z.array(
  z.tuple([z.string(), z.union([z.string(), z.number(), z.null()])]),
)
const source = z.looseObject({ file: z.string(), row: z.int().min(3) })
const standard = z
  .looseObject({
    type: z.enum(['试用期', '转正', '调薪', '初始标准']),
    date: z.string().nullable(),
    amount: cents.nonnegative().nullable(),
    source: source.optional(),
    details: details.optional(),
    note: z.string().optional(),
  })
  .refine((record) => {
    if (record.source && !record.details) return false
    if (record.amount === null && !record.source) return false
    if (record.date === null) return Boolean(record.source)
    return (
      z.iso.date().safeParse(record.date).success ||
      Boolean(record.source && month.safeParse(record.date).success)
    )
  })
export const dingUserId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^,;|\s\p{Cc}]+$/u)
const employee = z.looseObject({
  id: text,
  name: text,
  dept: text,
  history: z.array(standard),
  dingUserId: dingUserId.optional(),
})
const slip = z
  .looseObject({
    id: text,
    name: text,
    dept: z.string(),
    gross: cents,
    withheld: cents,
    net: cents,
    status: z.enum(['draft', 'sent', 'signed']),
    details,
    sourceEmployeeId: z.string().optional(),
    correction: z
      .looseObject({
        previousVersion: cents,
        gross: cents,
        withheld: cents,
        net: cents,
        at: z.string(),
        reason: z.string().optional(),
      })
      .optional(),
  })
  .refine((row) => {
    const difference =
      BigInt(row.gross) - BigInt(row.withheld) - BigInt(row.net)
    return difference >= -1n && difference <= 1n
  })

const version = z.looseObject({
  partial: z.literal(true).optional(),
  number: z.int().positive(),
  slips: z.array(slip).min(1),
  source: z.string(),
  sourceType: z.literal('historical').optional(),
  createdAt: z.string(),
})
const batch = z.looseObject({ month, versions: z.array(version).min(1) })
export const payrollState = z
  .looseObject({ employees: z.array(employee), batches: z.array(batch) })
  .refine((state) => {
    const names = new Map(state.employees.map((row) => [row.id, row.name]))
    return (
      new Set(
        state.employees.flatMap((e) => (e.dingUserId ? [e.dingUserId] : [])),
      ).size === state.employees.filter((e) => e.dingUserId).length &&
      names.size === state.employees.length &&
      new Set(state.batches.map((row) => row.month)).size ===
        state.batches.length &&
      state.batches.every((b) =>
        b.versions.every(
          (v, i) =>
            v.number === i + 1 &&
            new Set(v.slips.map((row) => row.id)).size === v.slips.length &&
            v.slips.every((row) => names.has(row.id)),
        ),
      )
    )
  })
export type PayrollState = z.infer<typeof payrollState>
export type Employee = PayrollState['employees'][number]
export type Version = PayrollState['batches'][number]['versions'][number]
export type Slip = Version['slips'][number]
export type Standard = Employee['history'][number]
const revision = z.object({ rev: z.int().nonnegative() })
const snapshot = revision.extend({ state: payrollState })
const operation = oc.errors({
  UNAUTHORIZED: { status: 401 },
  SERVICE_UNAVAILABLE: { status: 503 },
})
const noticeTemplate = z.object({
  title: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(2000),
  button: z.string().trim().min(1).max(30),
})
export type NoticeTemplate = z.infer<typeof noticeTemplate>
const settings = z.strictObject({ verifyReceiptUser: z.boolean() })
const confirmationSchema = z.object({
  confirmedAt: z.string().nullable(),
  verified: z.boolean(),
  signature: signatureSchema.nullable(),
  signatureImage: z.string().optional(),
})
export type Confirmation = z.infer<typeof confirmationSchema>
export const contract = {
  findDingUser: operation
    .errors({ BAD_REQUEST: { status: 400 } })
    .route({ method: 'POST', path: '/employees/ding-user' })
    .input(z.object({ name: text, employeeId: text }))
    .output(z.object({ userId: dingUserId })),
  noticeTemplate: operation
    .route({ method: 'GET', path: '/settings/notice-template' })
    .output(noticeTemplate),
  saveNoticeTemplate: operation
    .route({ method: 'POST', path: '/settings/notice-template' })
    .input(noticeTemplate)
    .output(noticeTemplate),
  confirmation: operation
    .route({ method: 'GET', path: '/slips/confirmation' })
    .input(
      z.object({
        month,
        version: z.coerce.number().int().positive(),
        employeeId: text,
      }),
    )
    .output(confirmationSchema.nullable()),
  settings: operation
    .route({ method: 'GET', path: '/settings' })
    .output(settings),
  saveSettings: operation
    .route({ method: 'POST', path: '/settings' })
    .input(settings)
    .output(settings),
  notices: operation
    .route({ method: 'GET', path: '/notices' })
    .input(
      z.union([
        z.object({
          month,
          version: z.coerce.number().int().positive().optional(),
        }),
        z.strictObject({}),
      ]),
    )
    .output(
      z.array(
        z.object({
          month,
          version: z.int().positive(),
          employeeId: text,
          status: z.string(),
          confirmedAt: z.string().optional(),
          receiptUrl: z.string().optional(),
          todoState: z.string().optional(),
          todoError: z.string().optional(),
        }),
      ),
    ),
  withdraw: operation
    .errors({ CONFLICT: { status: 409 } })
    .route({ method: 'POST', path: '/slips/withdraw' })
    .input(z.object({ month, version: z.int().positive(), employeeId: text }))
    .output(z.object({ status: z.literal('draft') })),
  push: operation
    .errors({ BAD_REQUEST: { status: 400 }, CONFLICT: { status: 409 } })
    .route({ method: 'POST', path: '/notices' })
    .input(
      z.object({
        month,
        version: z.int().positive(),
        employeeId: text,
        expectedUserId: dingUserId,
        reminder: z.boolean().optional(),
      }),
    )
    .output(z.object({ status: z.string(), message: text })),
  revision: operation
    .route({ method: 'GET', path: '/state/revision' })
    .output(revision),
  read: operation.route({ method: 'GET', path: '/state' }).output(snapshot),
  save: operation
    .errors({ CONFLICT: { status: 409 }, BAD_REQUEST: { status: 400 } })
    .route({ method: 'POST', path: '/state' })
    .input(snapshot)
    .output(revision),
}
