// Gaya by email: signed webhooks only, automatic mail ignored, safe drafts, and nothing sent until staff press Send.
// Resend is replaced by a fake fetch, so no test talks to the internet.
import "./helpers.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

const SECRET = `whsec_${Buffer.alloc(24, 7).toString("base64")}`;
process.env.GAYA_EMAIL_ENABLED = "1";
process.env.RESEND_API_KEY = "test-resend-key-0001";
process.env.RESEND_WEBHOOK_SECRET = SECRET;
process.env.MCL_EMAIL_FROM = "frontdesk@example.com";

const { db } = await import("@/lib/db");
const em = await import("@/lib/email");
const fd = await import("@/lib/frontdesk");
const kb = await import("@/lib/knowledge");
const route = await import("@/app/api/frontdesk/email/route");

const ADMIN = { id: "STF-900", role: "admin" };
const INTERN = { id: "STF-900", role: "intern" };
const CHIEF = { id: "STF-900", role: "chief_scientist" };

// ── A fake Resend ──────────────────────────────────────────────────────────────────────────────────────────────
type Mail = { from: string; subject: string; text: string; headers?: Record<string, string>; message_id?: string; attachments?: { filename: string }[]; dmarc?: string };
const inbox = new Map<string, Mail>();
const sent: { body: Record<string, unknown>; headers: Record<string, string> }[] = [];
let sendFails = false;
const fake: typeof fetch = async (input, init) => {
  const url = String(input);
  const m = /\/emails\/receiving\/([\w-]+)$/.exec(url);
  if (m) {
    const e = inbox.get(m[1]);
    if (!e) return new Response("{}", { status: 404 });
    return Response.json({ object: "email", id: m[1], from: e.from, to: ["frontdesk@example.com"], subject: e.subject, text: e.text, html: null,
      message_id: e.message_id ?? `<${m[1]}@example.com>`, headers: { from: e.from, ...(e.headers ?? {}) }, attachments: e.attachments ?? [],
      authentication: { spf: "pass", dkim: "pass", dmarc: e.dmarc ?? "pass" } });
  }
  if (url.endsWith("/emails") && init?.method === "POST") {
    if (sendFails) return new Response("{}", { status: 500 });
    sent.push({ body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    return Response.json({ id: `sent-${sent.length}-0000` });
  }
  return new Response("{}", { status: 404 });
};
let n = 0;
async function deliver(mail: Mail) {
  const id = `email-${++n}-${crypto.randomUUID().slice(0, 8)}`;
  inbox.set(id, mail);
  const r = await fd.receiveEmail({ type: "email.received", data: { email_id: id } }, fake);
  return { id, r };
}
const draftOf = (convId: string) => fd.emailsOf(convId).find((e) => e.direction === "out" && e.status === "drafted")!;

function signed(body: string, secret = SECRET, ts = Math.floor(Date.now() / 1000)) {
  const id = `msg_${crypto.randomUUID()}`;
  const sig = crypto.createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
}
const post = (body: string, headers: Record<string, string>) =>
  route.POST(new Request("http://localhost/api/frontdesk/email", { method: "POST", body, headers: { "content-type": "application/json", ...headers } }));

// ── Signature ──────────────────────────────────────────────────────────────────────────────────────────────────

test("the webhook signature matches Svix's published example, and fails when anything changes", () => {
  const ex = { id: "msg_loFOjxBNrRLzqYUf", timestamp: "1731705121", signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" };
  const body = '{"event_type":"ping","data":{"success":true}}', key = "whsec_plJ3nmyCDGBKInavdOK15jsl";
  assert.equal(em.validWebhook(body, ex, key, 1731705121), true);
  assert.equal(em.validWebhook(body, { ...ex, signature: `v1,AAAA v2,zzz ${ex.signature}` }, key, 1731705121), true, "any one of several signatures");
  assert.equal(em.validWebhook(body.replace("true", "false"), ex, key, 1731705121), false, "changed body");
  assert.equal(em.validWebhook(body, ex, key, 1731705121 + 301), false, "older than 5 minutes");
  assert.equal(em.validWebhook(body, ex, SECRET, 1731705121), false, "wrong secret");
  assert.equal(em.validWebhook(body, { ...ex, signature: null }, key, 1731705121), false, "no signature");
});

test("the route refuses a forged or missing signature before reading the event, and stores nothing", async () => {
  const body = JSON.stringify({ type: "email.received", data: { email_id: "forged-0001" } });
  const before = (db().prepare("SELECT COUNT(*) n FROM email_messages").get() as { n: number }).n;
  assert.equal((await post(body, {})).status, 401);
  assert.equal((await post(body, signed(body, `whsec_${Buffer.alloc(24, 9).toString("base64")}`))).status, 401);
  assert.equal((await post(body, signed(body, SECRET, Math.floor(Date.now() / 1000) - 900))).status, 401);
  assert.equal((db().prepare("SELECT COUNT(*) n FROM email_messages").get() as { n: number }).n, before);
});

test("with email switched off, or on the public demo, the route answers 503", async () => {
  const body = JSON.stringify({ type: "email.received", data: { email_id: "off-00001" } });
  process.env.GAYA_EMAIL_ENABLED = "0";
  assert.equal((await post(body, signed(body))).status, 503);
  process.env.GAYA_EMAIL_ENABLED = "1";
  process.env.MCL_DEMO = "1";
  assert.equal(em.emailReady().ok, false);
  assert.equal((await post(body, signed(body))).status, 503);
  delete process.env.MCL_DEMO;
  assert.equal(em.emailReady().ok, true);
});

test("a signed event that isn't email.received is accepted and ignored", async () => {
  const body = JSON.stringify({ type: "email.sent", data: { email_id: "other-0001" } });
  const r = await post(body, signed(body));
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as { status: string }).status, "skipped");
});

// ── Drafts ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("a plain question gets Gaya's draft from the lab's records; nothing is sent", async () => {
  const { r } = await deliver({ from: "Ada Customer <ada@example.com>", subject: "Saturday", text: "Hello, are you open on Saturday?\n\nThanks\n-- \nAda" });
  assert.ok(r.ok && r.status === "stored");
  const c = fd.conversation(r.convId!)!;
  assert.equal(c.channel, "email");
  assert.equal(c.customer_email, "ada@example.com");
  const d = draftOf(c.id);
  assert.match(d.body, /^Hello Ada,/);
  assert.match(d.body, /open on Saturdays/);
  assert.match(d.body, /A member of staff checked this reply/);
  assert.equal(d.subject, "Re: Saturday");
  assert.equal(sent.length, 0);
  assert.equal(fd.inbox({ channel: "email" }).some((x) => x.id === c.id), true);
  assert.ok(db().prepare("SELECT 1 FROM audit_log WHERE action = 'frontdesk.email_received' AND entity_id = ?").get(c.id));
});

test("the same email delivered twice is stored once", async () => {
  const { id, r } = await deliver({ from: "twice@example.com", subject: "Prices", text: "How much is a lipid profile?" });
  assert.ok(r.ok && r.status === "stored");
  const again = await fd.receiveEmail({ type: "email.received", data: { email_id: id } }, fake);
  assert.ok(again.ok && again.status === "duplicate");
  assert.equal((db().prepare("SELECT COUNT(*) n FROM email_messages WHERE provider_id = ?").get(id) as { n: number }).n, 1);
});

test("auto-replies, mailing lists and no-reply senders get no conversation and no draft", async () => {
  const cases: Mail[] = [
    { from: "ooo@example.com", subject: "Out of office", text: "I'm away", headers: { "auto-submitted": "auto-replied" } },
    { from: "news@example.com", subject: "Newsletter", text: "Deals", headers: { "list-id": "<news.example.com>" } },
    { from: "no-reply@example.com", subject: "Receipt", text: "Thanks" },
    { from: "frontdesk@example.com", subject: "Loop", text: "Our own mail" },
  ];
  for (const m of cases) {
    const { id, r } = await deliver(m);
    assert.ok(r.ok && r.status === "ignored", m.subject);
    const row = db().prepare("SELECT conversation_id, status, body FROM email_messages WHERE provider_id = ?").get(id) as { conversation_id: string | null; status: string; body: string };
    assert.equal(row.conversation_id, null);
    assert.equal(row.status, "ignored");
    assert.equal(row.body, "", "an ignored email's text isn't kept");
  }
});

test("a request for a result gets the privacy answer, never data", async () => {
  const { r } = await deliver({ from: "res@example.com", subject: "My result", text: "Can you send my HIV result to this address please?" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  assert.match(d.body, /can't read results by email/);
  assert.doesNotMatch(d.body, /in chat|positive|negative/i);
});

test("an emergency gets the 112 line, is marked for staff, and logged as urgent", async () => {
  const { r } = await deliver({ from: "urgent@example.com", subject: "Help", text: "I have chest pain and can't breathe, can you test me?" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  assert.match(d.body, /112/);
  assert.equal(d.reason, "urgent");
  assert.equal(fd.conversation(r.convId!)!.outcome, "handed_off");
  assert.ok(db().prepare("SELECT 1 FROM audit_log WHERE action = 'frontdesk.email_urgent' AND entity_id = ?").get(r.convId!));
});

test("an emergency beats everything else in the email, even a result request", async () => {
  const { r } = await deliver({ from: "urgent2@example.com", subject: "My result", text: "Please send my malaria result. I also have chest pain right now." });
  assert.ok(r.ok);
  assert.match(draftOf(r.convId!).body, /112/);
});

test("customers by email get quotes from public documents only", async () => {
  assert.ok(kb.saveDocument({ title: "Sample rejection", kind: "sop", audience: "staff", text: "Sample rejection criteria\n\nReject a blood sample that is haemolysed or clotted in an EDTA tube." }, CHIEF).ok);
  assert.ok(kb.saveDocument({ title: "Results collection", kind: "policy", audience: "everyone", text: "Results collection policy\n\nPatients collect printed results at the front desk with the request receipt and a photo ID." }, CHIEF).ok);
  const a = await deliver({ from: "doc1@example.com", subject: "Samples", text: "When do you reject a haemolysed sample?" });
  assert.doesNotMatch(draftOf(a.r.ok ? a.r.convId! : "").body, /haemolysed or clotted/);
  const b = await deliver({ from: "doc2@example.com", subject: "Collecting", text: "What do I need to bring to collect printed results?" });
  assert.match(draftOf(b.r.ok ? b.r.convId! : "").body, /photo ID/);
});

test("attachments are listed but never opened, and a failed sender check is recorded", async () => {
  const { r } = await deliver({ from: "att@example.com", subject: "Form", text: "Here is my doctor's form. What time do you open?", attachments: [{ filename: "form.pdf" }], dmarc: "fail" });
  assert.ok(r.ok);
  const row = fd.emailsOf(r.convId!).find((e) => e.direction === "in")!;
  assert.equal(row.attachments, "form.pdf");
  assert.equal(em.senderFailed(row.sender_check), true);
});

// ── Threads and limits ─────────────────────────────────────────────────────────────────────────────────────────

test("a reply to our email joins the same conversation", async () => {
  const first = await deliver({ from: "thread@example.com", subject: "Hours", text: "When do you open?", message_id: "<first-1@example.com>" });
  assert.ok(first.r.ok);
  // From a different address, so only the References header can match it.
  const second = await deliver({ from: "thread.other@example.com", subject: "Re: Hours", text: "And on Sunday?", headers: { "in-reply-to": "<our-reply@example.com>", references: "<first-1@example.com> <our-reply@example.com>" } });
  assert.ok(second.r.ok);
  assert.equal(second.r.convId, first.r.convId);
});

test("one sender gets at most 3 drafted replies a day", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const { r } = await deliver({ from: "busy@example.com", subject: `Q${i}`, text: "Are you open on Monday?" });
    assert.ok(r.ok);
    ids.push(r.convId!);
  }
  const c = ids[0];
  assert.ok(ids.every((x) => x === c), "same conversation");
  assert.equal(fd.emailsOf(c).filter((e) => e.direction === "out").length, 3);
  assert.equal(fd.conversation(c)!.outcome, "handed_off");
});

// ── Sending ────────────────────────────────────────────────────────────────────────────────────────────────────

test("only front-desk staff can send; the reply is threaded and sent once", async () => {
  const { r } = await deliver({ from: "send@example.com", subject: "Address", text: "Where are you located?", message_id: "<cust-77@example.com>" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  assert.match((await fd.sendEmailReply(d.id, d.body, INTERN, fake) as { reason: string }).reason, /Interns/);
  assert.equal(sent.length, 0);
  assert.deepEqual(await fd.sendEmailReply(d.id, d.body, ADMIN, fake), { ok: true });
  assert.equal(sent.length, 1);
  const s = sent[0];
  assert.equal(s.body.from, "frontdesk@example.com");
  assert.deepEqual(s.body.to, ["send@example.com"]);
  assert.equal(s.body.subject, "Re: Address");
  assert.equal((s.body.headers as Record<string, string>)["In-Reply-To"], "<cust-77@example.com>");
  assert.equal(s.headers["Idempotency-Key"], `mcl-email-${d.id}`);
  assert.match((await fd.sendEmailReply(d.id, d.body, ADMIN, fake) as { reason: string }).reason, /already dealt with/);
  assert.equal(sent.length, 1);
  assert.equal(fd.conversation(r.convId!)!.outcome, "answered");
  const last = fd.messagesOf(r.convId!).at(-1)!;
  assert.equal(last.speaker, "gaya");
  assert.ok(db().prepare("SELECT 1 FROM audit_log WHERE action = 'frontdesk.email_sent' AND entity_id = ?").get(r.convId!));
});

test("an edited reply is recorded as the staff member's", async () => {
  const { r } = await deliver({ from: "edit@example.com", subject: "Prices", text: "How much is a full blood count?" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  assert.ok((await fd.sendEmailReply(d.id, `${d.body}\n\nWe also open early on Mondays.`, ADMIN, fake)).ok);
  assert.equal(fd.messagesOf(r.convId!).at(-1)!.speaker, "staff");
});

test("a failed send keeps the draft and says nothing went out", async () => {
  const { r } = await deliver({ from: "fail@example.com", subject: "Hours", text: "Are you open today?" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  sendFails = true;
  const res = await fd.sendEmailReply(d.id, d.body, ADMIN, fake);
  sendFails = false;
  assert.match((res as { reason: string }).reason, /Nothing went out/);
  assert.equal(draftOf(r.convId!).status, "drafted");
  assert.ok(db().prepare("SELECT 1 FROM audit_log WHERE action = 'frontdesk.email_send_failed' AND entity_id = ?").get(r.convId!));
});

test("a discarded draft is never sent and is audited", async () => {
  const { r } = await deliver({ from: "discard@example.com", subject: "Hi", text: "Are you open on Friday?" });
  assert.ok(r.ok);
  const d = draftOf(r.convId!);
  const before = sent.length;
  assert.deepEqual(fd.discardEmailReply(d.id, ADMIN), { ok: true });
  assert.match((await fd.sendEmailReply(d.id, d.body, ADMIN, fake) as { reason: string }).reason, /already dealt with/);
  assert.equal(sent.length, before);
  assert.ok(db().prepare("SELECT 1 FROM audit_log WHERE action = 'frontdesk.email_discarded' AND entity_id = ?").get(r.convId!));
});

// ── Cleaning ───────────────────────────────────────────────────────────────────────────────────────────────────

test("quoted history, signatures and HTML are stripped from the customer's text", async () => {
  assert.equal(em.cleanBody("Is the lab open?\n\nOn Mon, 1 Dec 2026 at 09:00, Lab <frontdesk@example.com> wrote:\n> old text"), "Is the lab open?");
  assert.equal(em.cleanBody("Thanks\n-- \nAda Customer\n0800 000 0000"), "Thanks");
  assert.equal(em.cleanBody("", "<html><style>p{}</style><p>Hello&nbsp;there</p><blockquote>old</blockquote></html>"), "Hello there");
  assert.equal(em.addressOf("Ada <Ada@Example.com>"), "ada@example.com");
  const bare = await deliver({ from: "plain@example.com", subject: "Hi", text: "Are you open on Tuesday?" });
  assert.equal(fd.conversation(bare.r.ok ? bare.r.convId! : "")!.customer_name, null, "a bare address is not a name");
});
