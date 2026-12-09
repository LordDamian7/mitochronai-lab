import "./helpers.ts";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

// A database from version 0.3 (three roles, chief-only approval trigger), opened by this version.
test("a 0.3 database is upgraded in place: same staff, new roles allowed, administrator can approve", async () => {
  const file = process.env.MCL_DB_PATH!;
  mkdirSync(path.dirname(file), { recursive: true });
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE labs (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT, phone TEXT, working_days TEXT, opening_time TEXT, closing_time TEXT,
      assistant_name TEXT NOT NULL DEFAULT 'Gaya', comments_enabled INTEGER NOT NULL DEFAULT 0, model_source TEXT NOT NULL DEFAULT 'local');
    CREATE TABLE staff (id TEXT PRIMARY KEY, lab_id TEXT NOT NULL REFERENCES labs(id), display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('scientist','chief_scientist','admin')), username TEXT UNIQUE, password_hash TEXT, active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE patients (id TEXT PRIMARY KEY, lab_id TEXT NOT NULL REFERENCES labs(id), lab_patient_id TEXT NOT NULL, full_name TEXT NOT NULL, sex TEXT NOT NULL,
      date_of_birth TEXT, email TEXT, phone TEXT, risk_factors TEXT NOT NULL DEFAULT '', UNIQUE (lab_id, lab_patient_id));
    CREATE TABLE orders (id TEXT PRIMARY KEY, lab_id TEXT NOT NULL REFERENCES labs(id), patient_id TEXT NOT NULL REFERENCES patients(id), requested_by TEXT,
      received_at TEXT NOT NULL, fasting_hours REAL, status TEXT NOT NULL, reject_reason TEXT);
    CREATE TABLE results (id TEXT PRIMARY KEY, lab_id TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id), test_code TEXT NOT NULL, collected_at TEXT NOT NULL,
      tested_at TEXT, read_at TEXT, performed_by TEXT REFERENCES staff(id), value_numeric REAL, value_text TEXT, unit TEXT, value_source TEXT, flag TEXT,
      status TEXT NOT NULL, approved_by TEXT REFERENCES staff(id), approved_at TEXT, released_at TEXT);
    CREATE TRIGGER results_need_chief BEFORE UPDATE OF status ON results WHEN NEW.status IN ('approved','released')
      AND NOT EXISTS (SELECT 1 FROM staff s WHERE s.id = NEW.approved_by AND s.role = 'chief_scientist' AND s.active = 1)
      BEGIN SELECT RAISE(ABORT, 'approval needs an active chief scientist'); END;
    INSERT INTO labs (id, name) VALUES ('LAB-001', 'More-Life Medicals');
    INSERT INTO staff VALUES ('STF-001','LAB-001','Chief','chief_scientist','chief','h',1,0), ('STF-002','LAB-001','Sci','scientist','sci','h',1,1), ('STF-900','LAB-001','Admin','admin','admin','h',1,0);
    INSERT INTO patients (id, lab_id, lab_patient_id, full_name, sex) VALUES ('PAT-001','LAB-001','MLM-1','A Patient','F');
    INSERT INTO orders VALUES ('ORD-001','LAB-001','PAT-001','Dr X','2026-10-01T10:00:00Z',NULL,'awaiting_approval',NULL);
    INSERT INTO results (id, lab_id, order_id, test_code, collected_at, performed_by, value_numeric, status) VALUES ('RES-001','LAB-001','ORD-001','FBG','2026-10-01T10:00:00Z','STF-002',5.1,'awaiting_approval');`);
  old.close();

  const { db } = await import("@/lib/db");
  const d = db();
  const staff = d.prepare("SELECT id, role, username, must_change_password FROM staff ORDER BY id").all() as { id: string; role: string; must_change_password: number }[];
  assert.deepEqual(staff.map((s) => `${s.id}:${s.role}:${s.must_change_password}`), ["STF-001:chief_scientist:0", "STF-002:scientist:1", "STF-900:admin:0"]);
  d.prepare("INSERT INTO staff (id, lab_id, display_name, role) VALUES ('STF-010','LAB-001','New Tech','technician')").run();
  const triggers = (d.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'results_need%'").all() as { name: string }[]).map((t) => t.name);
  assert.deepEqual(triggers, ["results_need_approver"]);
  d.prepare("UPDATE results SET status = 'released', approved_by = 'STF-900' WHERE id = 'RES-001'").run();
  assert.throws(() => d.prepare("UPDATE results SET status = 'released', approved_by = 'STF-002' WHERE id = 'RES-001'").run(), /chief scientist or administrator/);
  assert.equal((d.prepare("PRAGMA foreign_key_check").all() as unknown[]).length, 0, "references to staff still resolve");
  assert.equal((d.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys, 1, "foreign keys are back on");
});
