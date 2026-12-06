CREATE TABLE payslip(
  payslip_id INTEGER PRIMARY KEY, revision_id INTEGER REFERENCES payroll_revision,
  month TEXT NOT NULL, version INTEGER NOT NULL, employeeId TEXT NOT NULL,
  recipient TEXT NOT NULL, status TEXT NOT NULL, task TEXT, receiptId TEXT UNIQUE,
  receiptUrl TEXT, sendingUntil INTEGER NOT NULL DEFAULT 0, reminderDay TEXT,
  published_at TEXT, withdrawn_at TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX payslip_current ON payslip(month,version,employeeId) WHERE active=1;
CREATE TABLE payslip_receipt(
  payslip_id INTEGER PRIMARY KEY REFERENCES payslip, recipient TEXT, confirmedAt TEXT, signature TEXT
);
CREATE TABLE delivery_attempt(
  attempt_id INTEGER PRIMARY KEY, payslip_id INTEGER NOT NULL REFERENCES payslip,
  kind TEXT NOT NULL, recipient TEXT NOT NULL, task TEXT, status TEXT NOT NULL,
  started_at TEXT, finished_at TEXT, error_code TEXT, message TEXT
);
CREATE INDEX delivery_history ON delivery_attempt(payslip_id,attempt_id);

INSERT INTO payslip(revision_id,month,version,employeeId,recipient,status,task,receiptId,receiptUrl,sendingUntil,reminderDay)
SELECT r.revision_id,n.month,n.version,n.employeeId,n.recipient,n.status,n.task,n.receiptId,n.receiptUrl,n.sendingUntil,n.reminderDay
FROM ding_notice n LEFT JOIN payroll_revision r
ON r.month=n.month AND r.batch_number=n.version AND r.employee_number=n.employeeId;
INSERT INTO delivery_attempt(payslip_id,kind,recipient,task,status)
SELECT payslip_id,'legacy',recipient,task,status FROM payslip;
INSERT INTO payslip_receipt SELECT p.payslip_id,n.recipient,n.confirmedAt,n.signature FROM ding_notice n
JOIN payslip p USING(month,version,employeeId) WHERE n.confirmedAt IS NOT NULL OR n.signature IS NOT NULL;
-- Historical imports sometimes carry only a signed flag: never invent a signature, time, or recipient.
INSERT INTO payslip(revision_id,month,version,employeeId,recipient,status)
SELECT revision_id,month,batch_number,employee_number,'','legacy' FROM payroll_revision r
WHERE status IN ('signed','sent') AND NOT EXISTS(SELECT 1 FROM payslip p WHERE p.revision_id=r.revision_id);
INSERT OR IGNORE INTO payslip_receipt(payslip_id,confirmedAt,signature)
SELECT p.payslip_id,r.extra->>'$.signature.at',r.extra->'signature' FROM payslip p JOIN payroll_revision r USING(revision_id) WHERE r.status='signed';

-- Preserve historical imports made by Python after the migration as publications too.
CREATE TRIGGER import_published_revision AFTER INSERT ON payroll_revision WHEN NEW.status IN ('sent','signed') BEGIN
 INSERT INTO payslip(revision_id,month,version,employeeId,recipient,status)
 VALUES(NEW.revision_id,NEW.month,NEW.batch_number,NEW.employee_number,'','legacy');
 INSERT INTO payslip_receipt(payslip_id,confirmedAt,signature)
 SELECT last_insert_rowid(),NEW.extra->>'$.signature.at',NEW.extra->'signature' WHERE NEW.status='signed';
END;
ALTER TABLE ding_notice RENAME TO migration_notice;
CREATE VIEW ding_notice AS
SELECT p.*,c.confirmedAt,c.signature FROM payslip p LEFT JOIN payslip_receipt c USING(payslip_id) WHERE p.active=1;
CREATE TRIGGER insert_notice INSTEAD OF INSERT ON ding_notice BEGIN
 INSERT INTO payslip(revision_id,month,version,employeeId,recipient,status,task,receiptId,receiptUrl,sendingUntil)
 VALUES((SELECT revision_id FROM payroll_revision WHERE month=NEW.month AND batch_number=NEW.version AND employee_number=NEW.employeeId),
 NEW.month,NEW.version,NEW.employeeId,NEW.recipient,NEW.status,NEW.task,NEW.receiptId,NEW.receiptUrl,coalesce(NEW.sendingUntil,0));
 INSERT INTO payslip_receipt SELECT last_insert_rowid(),NEW.recipient,NEW.confirmedAt,NEW.signature WHERE NEW.confirmedAt IS NOT NULL;
END;
CREATE TRIGGER update_notice INSTEAD OF UPDATE ON ding_notice BEGIN
 UPDATE payslip SET status=NEW.status,task=NEW.task,receiptUrl=NEW.receiptUrl,sendingUntil=NEW.sendingUntil,
 reminderDay=NEW.reminderDay WHERE payslip_id=OLD.payslip_id;
 INSERT INTO payslip_receipt SELECT OLD.payslip_id,OLD.recipient,NEW.confirmedAt,NEW.signature
 WHERE NEW.confirmedAt IS NOT NULL AND OLD.confirmedAt IS NULL;
END;
CREATE TRIGGER payslip_delivered AFTER UPDATE OF status ON payslip WHEN NEW.status='accepted' BEGIN
 UPDATE payroll_revision SET status='sent' WHERE revision_id=NEW.revision_id AND status='draft';
 UPDATE payroll_meta SET rev=rev+1 WHERE changes()>0;
END;
CREATE TRIGGER payslip_published AFTER INSERT ON payslip WHEN NEW.published_at IS NOT NULL OR NEW.status='accepted' BEGIN
 UPDATE payroll_revision SET status='sent' WHERE revision_id=NEW.revision_id AND status='draft';
 UPDATE payroll_meta SET rev=rev+1 WHERE changes()>0;
END;
CREATE TRIGGER payslip_signed AFTER INSERT ON payslip_receipt BEGIN
 UPDATE payroll_revision SET status='signed' WHERE revision_id=(SELECT revision_id FROM payslip WHERE payslip_id=NEW.payslip_id) AND status!='signed';
 UPDATE payroll_meta SET rev=rev+1 WHERE changes()>0;
END;
