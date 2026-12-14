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

export function migrateTodos(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS ding_todo (
    payslip_id INTEGER PRIMARY KEY REFERENCES payslip,
    creator_user_id TEXT NOT NULL, creator_union_id TEXT, executor_union_id TEXT,
    task_id TEXT, attempted INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'pending', target TEXT NOT NULL DEFAULT 'open', error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER NOT NULL DEFAULT 0
  );
  CREATE VIEW IF NOT EXISTS ding_todo_state AS
  SELECT t.*,p.recipient,p.receiptId,p.receiptUrl,p.month,p.sendingUntil,
    CASE WHEN p.active=0 OR p.status='withdrawn'
      OR NOT EXISTS(SELECT 1 FROM current_payroll_revision c WHERE c.revision_id=p.revision_id)
      OR NOT EXISTS(SELECT 1 FROM payroll_revision r JOIN payroll_entry e USING(entry_id)
        JOIN employee u USING(employee_key) WHERE r.revision_id=p.revision_id AND u.ding_user_id=p.recipient)
      THEN 'deleted'
      WHEN EXISTS(SELECT 1 FROM payslip_receipt c WHERE c.payslip_id=p.payslip_id)
        OR EXISTS(SELECT 1 FROM payroll_revision r WHERE r.revision_id=p.revision_id AND r.status='signed')
      THEN 'done' WHEN p.status NOT IN ('accepted','unknown') THEN 'deleted' ELSE 'open' END AS desired
  FROM ding_todo t JOIN payslip p USING(payslip_id);`)
}
