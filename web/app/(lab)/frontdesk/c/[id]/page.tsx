import Link from "next/link";
import { Fragment } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { dateTime } from "@/lib/format";
import { canUseFrontDesk, CHANNEL_LABEL, conversation, discardEmailReply, emailsOf, messagesOf, OUTCOME_LABEL, sendEmailReply } from "@/lib/frontdesk";
import { emailReady, senderFailed } from "@/lib/email";
import { db } from "@/lib/db";
import { isManager } from "@/lib/staff";

export const metadata = { title: "Transcript" };

async function sendReply(formData: FormData) {
  "use server";
  const me = await requireUser();
  const conv = String(formData.get("conv") ?? ""), id = Number(formData.get("id"));
  const r = String(formData.get("do")) === "discard" ? discardEmailReply(id, me) : await sendEmailReply(id, String(formData.get("body") ?? ""), me);
  redirect(`/frontdesk/c/${encodeURIComponent(conv)}?${r.ok ? (String(formData.get("do")) === "discard" ? "discarded=1" : "sent=1") : `error=${encodeURIComponent(r.reason)}`}`);
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" });

export default async function TranscriptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; sent?: string; discarded?: string }> }) {
  const me = await requireUser();
  if (!canUseFrontDesk(me)) redirect("/dashboard");
  const { id } = await params;
  const c = conversation(id);
  if (!c) notFound();
  // A staff member's own chats with Gaya are theirs; managers may read them.
  if (c.channel === "staff_chat" && c.staff_id !== me.id && !isManager(me)) notFound();
  const msgs = messagesOf(c.id);
  const drafts = db().prepare("SELECT id, status, order_id FROM draft_requests WHERE conversation_id = ?").all(c.id) as { id: string; status: string; order_id: string | null }[];
  const start = Date.parse(c.started_at);
  const f = await searchParams;
  const emails = c.channel === "email" ? emailsOf(c.id) : [];
  const drafts_ = emails.filter((e) => e.direction === "out" && e.status === "drafted");
  const inbound = emails.filter((e) => e.direction === "in");
  const ready = emailReady();
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow"><Link href="/frontdesk">Conversations and calls</Link> / {c.id}</div>
        <h1>{c.topic ?? CHANNEL_LABEL[c.channel]}</h1>
        <p className="sub">{CHANNEL_LABEL[c.channel]} · {dateTime(c.started_at)}{c.duration_s != null ? ` · ${c.duration_s} s` : ""} · <span className={`pill ${OUTCOME_LABEL[c.outcome][1]}`}>{OUTCOME_LABEL[c.outcome][0]}</span></p></div></div>
      {f.error && <div className="notice err" role="alert">{f.error}</div>}
      {f.sent && <div className="notice" role="status" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>Reply sent to {c.customer_email}.</div>}
      {f.discarded && <div className="notice" role="status">Draft discarded. No email was sent.</div>}
      {drafts_.map((e) => (
        <section key={e.id} className="panel" aria-labelledby={`h-d${e.id}`}>
          <div className="panel-head"><div><h2 id={`h-d${e.id}`}>Gaya&apos;s draft reply</h2>
            <p>To {e.to_addr} · {e.subject}. Read it, edit if needed, then send. Nothing goes out until you press Send.</p></div></div>
          <div className="panel-body">
            {e.reason === "urgent" && <div className="notice err" role="alert">This customer may need emergency care. Phone them now if you can; don&apos;t wait for the email.</div>}
            <form action={sendReply}>
              <input type="hidden" name="conv" value={c.id} /><input type="hidden" name="id" value={e.id} />
              <label htmlFor={`b${e.id}`} className="sr-only">Reply</label>
              <textarea id={`b${e.id}`} name="body" defaultValue={e.body} rows={12} maxLength={5000} required style={{ width: "100%", padding: "8px 10px", lineHeight: 1.45 }} />
              <p className="sub">Don&apos;t add results, test values or anything about another person. Results are released through the lab, not by email.</p>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-primary" type="submit" name="do" value="send" disabled={!ready.ok}>Send reply</button>
                <button className="btn" type="submit" name="do" value="discard" formNoValidate>Discard draft</button>
              </div>
              {!ready.ok && <p className="sub">{ready.reason} The draft is kept.</p>}
            </form>
          </div>
        </section>))}
      <div className="chat-layout">
        <section className="panel" aria-labelledby="h-t">
          <div className="panel-head"><div><h2 id="h-t">Transcript</h2><p>{msgs.length} {msgs.length === 1 ? "turn" : "turns"}{c.channel === "phone" ? " · times from the start of the call" : ""}</p></div></div>
          <div className="panel-body">
            <ol className="transcript">{msgs.map((m) => (
              <li key={m.id} className={m.speaker === "gaya" ? "gaya" : "me"}>
                <span className="mono sub">{c.channel === "phone" ? `[${Math.floor((Date.parse(m.at) - start) / 60000)}:${String(Math.floor(((Date.parse(m.at) - start) % 60000) / 1000)).padStart(2, "0")}]` : time(m.at)}</span>
                <b>{m.speaker === "gaya" ? "Gaya" : m.speaker === "staff" ? "Staff" : c.channel === "phone" ? "Caller" : "Customer"}</b>
                <span style={c.channel === "email" ? { whiteSpace: "pre-line" } : undefined}>{m.text}{m.sources && <small className="src"> Source: {m.sources}</small>}</span>
              </li>))}</ol>
          </div>
        </section>
        <aside className="panel" aria-labelledby="h-who">
          <div className="panel-head"><div><h2 id="h-who">Details</h2></div></div>
          <div className="panel-body">
            <dl className="facts">
              <dt>Customer</dt><dd>{c.customer_name ?? "Not given"}</dd>
              {c.channel === "email" ? <><dt>Email</dt><dd className="mono">{c.customer_email ?? "—"}</dd></> : <><dt>Phone</dt><dd className="mono">{c.customer_phone ?? "—"}</dd></>}
              <dt>Consent to keep details</dt><dd>{c.channel === "phone" ? "Told at the start of the call" : c.channel === "email" ? "The customer wrote to the lab" : c.consent ? "Yes, in chat" : "Not asked (no details taken)"}</dd>
              {inbound.some((e) => e.attachments) && <><dt>Attachments</dt><dd>{inbound.filter((e) => e.attachments).map((e) => e.attachments).join(", ")} <span className="sub">(not opened; ask the customer to bring them)</span></dd></>}
              {inbound.some((e) => senderFailed(e.sender_check)) && <><dt>Sender check</dt><dd style={{ color: "var(--warn)" }}>Failed (DMARC). This email may not be from who it says.</dd></>}
              {emails.filter((e) => e.direction === "out" && e.status !== "drafted").map((e) => <Fragment key={e.id}><dt>Reply</dt><dd>{e.status === "sent" ? `Sent ${dateTime(e.decided_at!)}` : e.status === "discarded" ? "Discarded, not sent" : e.status}</dd></Fragment>)}
              {c.source_ref && <><dt>Gaya Voice reference</dt><dd className="mono">{c.source_ref}</dd></>}
            </dl>
            {drafts.map((d) => <p key={d.id}>Request {d.id}: {d.status === "to_verify" ? <Link href="/frontdesk/verify">waiting to be verified</Link> : d.status === "accepted" ? <>accepted as <Link href={`/orders/${d.order_id}`}>{d.order_id}</Link></> : "rejected"}</p>)}
          </div>
        </aside>
      </div>
    </>
  );
}
