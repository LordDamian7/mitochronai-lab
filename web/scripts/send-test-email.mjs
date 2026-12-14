// Delivers one pretend customer email to a local lab server, signed the way Resend signs its webhooks.
//   node scripts/send-test-email.mjs "Are you open on Saturday?" [from@example.com] [subject]
// Needs scripts/fake-resend.mjs running, and the server started with the same RESEND_WEBHOOK_SECRET and
// RESEND_API_URL=http://127.0.0.1:3901. LAB_URL defaults to http://127.0.0.1:3011.
import crypto from "node:crypto";

const [text = "Are you open on Saturday?", from = "customer@example.com", subject = "A question"] = process.argv.slice(2);
const LAB = process.env.LAB_URL ?? "http://127.0.0.1:3011";
const FAKE = process.env.RESEND_API_URL ?? "http://127.0.0.1:3901";
const secret = process.env.RESEND_WEBHOOK_SECRET ?? "";
if (!secret.startsWith("whsec_")) { console.error("Set RESEND_WEBHOOK_SECRET to the same whsec_ value the server uses."); process.exit(1); }

const id = `test-${crypto.randomUUID()}`;
await fetch(`${FAKE}/_test/${id}`, { method: "PUT", body: JSON.stringify({
  from, to: ["frontdesk@example.com"], subject, text, html: null, message_id: `<${id}@example.com>`,
  headers: { from }, attachments: [], authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
}) });
const body = JSON.stringify({ type: "email.received", created_at: new Date().toISOString(), data: { email_id: id, from, to: ["frontdesk@example.com"], subject } });
const ts = String(Math.floor(Date.now() / 1000)), msg = `msg_${crypto.randomUUID()}`;
const sig = crypto.createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${msg}.${ts}.${body}`).digest("base64");
const r = await fetch(`${LAB}/api/frontdesk/email`, { method: "POST", body, headers: { "content-type": "application/json", "svix-id": msg, "svix-timestamp": ts, "svix-signature": `v1,${sig}` } });
console.log(r.status, await r.text());
