import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { shortDateTime } from "@/lib/format";
import { canUseFrontDesk, CHANNEL_LABEL, emailDraftCount, inbox, inboxCounts, OUTCOME_LABEL, toVerifyCount, type Channel, type Outcome } from "@/lib/frontdesk";

export const metadata = { title: "Conversations and calls" };

const dur = (s: number | null) => (s == null ? "—" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ channel?: string; outcome?: string; q?: string }> }) {
  const me = await requireUser();
  if (!canUseFrontDesk(me)) redirect("/dashboard");
  const f = await searchParams;
  const rows = inbox({ channel: f.channel as Channel, outcome: f.outcome as Outcome, q: f.q });
  const k = inboxCounts(), pending = toVerifyCount(), replies = emailDraftCount();
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">Front desk</div><h1>Conversations and calls</h1>
        <p className="sub">Every customer chat, email and phone call Gaya handled, with the full transcript.</p></div>
        <Link className="btn btn-primary" href="/frontdesk/verify">Requests to verify{pending ? ` (${pending})` : ""}</Link></div>
      <div className="kpis">
        <div className="panel kpi"><span>Phone calls</span><b>{k.calls}</b><small>last 7 days</small></div>
        <div className="panel kpi"><span>Web chats</span><b>{k.chats}</b><small>last 7 days</small></div>
        <div className="panel kpi"><span>Emails</span><b>{k.emails}</b><small>{replies ? `${replies} draft ${replies === 1 ? "reply" : "replies"} to send` : "last 7 days"}</small></div>
        <div className="panel kpi"><span>Need staff</span><b style={k.needStaff ? { color: "var(--warn)" } : undefined}>{k.needStaff}</b><small>Gaya handed these to a person</small></div>
        <div className="panel kpi"><span>Requests drafted</span><b>{k.drafted}</b><small>{pending} waiting to be verified</small></div>
      </div>
      <section className="panel" aria-labelledby="h-list">
        <div className="panel-head"><div><h2 id="h-list">Conversations</h2><p>{rows.length} shown, newest first</p></div>
          <form className="filters" method="get">
            <label className="sr-only" htmlFor="channel">Channel</label>
            <select id="channel" name="channel" defaultValue={f.channel ?? ""}><option value="">All channels</option><option value="phone">Phone calls</option><option value="web_chat">Web chats</option><option value="email">Emails</option></select>
            <label className="sr-only" htmlFor="outcome">Outcome</label>
            <select id="outcome" name="outcome" defaultValue={f.outcome ?? ""}><option value="">Any outcome</option>
              {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o][0]}</option>)}</select>
            <label className="sr-only" htmlFor="q">Search</label>
            <input id="q" name="q" type="search" placeholder="Name, email, topic or words said" defaultValue={f.q ?? ""} maxLength={80} />
            <button className="btn btn-sm" type="submit">Filter</button>
          </form></div>
        {rows.length ? (
          <table className="grid cards">
            <thead><tr><th>When</th><th>Channel</th><th>Customer</th><th>Topic</th><th>Length</th><th>Outcome</th><th><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="primary" data-label="When">{shortDateTime(r.started_at)}</td>
                <td data-label="Channel">{CHANNEL_LABEL[r.channel]}</td>
                <td data-label="Customer">{r.customer_name ?? <span className="sub">Not given</span>}{r.customer_phone && <span className="sub mono"> · {r.customer_phone}</span>}{r.customer_email && <span className="sub mono"> · {r.customer_email}</span>}</td>
                <td data-label="Topic">{r.topic ?? "—"}</td>
                <td data-label="Length">{r.channel === "phone" ? dur(r.duration_s) : `${r.messages} message${r.messages === 1 ? "" : "s"}`}</td>
                <td data-label="Outcome"><span className={`pill ${OUTCOME_LABEL[r.outcome][1]}`}>{OUTCOME_LABEL[r.outcome][0]}</span></td>
                <td data-label=""><Link className="btn btn-sm" href={`/frontdesk/c/${r.id}`}>Transcript</Link></td>
              </tr>
            ))}</tbody>
          </table>
        ) : <div className="panel-body"><p className="sub">No conversations match. Customer chats start at <Link href="/chat">/chat</Link>; phone calls arrive from Gaya Voice when it&apos;s switched on.</p></div>}
      </section>
    </>
  );
}
