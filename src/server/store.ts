import { migrateLedger, migrateNotices, migrateTodos } from './relational.ts'
import { currentSlips, samePay } from '../api/slip-versions.ts'
import { DatabaseSync } from 'node:sqlite'
import {
  existsSync,
  openSync,
  closeSync,
  mkdirSync,
  chmodSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { randomBytes, scryptSync } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { ORPCError } from '@orpc/server'
import { wakeDingTodos } from './ding-todo.ts'
import type { PayrollState, NoticeTemplate } from '../api/contract'

export function passwordHash(password: string, salt: Uint8Array) {
  return scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
}
let connection: DatabaseSync | undefined
export function database() {
  if (connection) return connection
  const directory = resolve(process.env.PAYROLL_DATA_DIR || 'data')
  const file = join(directory, 'payroll.sqlite3')
  if (
    !process.env.PAYROLL_DATA_DIR &&
    !existsSync(file) &&
    (existsSync(resolve('payroll-data/payroll.sqlite3')) ||
      existsSync(resolve('../payroll-data/payroll.sqlite3')))
  ) {
    throw new Error('发现旧版薪资数据库，请先迁移至项目内的 data。')
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(directory, 0o700)
  closeSync(openSync(file, 'a', 0o600))
  const db = new DatabaseSync(file, { timeout: 10_000 })
  try {
    db.exec('PRAGMA foreign_keys=ON')
    db.exec('BEGIN IMMEDIATE')
    db.exec(`CREATE TABLE IF NOT EXISTS system_settings (id INTEGER PRIMARY KEY CHECK(id=1), verify_receipt_user INTEGER NOT NULL CHECK(verify_receipt_user IN (0,1)));
      INSERT OR IGNORE INTO system_settings VALUES(1,1);
      CREATE TABLE IF NOT EXISTS notice_template (kind TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,button TEXT NOT NULL);
      INSERT OR IGNORE INTO notice_template VALUES
      ('send','{年}年{月}月工资条','您 {年} 年 {月} 月的工资条已发放，请核对并确认。','查看并确认')`)
    if (
      db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE name='payslip' AND type='table'",
        )
        .get()
    ) {
      migrateTodos(db)
      db.exec('COMMIT')
      connection = db
      return db
    }
    const relational = !!db
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='payroll_meta'")
      .get()

    db.exec(
      'CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1),rev INTEGER NOT NULL,value TEXT NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK(id=1),salt BLOB NOT NULL,digest BLOB NOT NULL)',
    )
    if (!relational)
      db.prepare('INSERT OR IGNORE INTO state VALUES(1,0,?)').run(
        JSON.stringify({ employees: [], batches: [] }),
      )
    if (!db.prepare('SELECT id FROM account WHERE id=1').get()) {
      const login = join(directory, 'initial-login.txt')
      const password = existsSync(login)
        ? readFileSync(login, 'utf8').trimEnd().split(/\r?\n/).at(-1)!
        : randomBytes(24).toString('base64url')
      if (!existsSync(login))
        writeFileSync(login, 'admin\n' + password + '\n', {
          mode: 0o600,
          flag: 'wx',
        })
      const salt = randomBytes(16)
      db.prepare('INSERT INTO account VALUES(1,?,?)').run(
        salt,
        passwordHash(password, salt),
      )
    }
    db.exec(
      'CREATE TABLE IF NOT EXISTS ding_notice (month TEXT, version INTEGER, employeeId TEXT, recipient TEXT NOT NULL, status TEXT NOT NULL, task TEXT, PRIMARY KEY(month,version,employeeId))',
    )
    if (
      !db
        .prepare('PRAGMA table_info(ding_notice)')
        .all()
        .some((c) => c.name === 'receiptId')
    ) {
      db.exec(`ALTER TABLE ding_notice ADD COLUMN receiptId TEXT;
        ALTER TABLE ding_notice ADD COLUMN confirmedAt TEXT;
        CREATE UNIQUE INDEX ding_notice_receipt ON ding_notice(receiptId);
        UPDATE ding_notice SET status='legacy' WHERE status='accepted';`)
    }
    if (
      !db
        .prepare('PRAGMA table_info(ding_notice)')
        .all()
        .some((c) => c.name === 'receiptUrl')
    ) {
      db.exec(
        'ALTER TABLE ding_notice ADD COLUMN receiptUrl TEXT; ALTER TABLE ding_notice ADD COLUMN sendingUntil INTEGER NOT NULL DEFAULT 0;',
      )
    }
    if (
      !db
        .prepare('PRAGMA table_info(ding_notice)')
        .all()
        .some((c) => c.name === 'signature')
    ) {
      db.exec('ALTER TABLE ding_notice ADD COLUMN signature TEXT')
    }
    if (
      !db
        .prepare('PRAGMA table_info(ding_notice)')
        .all()
        .some((c) => c.name === 'reminderDay')
    )
      db.exec('ALTER TABLE ding_notice ADD COLUMN reminderDay TEXT')
    db.exec(`CREATE TABLE IF NOT EXISTS withdrawn_receipt (receiptId TEXT PRIMARY KEY);
      CREATE TRIGGER IF NOT EXISTS archive_withdrawn_receipt AFTER UPDATE OF receiptId ON ding_notice
      WHEN OLD.status='withdrawn' AND OLD.receiptId IS NOT NULL AND OLD.receiptId IS NOT NEW.receiptId
      BEGIN INSERT OR IGNORE INTO withdrawn_receipt VALUES(OLD.receiptId); END`)
    // Older ledgers used a receipt status to identify historical imports.
    const ledger = JSON.parse(
      String(db.prepare('SELECT value FROM state WHERE id=1').get()!.value),
    ) as {
      batches: {
        versions: {
          checksum?: string
          sourceType?: string
          slips: { status: string }[]
        }[]
      }[]
    }
    let migrated = false
    for (const batch of ledger.batches)
      for (const version of batch.versions) {
        const imported =
          version.checksum ||
          version.slips.some((s) => s.status === 'historical')
        if (imported && version.sourceType !== 'historical') {
          version.sourceType = 'historical'
          migrated = true
        }
        for (const slip of version.slips)
          if (slip.status === 'historical') {
            slip.status = 'signed'
            migrated = true
          } else if (slip.status === 'withdrawn') {
            slip.status = 'draft'
            migrated = true
          }
      }
    if (migrated)
      db.prepare('UPDATE state SET value=?, rev=rev+1 WHERE id=1').run(
        JSON.stringify(ledger),
      )
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='notice_updates_slip'",
        )
        .get()
    ) {
      // Backfill old notifications with one ledger write, even for large imports.
      const existing = db
        .prepare(
          "SELECT month,version,employeeId,confirmedAt FROM ding_notice WHERE confirmedAt IS NOT NULL OR status='accepted'",
        )
        .all()
      if (existing.length) {
        const notices = new Map(
          existing.map((n) => [
            JSON.stringify([n.month, n.version, n.employeeId]),
            n.confirmedAt == null ? ('sent' as const) : ('signed' as const),
          ]),
        )
        const state: PayrollState = JSON.parse(
          String(db.prepare('SELECT value FROM state WHERE id=1').get()!.value),
        )
        let changed = false
        for (const batch of state.batches)
          for (const version of batch.versions)
            for (const slip of version.slips) {
              const status = notices.get(
                JSON.stringify([batch.month, version.number, slip.id]),
              )
              if (
                status &&
                slip.status !== 'signed' &&
                slip.status !== status
              ) {
                slip.status = status
                changed = true
              }
            }
        if (changed)
          db.prepare('UPDATE state SET rev=rev+1,value=? WHERE id=1').run(
            JSON.stringify(state),
          )
      }
    }
    db.exec(
      'DROP TRIGGER IF EXISTS notice_updates_slip; DROP TRIGGER IF EXISTS notice_inserts_slip; DROP VIEW IF EXISTS payroll_slip_status',
    )
    if (!relational) migrateLedger(db)
    migrateNotices(db)
    migrateTodos(db)
    db.exec('COMMIT')
    connection = db
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
export function readState(): { rev: number; state: PayrollState } {
  const row = database()
    .prepare('SELECT rev,value FROM state WHERE id=1')
    .get()!
  return { rev: Number(row.rev), state: JSON.parse(String(row.value)) }
}
export function currentPayrollRevision(month: string, employeeId: string) {
  return database()
    .prepare(
      'SELECT batch_number AS version,status FROM current_payroll_revision WHERE month=? AND employee_number=?',
    )
    .get(month, employeeId)
}

export function withdrawSlip({
  month,
  version,
  employeeId,
}: {
  month: string
  version: number
  employeeId: string
}) {
  const db = database()
  db.exec('BEGIN IMMEDIATE')
  try {
    const slip = currentPayrollRevision(month, employeeId)
    if (!slip || slip.version !== version)
      throw new ORPCError('CONFLICT', {
        message: '工资条版本已变化，请刷新后重试。',
      })
    if (slip.status === 'signed')
      throw new ORPCError('CONFLICT', { message: '已确认的工资条无法撤回。' })
    const publication = db
      .prepare(
        'SELECT payslip_id,status,receiptId,published_at FROM payslip WHERE month=? AND version=? AND employeeId=? AND active=1',
      )
      .get(month, version, employeeId)
    if (publication?.status !== 'withdrawn') {
      if (
        slip.status !== 'sent' ||
        !publication?.receiptId ||
        !(
          publication.published_at ||
          publication.status === 'unknown' ||
          publication.status === 'accepted'
        )
      )
        throw new ORPCError('CONFLICT', {
          message: '当前版本没有可撤回的发放链接。',
        })
      db.prepare(
        "UPDATE payslip SET status='withdrawn',withdrawn_at=CURRENT_TIMESTAMP,sendingUntil=0 WHERE payslip_id=?",
      ).run(publication.payslip_id)
      db.prepare(
        "UPDATE payroll_revision SET status='draft' WHERE month=? AND batch_number=? AND employee_number=?",
      ).run(month, version, employeeId)
      db.exec('UPDATE payroll_meta SET rev=rev+1 WHERE id=1')
    }
    db.exec('COMMIT')
    wakeDingTodos()
    return { status: 'draft' as const }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
export function saveState(rev: number, state: PayrollState) {
  const db = database()
  db.exec('BEGIN IMMEDIATE')
  try {
    const old = readState()
    if (rev !== old.rev)
      throw new ORPCError('CONFLICT', {
        message: '数据已在其他窗口更新，请刷新后重试。',
      })
    const months = new Map(state.batches.map((b) => [b.month, b.versions]))
    for (const batch of old.state.batches) {
      if (
        !isDeepStrictEqual(
          months.get(batch.month)?.slice(0, batch.versions.length),
          batch.versions,
        )
      ) {
        throw new ORPCError('BAD_REQUEST', {
          message: '已保存的工资条版本必须保留。',
        })
      }
    }
    const previousLengths = new Map(
      old.state.batches.map((b) => [b.month, b.versions.length]),
    )
    const departments = new Map(state.employees.map((e) => [e.id, e.dept]))
    let skipped = false
    state = {
      ...state,
      batches: state.batches.map((b) => ({ ...b, versions: [...b.versions] })),
    }
    for (const batch of state.batches) {
      const previous = previousLengths.get(batch.month) ?? 0
      const additions = batch.versions.splice(previous)
      for (const v of additions) {
        if (v.slips.some((s) => s.status !== 'draft'))
          throw new ORPCError('BAD_REQUEST', {
            message: '新版工资条不能继承推送或签收状态。',
          })
        const entries = currentSlips(batch)
        const slips = v.slips
          .map((row) => ({
            ...row,
            dept: entries.get(row.id)?.row.dept ?? departments.get(row.id)!,
          }))
          .filter((row) => {
            const existing = entries.get(row.id)
            return !existing || !samePay(existing.row, row)
          })
        if (!slips.length) {
          skipped = true
          continue
        }
        if (v.number !== batch.versions.length + 1)
          throw new ORPCError('BAD_REQUEST', {
            message: '工资条版本号不连续。',
          })
        batch.versions.push({ ...v, partial: true, slips })
      }
    }
    if (skipped && isDeepStrictEqual(old.state, state)) {
      db.exec('COMMIT')
      return { rev }
    }
    db.prepare('UPDATE state SET rev=?,value=? WHERE id=1').run(
      rev + 1,
      JSON.stringify(state),
    )
    db.exec('COMMIT')
    wakeDingTodos()
    return { rev: rev + 1 }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function systemSettings() {
  return {
    verifyReceiptUser:
      database()
        .prepare('SELECT verify_receipt_user FROM system_settings WHERE id=1')
        .get()?.verify_receipt_user !== 0,
  }
}

export function readNoticeTemplate(): NoticeTemplate {
  const row = database()
    .prepare("SELECT title,body,button FROM notice_template WHERE kind='send'")
    .get()!
  return {
    title: String(row.title),
    body: String(row.body),
    button: String(row.button),
  }
}
