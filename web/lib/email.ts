import crypto from "node:crypto";
import { isDemo } from "./demo";

/**
 * Gaya by email, the provider side (Resend). This file only checks, fetches, cleans and sends; what Gaya says and who may
 * send it live in lib/frontdesk.ts.
 *
 * Settings (server environment, never in the repo):
 *   GAYA_EMAIL_ENABLED=1     switch email on (it is off by default, and always off on the public demo)
 *   RESEND_API_KEY           reads received emails and sends replies
 *   RESEND_WEBHOOK_SECRET    "whsec_…", proves a webhook came from Resend
 *   MCL_EMAIL_FROM           the front-desk address replies come from, e.g. frontdesk@example.com
 *   GAYA_EMAIL_DAILY_CAP     most replies sent per day (default 50)
 *   RESEND_API_URL           testing only: a stand-in Resend on 127.0.0.1 (any other address is ignored)
 */
export type Fetcher = typeof fetch;

/** Resend's API. RESEND_API_URL may point at a stand-in on this computer only (scripts/fake-resend.mjs), for testing. */
const RESEND_API = (() => {
  const u = (process.env.RESEND_API_URL ?? "").trim().replace(/\/$/, "");
  return /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(u) ? u : "https://api.resend.com";
})();
const TOLERANCE_S = 5 * 60;

export const emailSettings = () => {
  const from = (process.env.MCL_EMAIL_FROM ?? "").trim();
  return {
    on: process.env.GAYA_EMAIL_ENABLED === "1" && !isDemo(),
    hasApiKey: (process.env.RESEND_API_KEY ?? "").length > 8,
    hasWebhookSecret: /^whsec_[A-Za-z0-9+/=]{16,}$/.test(process.env.RESEND_WEBHOOK_SECRET ?? ""),
    from: /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(from) ? from.toLowerCase() : "",
    dailyCap: Math.min(500, Math.max(1, Number(process.env.GAYA_EMAIL_DAILY_CAP) || 50)),
  };
};

/** Ready to receive and send: switched on and every setting present. */
export function emailReady(): { ok: true } | { ok: false; reason: string } {
  const s = emailSettings();
  if (!s.on) return { ok: false, reason: "Email is switched off on this server." };
  const missing = [!s.hasApiKey && "RESEND_API_KEY", !s.hasWebhookSecret && "RESEND_WEBHOOK_SECRET", !s.from && "MCL_EMAIL_FROM"].filter(Boolean);
  return missing.length ? { ok: false, reason: `Email isn't set up: ${missing.join(", ")} missing on the server.` } : { ok: true };
}

// ── Webhook signature (Svix, used by Resend) ──────────────────────────────────────────────────────────────────────

/**
 * Checks a webhook: HMAC-SHA256 over "id.timestamp.body" with the base64 key after "whsec_", base64 output. The header
 * may hold several space-separated "v1,<sig>" values; one match is enough. Older or future-dated than 5 minutes fails.
 */
export function validWebhook(raw: string, h: { id: string | null; timestamp: string | null; signature: string | null },
  secret = process.env.RESEND_WEBHOOK_SECRET ?? "", nowS = Math.floor(Date.now() / 1000)): boolean {
  if (!h.id || !h.timestamp || !h.signature || !secret.startsWith("whsec_")) return false;
  const ts = Number(h.timestamp);
  if (!/^\d{9,11}$/.test(h.timestamp) || Math.abs(nowS - ts) > TOLERANCE_S) return false;
  let key: Buffer;
  try { key = Buffer.from(secret.slice("whsec_".length), "base64"); } catch { return false; }
  if (key.length < 16) return false;
  const want = Buffer.from(crypto.createHmac("sha256", key).update(`${h.id}.${h.timestamp}.${raw}`).digest("base64"));
  return h.signature.split(" ").some((part) => {
    const [v, sig] = part.split(",");
    if (v !== "v1" || !sig) return false;
    const got = Buffer.from(sig);
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}

// ── Received email ──────────────────────────────────────────────────────────────────────────────────────────────

export type ReceivedEmail = {
  id: string; from: string; fromName: string; to: string[]; subject: string; text: string; messageId: string | null;
  headers: Record<string, string>; attachments: string[]; senderCheck: string | null;
};

/** The bare address from "Name <a@b.c>" or "a@b.c", lower-case; "" if there isn't one. */
export function addressOf(s: string | null | undefined): string {
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s ?? "") ?? /([^\s<>"]+@[^\s<>"]+\.[^\s<>"]+)/.exec(s ?? "");
  return m ? m[1].toLowerCase().slice(0, 200) : "";
}
/** The display name from "Name <a@b.c>"; "" for a bare address. */
const nameOf = (s: string | null | undefined) => (/<[^>]*>/.test(s ?? "") ? (s ?? "").replace(/<[^>]*>/, "").replace(/["]/g, "").trim().slice(0, 80) : "");

/** Fetches a received email's body and headers. The webhook carries only metadata, so this is also a second check. */
export async function fetchReceived(id: string, fetcher: Fetcher = fetch): Promise<ReceivedEmail> {
  if (!/^[\w-]{8,80}$/.test(id)) throw new Error("Bad email id");
  const res = await fetcher(`${RESEND_API}/emails/receiving/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY ?? ""}` }, signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status} for the received email`);
  const e = (await res.json()) as {
    id?: string; from?: string; to?: string[]; subject?: string; text?: string | null; html?: string | null; message_id?: string | null;
    headers?: Record<string, unknown>; attachments?: { filename?: string }[]; authentication?: { spf?: string; dkim?: string; dmarc?: string } | null;
  };
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.headers ?? {})) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(" ") : String(v ?? "");
  const a = e.authentication;
  return {
    id, from: addressOf(e.from), fromName: nameOf(headers.from ?? e.from), to: (e.to ?? []).map(addressOf).filter(Boolean),
    subject: (e.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    text: cleanBody(e.text ?? "", e.html ?? ""), messageId: e.message_id ?? headers["message-id"] ?? null, headers,
    attachments: (e.attachments ?? []).map((x) => (x.filename ?? "file").slice(0, 120)).slice(0, 20),
    senderCheck: a ? `SPF ${a.spf ?? "unknown"}, DKIM ${a.dkim ?? "unknown"}, DMARC ${a.dmarc ?? "unknown"}` : null,
  };
}

/** Did the sender's domain pass its own checks? false only on a clear DMARC fail. */
export const senderFailed = (check: string | null) => !!check && /DMARC fail/.test(check);

/** Plain text of an email without quoted history or signature, at most 4000 characters. */
export function cleanBody(text: string, html = ""): string {
  let t = text.trim() ? text : htmlToText(html);
  t = t.replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  for (const line of t.split("\n")) {
    const l = line.trim();
    // Where the quoted earlier message starts.
    if (/^On .{4,200}wrote:$/i.test(l) || /^-{2,}\s*(Original|Forwarded) Message\s*-{2,}$/i.test(l) || /^From: .+/.test(l) && lines.length > 0 || /^Sent from my /i.test(l)) break;
    if (l === "--" || l === "-- ") break; // signature
    if (l.startsWith(">")) continue;
    lines.push(line.trimEnd());
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
}

/** Why an email must get no reply: automatic, bulk, bounced, or from ourselves. null when a person wrote it. */
export function automatedReason(e: Pick<ReceivedEmail, "from" | "headers">, ownAddress: string): string | null {
  const h = e.headers;
  if (!e.from) return "No sender address";
  if (ownAddress && e.from === ownAddress) return "Sent from the lab's own address";
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+.@-]|$)/i.test(e.from)) return "Sent from a no-reply or system address";
  if (h["auto-submitted"] && !/^no$/i.test(h["auto-submitted"].trim())) return "Automatic message (Auto-Submitted)";
  if (/^(bulk|list|junk|auto_reply)$/i.test((h.precedence ?? "").trim())) return "Bulk or list message";
  if (h["list-id"] || h["list-unsubscribe"]) return "Mailing-list message";
  if (h["x-autoreply"] || h["x-autorespond"]) return "Auto-reply";
  return null;
}

// ── Sending ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type Outgoing = { to: string; subject: string; text: string; inReplyTo: string | null; references: string[]; idempotencyKey: string };

/** Sends one reply. Returns the provider's id. Threads it under the customer's email with In-Reply-To and References. */
export async function sendEmail(o: Outgoing, fetcher: Fetcher = fetch): Promise<string> {
  const s = emailSettings();
  const headers: Record<string, string> = {};
  if (o.inReplyTo) headers["In-Reply-To"] = o.inReplyTo;
  if (o.references.length) headers.References = o.references.join(" ");
  const res = await fetcher(`${RESEND_API}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY ?? ""}`, "Content-Type": "application/json", "Idempotency-Key": o.idempotencyKey },
    body: JSON.stringify({ from: s.from, to: [o.to], subject: o.subject, text: o.text, headers }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status} when sending`);
  const j = (await res.json()) as { id?: string };
  if (!j.id) throw new Error("Resend didn't return an id");
  return j.id;
}

export const reSubject = (s: string) => (/^re:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim() || "Your message to the lab"}`).slice(0, 200);
