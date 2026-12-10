import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { dateTime } from "@/lib/format";
import { canUseFrontDesk, CHANNEL_LABEL, conversation, messagesOf, OUTCOME_LABEL } from "@/lib/frontdesk";
import { db } from "@/lib/db";
import { isManager } from "@/lib/staff";

export const metadata = { title: "Transcript" };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" });

export default async function TranscriptPage({ params }: { params: Promise<{ id: string }> }) {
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
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow"><Link href="/frontdesk">Conversations and calls</Link> / {c.id}</div>
        <h1>{c.topic ?? CHANNEL_LABEL[c.channel]}</h1>
        <p className="sub">{CHANNEL_LABEL[c.channel]} · {dateTime(c.started_at)}{c.duration_s != null ? ` · ${c.duration_s} s` : ""} · <span className={`pill ${OUTCOME_LABEL[c.outcome][1]}`}>{OUTCOME_LABEL[c.outcome][0]}</span></p></div></div>
      <div className="chat-layout">
        <section className="panel" aria-labelledby="h-t">
          <div className="panel-head"><div><h2 id="h-t">Transcript</h2><p>{msgs.length} turns{c.channel === "phone" ? " · times from the start of the call" : ""}</p></div></div>
          <div className="panel-body">
            <ol className="transcript">{msgs.map((m) => (
              <li key={m.id} className={m.speaker === "gaya" ? "gaya" : "me"}>
                <span className="mono sub">{c.channel === "phone" ? `[${Math.floor((Date.parse(m.at) - start) / 60000)}:${String(Math.floor(((Date.parse(m.at) - start) % 60000) / 1000)).padStart(2, "0")}]` : time(m.at)}</span>
                <b>{m.speaker === "gaya" ? "Gaya" : m.speaker === "staff" ? "Staff" : c.channel === "phone" ? "Caller" : "Customer"}</b>
                <span>{m.text}{m.sources && <small className="src"> Source: {m.sources}</small>}</span>
              </li>))}</ol>
          </div>
        </section>
        <aside className="panel" aria-labelledby="h-who">
          <div className="panel-head"><div><h2 id="h-who">Details</h2></div></div>
          <div className="panel-body">
            <dl className="facts">
              <dt>Customer</dt><dd>{c.customer_name ?? "Not given"}</dd>
              <dt>Phone</dt><dd className="mono">{c.customer_phone ?? "—"}</dd>
              <dt>Consent to keep details</dt><dd>{c.channel === "phone" ? "Told at the start of the call" : c.consent ? "Yes, in chat" : "Not asked (no details taken)"}</dd>
              {c.source_ref && <><dt>Gaya Voice reference</dt><dd className="mono">{c.source_ref}</dd></>}
            </dl>
            {drafts.map((d) => <p key={d.id}>Request {d.id}: {d.status === "to_verify" ? <Link href="/frontdesk/verify">waiting to be verified</Link> : d.status === "accepted" ? <>accepted as <Link href={`/orders/${d.order_id}`}>{d.order_id}</Link></> : "rejected"}</p>)}
          </div>
        </aside>
      </div>
    </>
  );
}
