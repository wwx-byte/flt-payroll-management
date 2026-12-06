-- Caller holds BEGIN IMMEDIATE. Keep the previous wire format as a projection
-- for payroll import tools and API clients, without storing a second ledger.
ALTER TABLE state RENAME TO migration_state;
CREATE TABLE payroll_meta(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL, extra TEXT NOT NULL);
CREATE TABLE employee(
  employee_key INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  department TEXT NOT NULL, ding_user_id TEXT, position INTEGER NOT NULL, extra TEXT NOT NULL
);
CREATE TABLE salary_standard(
  employee_key INTEGER NOT NULL REFERENCES employee, position INTEGER NOT NULL,
  kind TEXT NOT NULL, effective_date TEXT, amount_cents INTEGER, extra TEXT NOT NULL,
  PRIMARY KEY(employee_key, position)
);
CREATE TABLE payroll_month(month TEXT PRIMARY KEY, position INTEGER NOT NULL, extra TEXT NOT NULL);
-- Preserve the original import/version number so previously issued links and history still resolve.
CREATE TABLE payroll_batch(
  month TEXT NOT NULL REFERENCES payroll_month, batch_number INTEGER NOT NULL,
  source TEXT NOT NULL, created_at TEXT NOT NULL, extra TEXT NOT NULL,
  PRIMARY KEY(month,batch_number)
);
CREATE TABLE payroll_entry(
  entry_id INTEGER PRIMARY KEY, month TEXT NOT NULL REFERENCES payroll_month,
  employee_key INTEGER NOT NULL REFERENCES employee, UNIQUE(month, employee_key)
);
CREATE TABLE payroll_revision(
  revision_id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES payroll_entry,
  revision_number INTEGER NOT NULL, month TEXT NOT NULL, batch_number INTEGER NOT NULL,
  position INTEGER NOT NULL, employee_number TEXT NOT NULL, employee_name TEXT NOT NULL,
  department TEXT NOT NULL, gross_cents INTEGER NOT NULL, withheld_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL, status TEXT NOT NULL, extra TEXT NOT NULL,
  UNIQUE(entry_id, revision_number), UNIQUE(month,batch_number,employee_number),
  FOREIGN KEY(month,batch_number) REFERENCES payroll_batch(month,batch_number)
);
CREATE TABLE payroll_detail(
  revision_id INTEGER NOT NULL REFERENCES payroll_revision, position INTEGER NOT NULL,
  label TEXT NOT NULL, value_json TEXT NOT NULL, unit TEXT,
  PRIMARY KEY(revision_id, position)
);

-- Full snapshot batches reset the roster; later partial batches override individuals.
CREATE VIEW current_payroll_revision AS
SELECT r.* FROM payroll_revision r WHERE
  r.batch_number >= coalesce((SELECT max(b.batch_number) FROM payroll_batch b WHERE b.month=r.month
    AND coalesce(json_extract(b.extra,'$.partial'),0)=0),0)
  AND r.revision_number=(SELECT max(newer.revision_number) FROM payroll_revision newer WHERE newer.entry_id=r.entry_id);

CREATE VIEW employee_document AS
SELECT e.position, json_set(
  CASE WHEN ding_user_id IS NULL THEN e.extra ELSE json_set(e.extra,'$.dingUserId',ding_user_id) END,
  '$.id',number,'$.name',name,'$.dept',department,'$.history',
  json((SELECT json_group_array(json_set(s.extra,'$.type',kind,'$.date',effective_date,'$.amount',amount_cents))
    FROM (SELECT * FROM salary_standard WHERE employee_key=e.employee_key ORDER BY position) s))
) AS doc FROM employee e;

CREATE VIEW revision_document AS
SELECT r.revision_id,r.month,r.batch_number,r.position,json_set(extra,'$.id',employee_number,'$.name',employee_name,
  '$.dept',department,'$.gross',gross_cents,'$.withheld',withheld_cents,'$.net',net_cents,'$.status',status,
  '$.details',json((SELECT json_group_array(json_array(label,json(value_json))) FROM
    (SELECT * FROM payroll_detail WHERE revision_id=r.revision_id ORDER BY position))))
  AS doc FROM payroll_revision r;
CREATE VIEW batch_document AS
SELECT b.month,b.batch_number,json_set(extra,'$.number',batch_number,'$.source',source,'$.createdAt',created_at,
  '$.slips',json((SELECT json_group_array(json(doc)) FROM
    (SELECT doc FROM revision_document WHERE month=b.month AND batch_number=b.batch_number ORDER BY position))))
  AS doc FROM payroll_batch b;
CREATE VIEW month_document AS
SELECT m.position,json_set(extra,'$.month',month,'$.versions',json((SELECT json_group_array(json(doc)) FROM
  (SELECT doc FROM batch_document WHERE month=m.month ORDER BY batch_number)))) AS doc FROM payroll_month m;
CREATE VIEW state AS
SELECT id,rev,json_set(extra,'$.employees',json((SELECT json_group_array(json(doc)) FROM
  (SELECT doc FROM employee_document ORDER BY position))),
  '$.batches',json((SELECT json_group_array(json(doc)) FROM
  (SELECT doc FROM month_document ORDER BY position)))) AS value FROM payroll_meta;

-- The input snapshot exists only during a write transaction. Stage new
-- revisions once, before inserting their individually ordered detail rows.
CREATE TABLE incoming_revision(month TEXT, batch_number INTEGER, position INTEGER, doc TEXT);
CREATE TRIGGER write_payroll INSTEAD OF UPDATE ON state BEGIN
  UPDATE payroll_meta SET rev=NEW.rev,extra=json_remove(NEW.value,'$.employees','$.batches') WHERE id=1;
  INSERT INTO employee(number,name,department,ding_user_id,position,extra)
    SELECT value->>'id',value->>'name',value->>'dept',value->>'dingUserId',key,
      json_remove(value,'$.id','$.name','$.dept','$.dingUserId','$.history')
    FROM json_each(NEW.value,'$.employees') WHERE true
    ON CONFLICT(number) DO UPDATE SET name=excluded.name, department=excluded.department,
      ding_user_id=excluded.ding_user_id,position=excluded.position,extra=excluded.extra;
  DELETE FROM salary_standard;
  DELETE FROM employee WHERE number NOT IN (SELECT value->>'id' FROM json_each(NEW.value,'$.employees'));
  INSERT INTO salary_standard SELECT e.employee_key,s.key,s.value->>'type',s.value->>'date',s.value->>'amount',
    json_remove(s.value,'$.type','$.date','$.amount')
    FROM json_each(NEW.value,'$.employees') j JOIN employee e ON e.number=j.value->>'id',
    json_each(j.value,'$.history') s;
  INSERT OR IGNORE INTO payroll_month SELECT value->>'month',key,json_remove(value,'$.month','$.versions')
    FROM json_each(NEW.value,'$.batches');
  INSERT INTO incoming_revision
    SELECT b.value->>'month',v.value->>'number',s.key,s.value
    FROM json_each(NEW.value,'$.batches') b,json_each(b.value,'$.versions') v,json_each(v.value,'$.slips') s
    WHERE NOT EXISTS(SELECT 1 FROM payroll_batch p WHERE p.month=b.value->>'month' AND p.batch_number=v.value->>'number');
  INSERT OR IGNORE INTO payroll_batch SELECT b.value->>'month',v.value->>'number',v.value->>'source',v.value->>'createdAt',
    json_remove(v.value,'$.number','$.source','$.createdAt','$.slips')
    FROM json_each(NEW.value,'$.batches') b,json_each(b.value,'$.versions') v;
  INSERT OR IGNORE INTO payroll_entry(month,employee_key)
    SELECT i.month,e.employee_key FROM incoming_revision i JOIN employee e ON e.number=i.doc->>'id';
  INSERT INTO payroll_revision(entry_id,revision_number,month,batch_number,position,employee_number,employee_name,
    department,gross_cents,withheld_cents,net_cents,status,extra)
    SELECT p.entry_id,coalesce((SELECT max(revision_number) FROM payroll_revision WHERE entry_id=p.entry_id),0)
      +row_number() OVER(PARTITION BY p.entry_id ORDER BY i.batch_number),
      i.month,i.batch_number,i.position,e.number,i.doc->>'name',i.doc->>'dept',
      i.doc->>'gross',i.doc->>'withheld',i.doc->>'net',i.doc->>'status',
      json_remove(i.doc,'$.id','$.name','$.dept','$.gross','$.withheld','$.net','$.status','$.details')
    FROM incoming_revision i JOIN employee e ON e.number=i.doc->>'id'
    JOIN payroll_entry p ON p.month=i.month AND p.employee_key=e.employee_key;
  INSERT INTO payroll_detail(revision_id,position,label,value_json,unit)
    SELECT r.revision_id,d.key,d.value->>0,d.value->1,
      CASE WHEN d.value->>0 IN ('应出勤（H）','计薪出勤（H）','应出勤(H)','计薪出勤(H)') THEN '小时'
           WHEN d.value->>0 IN ('基本工资','技能工资','绩效工资','学历工资','司龄工资','保密工资','住宿补贴',
             '通讯补贴','交通补贴','餐费补贴','交通及餐费补贴','平时加班','周末加班费','法定加班费','奖金',
             '事假扣款','病假','旷工扣款','试用期扣款','调整项','个人社保','个人公积金','个税','住宿扣款',
             '工资与绩效小计','增加项小计','扣减项小计') THEN '元' END FROM incoming_revision i
    JOIN payroll_revision r ON r.month=i.month AND r.batch_number=i.batch_number AND r.employee_number=i.doc->>'id',
    json_each(i.doc,'$.details') d;
  DELETE FROM incoming_revision;
END;
INSERT INTO payroll_meta SELECT id,rev,'{}' FROM migration_state;
UPDATE state SET value=(SELECT value FROM migration_state WHERE id=1) WHERE id=1;
