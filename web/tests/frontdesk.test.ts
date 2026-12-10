// Gaya's front desk: safe answers, customer booking to a draft that staff must verify, phone-call import, and
// read-only payments.
import "./helpers.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const { db } = await import("@/lib/db");
const { ruleAnswer, answer, panelsIn } = await import("@/lib/assistant");
const fd = await import("@/lib/frontdesk");
const pay = await import("@/lib/payments");

const ADMIN = { id: "STF-900", role: "admin" };
const INTERN = { id: "STF-900", role: "intern" };

test("an emergency is sent to emergency care, for customers and staff", () => {
  for (const who of ["customer", "staff"] as const) {
    const r = ruleAnswer("I have chest pain and can't breathe", who)!;
    assert.equal(r.kind, "urgent");
    assert.match(r.text, /112/);
    assert.equal(r.handoff, true);
  }
});

test("Gaya won't interpret a result or diagnose", () => {
  for (const q of ["What does my result mean?", "is my glucose high", "Do I have diabetes?", "What medicine should I take?"]) {
    const r = ruleAnswer(q, "customer")!;
    assert.equal(r.kind, "no_interpretation", q);
    assert.doesNotMatch(r.text, /normal range is|you have/i);
  }
});

test("lab facts come from the lab's own records: closed on Sunday, open on Saturday", () => {
  assert.match(ruleAnswer("Are you open on Sunday?", "customer")!.text, /closed on Sundays/);
  assert.match(ruleAnswer("are you open saturday", "customer")!.text, /open on Saturdays, 08:00–18:00/);
});

test("prices and fasting come from the catalogue and price list", () => {
  const p = ruleAnswer("How much is a fasting lipid profile?", "customer")!;
  assert.match(p.text, /Fasting lipid profile: ₦12,000/);
  assert.deepEqual(p.sources, ["Lab price list"]);
  assert.match(ruleAnswer("Do I need to fast for a lipid profile?", "customer")!.text, /needs you to fast/);
  assert.match(ruleAnswer("Do I need to fast for malaria test?", "customer")!.text, /doesn't need fasting/);
  assert.deepEqual(panelsIn("full blood count and malaria").map((x) => x.code).sort(), ["FBC", "MAL"]);
});

test("a question Gaya can't answer from the lab's records gets no guess", async () => {
  const r = await answer("Does the lab offer home visits in Abuja?", "customer");
  assert.equal(r.kind, "unknown");
  assert.match(r.text, /won't guess/);
});

test("staff chat keeps a transcript", async () => {
  const r = await fd.staffAsk(ADMIN.id, null, "How do I approve a report?");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.match(r.reply.text, /Approve and send/);
  assert.deepEqual(fd.messagesOf(r.convId).map((m) => m.speaker), ["staff", "gaya"]);
});

let draftId = "";
test("a customer books by chat: consent first, then a draft that waits for staff", () => {
  const s = fd.publicTurn(null, "book");
  assert.ok(s.ok);
  if (!s.ok) return;
  assert.equal(s.step, "consent");
  const send = (t: string) => { const r = fd.publicTurn(s.key, "message", t); assert.ok(r.ok, t); return r as Extract<typeof r, { ok: true }>; };
  send("Yes, I agree");
  assert.equal(send("x").turns.at(-1)!.text, "Please type your full name (letters only, up to 80 characters).");
  send("Ngozi Test Person");
  send("Female");
  assert.match(send("2090-01-01").turns.at(-1)!.text, /date of birth/);
  send("1991-03-04");
  send("0803 123 4567");
  send("skip");
  assert.match(send("vitamin c").turns.at(-1)!.text, /couldn't match/);
  send("fasting blood glucose");
  assert.match(send("Sunday").turns.at(-1)!.text, /closed on Sundays/);
  send("Monday");
  const c = send("None");
  assert.equal(c.step, "confirm");
  assert.match(c.turns.at(-1)!.text, /Fasting blood glucose/);
  const done = send("Yes, send it");
  assert.match(done.turns.at(-1)!.text, /Nothing is booked until they confirm/);
  const d = fd.draftsToVerify().at(-1)!;
  assert.equal(d.status, "to_verify");
  assert.equal(d.panels, "FBG");
  draftId = d.id;
  assert.equal((db().prepare("SELECT COUNT(*) n FROM orders WHERE requested_by = 'Self (booked with Gaya)'").get() as { n: number }).n, 0, "nothing reaches the worklist before staff accept");
});

test("an emergency interrupts a booking", () => {
  const s = fd.publicTurn(null, "book");
  assert.ok(s.ok);
  if (!s.ok) return;
  const r = fd.publicTurn(s.key, "message", "my child has collapsed");
  assert.ok(r.ok);
  if (r.ok) assert.match(r.turns.at(-1)!.text, /emergency/);
});

test("a made-up chat key is refused", () => {
  const r = fd.publicTurn("not-a-real-key-at-all-xxxxx", "message", "hi");
  assert.equal(r.ok, false);
});

test("only staff who may accept drafts can; acceptance makes a normal request once", () => {
  assert.equal(fd.acceptDraft(draftId, { collected_at: new Date().toISOString() }, INTERN).ok, false);
  const r = fd.acceptDraft(draftId, { collected_at: new Date().toISOString() }, ADMIN);
  assert.ok(r.ok);
  if (!r.ok) return;
  const o = db().prepare("SELECT requested_by, status FROM orders WHERE id = ?").get(r.orderId) as { requested_by: string; status: string };
  assert.equal(o.requested_by, "Self (booked with Gaya)");
  assert.equal(fd.acceptDraft(draftId, { collected_at: new Date().toISOString() }, ADMIN).ok, false, "can't accept twice");
});

test("rejecting a draft needs a reason", () => {
  const s = fd.publicTurn(null, "book");
  if (!s.ok) throw new Error("start");
  for (const t of ["yes", "Emeka Test", "Male", "1980-01-01", "0803 000 0000", "skip", "malaria", "Tuesday", "none", "yes"]) fd.publicTurn(s.key, "message", t);
  const d = fd.draftsToVerify().at(-1)!;
  assert.equal(fd.rejectDraft(d.id, "", ADMIN).ok, false);
  assert.ok(fd.rejectDraft(d.id, "Duplicate booking", ADMIN).ok);
});

test("a phone call is saved once, with its transcript", () => {
  const call = { ref: "room-test-1", started_at: "2026-12-10T09:00:00Z", ended_at: "2026-12-10T09:01:10Z", caller_phone: "0800 000 1111", topic: "Hours",
    turns: [{ speaker: "gaya" as const, text: "Hello" }, { speaker: "caller" as const, text: "Are you open?" }] };
  const a = fd.importCall(call), b = fd.importCall(call);
  assert.ok(a.ok && b.ok);
  if (!a.ok || !b.ok) return;
  assert.equal(b.duplicate, true);
  assert.equal(a.id, b.id);
  assert.equal(fd.conversation(a.id)!.duration_s, 70);
  assert.deepEqual(fd.messagesOf(a.id).map((m) => m.speaker), ["gaya", "customer"]);
  assert.equal(fd.importCall({ ...call, ref: "x" }).ok, false);
  assert.equal(fd.importCall({ ...call, ref: "room-test-2", turns: [{ speaker: "robot" as "gaya", text: "hi" }] }).ok, false);
});

test("a call is accepted only with Gaya Voice's signature", () => {
  const secret = "s".repeat(40), body = '{"ref":"a"}';
  const sig = crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(fd.validCallSignature(body, `sha256=${sig}`, secret), true);
  assert.equal(fd.validCallSignature(body + " ", `sha256=${sig}`, secret), false);
  assert.equal(fd.validCallSignature(body, sig, "short"), false, "a weak secret switches imports off");
  assert.equal(fd.validCallSignature(body, null, secret), false);
});

test("payments: only GET requests are made, amounts are in naira, and the key isn't stored", async () => {
  const seen: { url: string; method?: string }[] = [];
  const fake = async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method });
    return new Response(JSON.stringify({ data: [{ id: 7, reference: "ORD-001-x", amount: 250000, status: "success", paid_at: "2026-12-10T10:00:00Z", channel: "card", currency: "NGN", customer: { email: "a@example.com" } }] }));
  };
  const rows = await pay.fetchPaystack("sk_test_secret", fake);
  assert.ok(seen.every((s) => s.method === "GET"));
  assert.equal(rows[0].amount_ngn, 2500);
  assert.doesNotMatch(JSON.stringify(rows), /sk_test_secret/);
});

test("the payments code has no way to move money", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "lib", "payments.ts"), "utf8");
  assert.doesNotMatch(src, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(src, /\/(refund|transfer|charge|transaction\/initialize)/);
});

test("a payment is matched by the request ID in its reference", () => {
  const o = db().prepare("SELECT id FROM orders LIMIT 1").get() as { id: string };
  assert.equal(pay.matchPayment({ reference: `pay-${o.id}`, customer_email: null, amount_ngn: 1, paid_at: null }).order_id, o.id);
  assert.equal(pay.matchPayment({ reference: "nothing", customer_email: null, amount_ngn: 1, paid_at: null }).order_id, null);
});

test("without a key, no payment platform is connected", async () => {
  delete process.env.MCL_PAYSTACK_SECRET;
  assert.equal(pay.paymentsProvider(), null);
  const r = await pay.syncPayments(ADMIN);
  assert.equal(r.ok, false);
});

test("lab facts for Gaya Voice: public details and every test with its price", async () => {
  const { labFacts } = await import("@/lib/facts");
  const f = labFacts();
  assert.ok(f.name && f.working_days && f.opening_time && f.closing_time);
  assert.ok(f.tests.length > 5);
  for (const t of f.tests) assert.ok(t.code && t.name && t.price_ngn > 0 && typeof t.fasting === "boolean");
  assert.equal(JSON.stringify(f).match(/password|email|patient/i), null);
});

test("a call signed the way Gaya Voice signs it is accepted", () => {
  const secret = "v".repeat(40);
  const body = JSON.stringify({ ref: "gv-test-room-1", started_at: "2026-12-10T09:00:00Z", ended_at: "2026-12-10T09:00:07.200000Z",
    turns: [{ at: "2026-12-10T09:00:00Z", speaker: "gaya", text: "Hello." }, { at: "2026-12-10T09:00:03.500000Z", speaker: "caller", text: "Open Saturday?" }] });
  // Same recipe as gaya_voice/webapp.py sign(): "sha256=" + hex HMAC-SHA256 of the exact body bytes.
  const sig = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(fd.validCallSignature(body, sig, secret), true);
  const r = fd.importCall(JSON.parse(body));
  assert.ok(r.ok);
});

test("questions with a value are treated as asking for interpretation; ordinary questions aren't", () => {
  for (const q of ["Is my glucose of 9 mmol/L high?", "is a HbA1c of 7% bad"]) assert.equal(ruleAnswer(q, "customer")!.kind, "no_interpretation", q);
  for (const q of ["Is the lab open on Sunday?", "Is it okay to eat before a lipid profile?", "How much is a lipid profile?"]) assert.notEqual(ruleAnswer(q, "customer")?.kind, "no_interpretation", q);
});
