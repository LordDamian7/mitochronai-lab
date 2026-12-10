import "./helpers.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { db } from "@/lib/db";
import { saveResults } from "@/lib/entry";
import { currentReport, order, resultsFor } from "@/lib/lab";
import { overrideApprove, overrideWithdraw } from "@/lib/override";
import { equipmentRegister, itemsOf, purchase, recordPurchase, type LineInput } from "@/lib/purchases";
import { addStaff, dayList, dutyByDay, salaries, setRoster, setSalaries } from "@/lib/staff";

const ADMIN = { id: "STF-900", role: "admin" }, CHIEF = { id: "STF-001", role: "chief_scientist" }, SCI = { id: "STF-002", role: "scientist" };
// The demo administrator's password, from the same seed file the database was built from.
const ADMIN_PW = (JSON.parse(readFileSync(path.join(process.cwd(), "seed", "demo-users.json"), "utf8")).users as { staff_id: string; password: string }[]).find((u) => u.staff_id === "STF-900")!.password;
const audits = (action: string) => (db().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = ?").get(action) as { n: number }).n;
const blank: LineInput = { category: "", reagent_id: "", description: "", lot_no: "", expiry: "", serial_no: "", qty: "", unit_cost: "" };

// ── Staff: new roles, pay, duty ───────────────────────────────────────────────
test("the four new roles can be given to staff", () => {
  for (const [role, user] of [["technician", "tech.one"], ["intern", "intern.one"], ["assistant", "assist.one"], ["undergraduate", "student.one"]] as const) {
    const r = addStaff({ display_name: `Test ${role}`, username: user, role }, ADMIN);
    assert.ok(r.ok, `${role}: ${(r as { reason?: string }).reason}`);
    assert.equal((db().prepare("SELECT role FROM staff WHERE id = ?").get(r.id) as { role: string }).role, role);
  }
});

test("pay is set per role by a manager only, and every change is audited", () => {
  assert.equal(setSalaries({ technician: "90000" }, SCI).ok, false);
  const r = setSalaries({ scientist: "₦150,000", technician: "90000", intern: "40000" }, ADMIN);
  assert.ok(r.ok && r.changed === 3);
  assert.deepEqual(salaries(), { scientist: 150000, technician: 90000, intern: 40000 });
  assert.equal(audits("staff.salary"), 3);
  assert.equal(setSalaries({ scientist: "abc" }, ADMIN).ok, false);
  assert.ok(setSalaries({ scientist: "150000", technician: "", intern: "40000" }, CHIEF).ok, "an empty box clears the amount");
  assert.equal(salaries().technician, undefined);
});

test("the roster is shown per weekday, with names in order of seniority", () => {
  const add = addStaff({ display_name: "Roster Tech", username: "roster.tech", role: "technician" }, ADMIN);
  assert.ok(add.ok);
  assert.ok(setRoster(add.id, [1, 3], ADMIN).ok);
  const duty = dutyByDay();
  assert.ok(duty[1].some((p) => p.id === add.id) && duty[3].some((p) => p.id === add.id) && !duty[2].some((p) => p.id === add.id));
  assert.equal(dayList([3, 1, 5]), "Monday, Wednesday and Friday");
  assert.equal(dayList([6]), "Saturday");
});

// ── Administrator override ────────────────────────────────────────────────────
test("only the administrator, with the right password, can override; wrong passwords are counted", () => {
  const o = (db().prepare("SELECT id FROM orders WHERE status = 'awaiting_approval' LIMIT 1").get() as { id: string }).id;
  assert.match((overrideApprove(o, CHIEF, ADMIN_PW) as { reason: string }).reason, /Only the lab administrator/);
  assert.match((overrideApprove(o, SCI, ADMIN_PW) as { reason: string }).reason, /Only the lab administrator/);
  assert.match((overrideApprove(o, ADMIN, "wrong password") as { reason: string }).reason, /isn't right/);
  assert.equal(audits("override.refused"), 1);
  assert.equal((db().prepare("SELECT COUNT(*) n FROM login_failures WHERE username = 'lab.admin'").get() as { n: number }).n, 1);
  assert.equal(order(o)!.status, "awaiting_approval", "nothing changed");
});

test("the administrator can approve a request without a preview, and over Gaya's hold", () => {
  const o = (db().prepare("SELECT id FROM orders WHERE status = 'awaiting_approval' LIMIT 1").get() as { id: string }).id;
  const r = overrideApprove(o, ADMIN, ADMIN_PW, "chief away");
  assert.ok(r.ok, (r as { reason?: string }).reason);
  assert.equal(order(o)!.status, "released");
  const rep = currentReport(o)!;
  assert.equal(rep.status, "final");
  assert.equal(rep.approved_by, "STF-900");
  assert.ok(resultsFor(o).every((x) => x.status === "released" && x.approved_by === "STF-900"));
  assert.match((db().prepare("SELECT detail FROM audit_log WHERE action = 'override.approved' ORDER BY id DESC").get() as { detail: string }).detail, /administrator override.*Reason: chief away/);
  assert.equal(overrideApprove(o, ADMIN, ADMIN_PW).ok, false, "already released");
});

test("the database still refuses a release approved by anyone but a chief or the administrator", () => {
  const o = (db().prepare("SELECT id FROM orders WHERE status = 'awaiting_approval' LIMIT 1").get() as { id: string }).id;
  assert.throws(() => db().prepare("UPDATE results SET status = 'released', approved_by = 'STF-002' WHERE order_id = ?").run(o), /chief scientist or administrator/);
});

test("the administrator can withdraw a released report; it's kept as superseded and Gaya checks again", () => {
  const o = (db().prepare("SELECT id FROM orders WHERE status = 'released' LIMIT 1").get() as { id: string }).id;
  const before = currentReport(o)!;
  assert.equal(overrideWithdraw(o, SCI, ADMIN_PW).ok, false);
  const r = overrideWithdraw(o, ADMIN, ADMIN_PW, "wrong patient");
  assert.ok(r.ok, (r as { reason?: string }).reason);
  assert.notEqual(order(o)!.status, "released");
  assert.equal((db().prepare("SELECT status FROM reports WHERE id = ?").get(before.id) as { status: string }).status, "superseded");
  assert.ok(resultsFor(o).every((x) => x.status !== "released" && x.released_at === null));
  assert.equal(audits("override.withdrawn"), 1);
});

test("a released result can be corrected only through the administrator's override", () => {
  const o = (db().prepare("SELECT o.id FROM orders o WHERE o.status = 'released' AND NOT EXISTS (SELECT 1 FROM results r WHERE r.order_id = o.id AND r.test_code = 'MANTOUX') LIMIT 1").get() as { id: string }).id;
  const entries = Object.fromEntries(resultsFor(o).map((r) => [r.test_code, r.value_text ?? (r.value_numeric === null ? "" : String(r.value_numeric))]));
  for (const r of resultsFor(o)) if (r.flag === "POS" || r.flag === "NEG") entries[r.test_code] = r.flag;
  assert.match((saveResults(o, entries, null, null, "STF-002") as { reason: string }).reason, /closed/);
  assert.match((saveResults(o, entries, null, null, "STF-002", { reopenReleased: SCI }) as { reason: string }).reason, /closed/);
  const r = saveResults(o, entries, null, null, "STF-900", { reopenReleased: ADMIN });
  assert.ok(r.ok, (r as { reason?: string }).reason);
  assert.notEqual(order(o)!.status, "released");
  assert.ok(audits("override.withdrawn") >= 1 && audits("results.corrected") >= 1);
});

// ── Purchases ─────────────────────────────────────────────────────────────────
test("a delivery of a reagent and a microscope makes an invoice, a receipt, a quarantined lot and an equipment entry", () => {
  const reagent = (db().prepare("SELECT id, name FROM reagents ORDER BY id LIMIT 1").get() as { id: string; name: string });
  const r = recordPurchase({ supplier: "Awka Lab Supplies", supplier_contact: "0803 000 0000", supplier_ref: "DN-77", payment_method: "Bank transfer", amount_paid: "", note: "",
    lines: [{ ...blank, category: "reagent", reagent_id: reagent.id, lot_no: "lt-9001", expiry: "2030-01-31", qty: "2", unit_cost: "₦12,500" },
      { ...blank, category: "equipment", description: "Binocular microscope, Olympus CX23", serial_no: "CX23-55", qty: "1", unit_cost: "450000" }, blank] }, "STF-900");
  assert.ok(r.ok, (r as { reason?: string }).reason);
  const p = purchase(r.id)!, items = itemsOf(r.id);
  assert.equal(items.length, 2);
  assert.equal(items[0].description, reagent.name);
  assert.equal(p.amount_paid_ngn, 2 * 12500 + 450000, "empty amount = paid in full");
  assert.equal((db().prepare("SELECT qa_status FROM reagent_lots WHERE reagent_id = ? AND lot_no = 'LT-9001'").get(reagent.id) as { qa_status: string }).qa_status, "quarantine");
  assert.ok(equipmentRegister().some((e) => e.serial_no === "CX23-55"));
  assert.equal(audits("purchase.recorded"), 1);
});

test("a bad delivery saves nothing", () => {
  const reagent = (db().prepare("SELECT id FROM reagents ORDER BY id LIMIT 1").get() as { id: string }).id;
  const n = () => (db().prepare("SELECT COUNT(*) n FROM purchases").get() as { n: number }).n, start = n();
  assert.match((recordPurchase({ supplier: "X Ltd", supplier_contact: "", supplier_ref: "", payment_method: "Cash", amount_paid: "", note: "",
    lines: [{ ...blank, category: "device", description: "Centrifuge", qty: "1", unit_cost: "1000" }, { ...blank, category: "reagent", reagent_id: reagent, qty: "1", unit_cost: "1" }] }, "STF-900") as { reason: string }).reason, /lot number and expiry/);
  assert.match((recordPurchase({ supplier: "X Ltd", supplier_contact: "", supplier_ref: "", payment_method: "Cash", amount_paid: "5000", note: "",
    lines: [{ ...blank, category: "consumable", description: "Gloves", qty: "1", unit_cost: "1000" }] }, "STF-900") as { reason: string }).reason, /more than the delivery total/);
  assert.equal(n(), start);
  const credit = recordPurchase({ supplier: "Y Ltd", supplier_contact: "", supplier_ref: "", payment_method: "On credit (pay later)", amount_paid: "", note: "",
    lines: [{ ...blank, category: "consumable", description: "Slides", qty: "3", unit_cost: "500" }] }, "STF-900");
  assert.ok(credit.ok && purchase(credit.id)!.amount_paid_ngn === 0, "on credit: nothing paid yet");
});
