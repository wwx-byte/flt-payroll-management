import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'

declare const __PAYROLL_SCHEMA__: string
declare const __PAYSLIP_SCHEMA__: string

export function migrateLedger(db: DatabaseSync) {
  const legacy = db.prepare('SELECT value FROM state WHERE id=1').get()!
  const sql =
    typeof __PAYROLL_SCHEMA__ === 'string'
      ? __PAYROLL_SCHEMA__
      : readFileSync(new URL('./payroll-schema.sql', import.meta.url), 'utf8')
  db.exec(sql)
  const current = db.prepare('SELECT value FROM state WHERE id=1').get()!
  if (
    !isDeepStrictEqual(
      JSON.parse(String(legacy.value)),
      JSON.parse(String(current.value)),
    )
  )
    throw Error('台账迁移核对失败，已取消迁移。')
  db.exec('DROP TABLE migration_state')
}

export function migrateNotices(db: DatabaseSync) {
  db.exec(
    typeof __PAYSLIP_SCHEMA__ === 'string'
      ? __PAYSLIP_SCHEMA__
      : readFileSync(new URL('./payslip-schema.sql', import.meta.url), 'utf8'),
  )
  const fields =
    'month,version,employeeId,recipient,status,task,receiptId,receiptUrl,confirmedAt,signature,sendingUntil,reminderDay'
  if (
    db
      .prepare(
        `SELECT ${fields} FROM migration_notice EXCEPT SELECT ${fields} FROM ding_notice LIMIT 1`,
      )
      .get()
  )
    throw Error('旧通知、确认链接或签收记录核对失败。')
  db.exec('DROP TABLE migration_notice')
  if (db.prepare('PRAGMA foreign_key_check').get())
    throw Error('迁移后的关联记录校验失败。')
}
