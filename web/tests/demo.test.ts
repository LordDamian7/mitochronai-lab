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
const { DEMO_LAB, demoContactProblem, ipFrom } = await import("@/lib/demo");
const { allow, recent } = await import("@/lib/ratelimit");
const { confirmAdmin } = await import("@/lib/override");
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

test("demo text fields have length limits and the database has a size cap", () => {
  const base = { sex: "F", date_of_birth: "1990-01-01", email: "", phone: "", risk_factors: [] as string[] };
  assert.match((registerPatient({ ...base, full_name: "A".repeat(81) }, ADMIN.id) as { reason: string }).reason, /80 characters/);
  assert.equal((db().prepare("PRAGMA max_page_count").get() as { max_page_count: number }).max_page_count, 131072);
});

test("the override password lock belongs to one visitor in the demo", () => {
  for (let i = 0; i < LOCK_AFTER; i++) confirmAdmin(ADMIN, "not the password", "203.0.113.50");
  assert.match((confirmAdmin(ADMIN, "not the password", "203.0.113.50") as { reason: string }).reason, /Too many wrong passwords/);
  assert.match((confirmAdmin(ADMIN, "not the password", "198.51.100.50") as { reason: string }).reason, /isn't right/);
});

test("request limits count per visitor and window", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.ok(allow("t", "203.0.113.1", 3, 60_000, t0 + i));
  assert.equal(allow("t", "203.0.113.1", 3, 60_000, t0 + 10), false);
  assert.ok(allow("t", "198.51.100.1", 3, 60_000, t0 + 10));
  assert.equal(recent("t", "203.0.113.1", 60_000, t0 + 61_000), 0);
});

test("the visitor's address comes only from a header the host controls", () => {
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  delete process.env.MCL_IP_HEADER; delete process.env.MCL_TRUST_PROXY;
  assert.equal(ipFrom(h({ "x-forwarded-for": "1.2.3.4" })), "local");
  process.env.MCL_TRUST_PROXY = "1";
  assert.equal(ipFrom(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" })), "203.0.113.7");
  process.env.MCL_IP_HEADER = "true-client-ip";
  assert.equal(ipFrom(h({ "true-client-ip": "198.51.100.9", "x-forwarded-for": "6.6.6.6" })), "198.51.100.9");
  delete process.env.MCL_IP_HEADER; delete process.env.MCL_TRUST_PROXY;
});

test("the demo wipes itself after its reset interval", () => {
  const patients = () => (db().prepare("SELECT COUNT(*) n FROM patients").get() as { n: number }).n;
  const before = patients();
  globalThis.__mclDemoBorn = Date.now() - 25 * 3.6e6;
  assert.ok(patients() < before, "the patient added earlier is gone");
  assert.ok(Date.now() - (globalThis.__mclDemoBorn ?? 0) < 60_000);
});

test("the reset script refuses to run outside the demo", () => {
  const script = path.join(process.cwd(), "scripts", "demo-reset.mjs");
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, MCL_DEMO: "0" }, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Refused/);
});
