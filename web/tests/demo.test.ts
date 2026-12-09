// The public demo switch (MCL_DEMO=1): fictional lab, made-up contact details only, no account or model changes,
// lock-outs per visitor, and no patient names in the audit log.
import "./helpers.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

process.env.MCL_DEMO = "1";
const { db } = await import("@/lib/db");
const { lab } = await import("@/lib/lab");
const { registerPatient } = await import("@/lib/entry");
const { DEMO_LAB, demoContactProblem } = await import("@/lib/demo");
const { requestDownload, chooseModel, testDraft } = await import("@/lib/localmodel");
const { lockedUntil, recordFailure, LOCK_AFTER } = await import("@/lib/security");

const ADMIN = { id: "STF-900", role: "admin" };
const lastAudit = () => db().prepare("SELECT action, detail FROM audit_log ORDER BY id DESC LIMIT 1").get() as { action: string; detail: string };

test("the demo shows a fictional lab, never the real one", () => {
  assert.equal(lab().name, DEMO_LAB.name);
  assert.equal(lab().phone, DEMO_LAB.phone);
});

test("a demo patient must have made-up contact details", () => {
  const base = { full_name: "Ada Test Person", sex: "F", date_of_birth: "1990-01-01", risk_factors: [] as string[] };
  assert.match((registerPatient({ ...base, email: "someone@mail.test", phone: "" }, ADMIN.id) as { reason: string }).reason, /@example\.com/);
  assert.match((registerPatient({ ...base, email: "", phone: "08031234567" }, ADMIN.id) as { reason: string }).reason, /0800 000 1234/);
  assert.equal(demoContactProblem("ada@example.org", "0800 000 4321"), null);
  const ok = registerPatient({ ...base, email: "ada@example.com", phone: "0800 000 1234" }, ADMIN.id);
  assert.ok(ok.ok);
});

test("the audit log records the patient's lab ID, not their name", () => {
  const a = lastAudit();
  assert.equal(a.action, "patient.registered");
  assert.doesNotMatch(a.detail, /Ada/);
});

test("model downloads, choices and test drafts are off in the demo", async () => {
  assert.match((requestDownload("qwen3:4b", true, ADMIN) as { reason: string }).reason, /Disabled in the public demo/);
  assert.match(((await chooseModel("qwen3:4b", ADMIN)) as { reason: string }).reason, /Disabled in the public demo/);
  assert.match(((await testDraft(ADMIN)) as { reason: string }).reason, /Disabled in the public demo/);
});

test("in the demo a lock-out belongs to one visitor, not to the account", () => {
  for (let i = 0; i < LOCK_AFTER; i++) recordFailure("chief.gram@203.0.113.9");
  assert.ok(lockedUntil("chief.gram@203.0.113.9"));
  assert.equal(lockedUntil("chief.gram@198.51.100.7"), null);
  assert.equal(lockedUntil("chief.gram"), null);
});

test("the reset script refuses to run outside the demo", () => {
  const script = path.join(process.cwd(), "scripts", "demo-reset.mjs");
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, MCL_DEMO: "0" }, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Refused/);
});
