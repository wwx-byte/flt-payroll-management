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
import type { PayrollState } from '../api/contract'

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
    db.exec('BEGIN IMMEDIATE')
    db.exec(
      'CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1),rev INTEGER NOT NULL,value TEXT NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK(id=1),salt BLOB NOT NULL,digest BLOB NOT NULL)',
    )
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
      db.exec(`CREATE VIEW payroll_slip_status AS
        SELECT b.value ->> 'month' AS month, v.value ->> 'number' AS version,
               s.value ->> 'id' AS employeeId, s.value ->> 'status' AS status,
               '$.batches[' || b.key || '].versions[' || v.key || '].slips[' || s.key || '].status' AS path
        FROM state, json_each(state.value, '$.batches') b,
             json_each(b.value, '$.versions') v, json_each(v.value, '$.slips') s`)
      // A receipt can arrive before the send result. Never downgrade a signed slip.
      for (const [name, event] of [
        ['notice_updates_slip', 'UPDATE OF status, confirmedAt'],
        ['notice_inserts_slip', 'INSERT'],
      ]) {
        db.exec(`CREATE TRIGGER ${name} AFTER ${event} ON ding_notice
          WHEN NEW.confirmedAt IS NOT NULL OR NEW.status='accepted'
          BEGIN
            UPDATE state SET rev=rev+1, value=json_set(value, slip.path,
              CASE WHEN NEW.confirmedAt IS NOT NULL THEN 'signed' ELSE 'sent' END)
            FROM payroll_slip_status AS slip
            WHERE state.id=1 AND slip.month=NEW.month AND slip.version=NEW.version
              AND slip.employeeId=NEW.employeeId AND slip.status!='signed'
              AND (NEW.confirmedAt IS NOT NULL OR slip.status!='sent');
          END`)
      }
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
    const { state } = readState()
    const entry = currentSlips(
      state.batches.find((b) => b.month === month),
    ).get(employeeId)
    const slip = entry?.row
    if (entry?.version.number !== version || !slip)
      throw new ORPCError('CONFLICT', {
        message: '工资条版本已变化，请刷新后重试。',
      })
    if (slip.status === 'signed')
      throw new ORPCError('CONFLICT', { message: '已确认的工资条无法撤回。' })
    db.prepare(
      "UPDATE ding_notice SET status='withdrawn',sendingUntil=0 WHERE month=? AND version=? AND employeeId=? AND status!='withdrawn'",
    ).run(month, version, employeeId)
    if (slip.status !== 'draft') {
      slip.status = 'draft'
      db.prepare('UPDATE state SET rev=rev+1,value=? WHERE id=1').run(
        JSON.stringify(state),
      )
    }
    db.exec('COMMIT')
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
        const slips = v.slips.filter((row) => {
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
    return { rev: rev + 1 }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
