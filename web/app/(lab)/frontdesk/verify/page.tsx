import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { naira, prices } from "@/lib/business";
import { PANELS } from "@/lib/catalogue";
import { publish } from "@/lib/events";
import { shortDateTime } from "@/lib/format";
import { acceptDraft, canUseFrontDesk, draftsToVerify, recentDecisions, rejectDraft } from "@/lib/frontdesk";
import { staffMap } from "@/lib/lab";

export const metadata = { title: "Requests to verify" };

const toIso = (local: string) => (local ? new Date(`${local}:00+01:00`).toISOString() : new Date().toISOString());
const nowLocal = () => new Date(Date.now() + 3600000).toISOString().slice(0, 16);

async function accept(formData: FormData) {
  "use server";
  const me = await requireUser();
  const id = String(formData.get("id") ?? "");
  const r = acceptDraft(id, { collected_at: toIso(String(formData.get("collected_at") ?? "")) }, me);
  if (!r.ok) redirect(`/frontdesk/verify?error=${encodeURIComponent(r.reason)}`);
  publish("request.created", r.orderId, me.display_name);
  redirect(`/frontdesk/verify?accepted=${id}&order=${r.orderId}`);
}

async function reject(formData: FormData) {
  "use server";
  const me = await requireUser();
  const id = String(formData.get("id") ?? "");
  const r = rejectDraft(id, String(formData.get("reason") ?? ""), me);
  redirect(r.ok ? `/frontdesk/verify?rejected=${id}` : `/frontdesk/verify?error=${encodeURIComponent(r.reason)}`);
}

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ error?: string; accepted?: string; order?: string; rejected?: string }> }) {
  const me = await requireUser();
  if (!canUseFrontDesk(me)) redirect("/dashboard");
  const f = await searchParams;
  const list = draftsToVerify(), done = recentDecisions(), staff = staffMap(), pr = prices();
  const name = (codes: string) => codes.split(",").map((c) => PANELS.find((p) => p.code === c)?.name ?? c);
  const total = (codes: string) => codes.split(",").reduce((a, c) => a + (pr[c]?.price_ngn ?? PANELS.find((p) => p.code === c)?.price ?? 0), 0);
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">Front desk</div><h1>Requests to verify</h1>
        <p className="sub">Test requests Gaya drafted from customer chats. Call the customer to confirm, check the details, then accept or reject. Nothing reaches the worklist until you accept.</p></div></div>
      {f.error && <div className="notice err" role="alert">{f.error}</div>}
      {f.accepted && <div className="notice" role="status" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>{f.accepted} accepted. It&apos;s now request <Link href={`/orders/${f.order}`}>{f.order}</Link> on the worklist.</div>}
      {f.rejected && <div className="notice" role="status">{f.rejected} rejected. Tell the customer why when you call them.</div>}
      {list.length === 0 && <section className="panel"><div className="panel-body"><p className="sub">Nothing waiting. New requests appear here when a customer books with Gaya.</p></div></section>}
      {list.map((d) => (
        <section key={d.id} className="panel" aria-labelledby={`h-${d.id}`}>
          <div className="panel-head"><div><h2 id={`h-${d.id}`}>{d.full_name}</h2><p>{d.id} · drafted {shortDateTime(d.created_at)} · {d.conversation_id && <Link href={`/frontdesk/c/${d.conversation_id}`}>chat transcript</Link>}</p></div>
            <span className="pill warn">To verify</span></div>
          <div className="panel-body">
            <dl className="facts">
              <dt>Sex · date of birth</dt><dd>{d.sex === "F" ? "Female" : "Male"} · {d.date_of_birth}</dd>
              <dt>Phone</dt><dd className="mono">{d.phone}</dd>
              <dt>E-mail</dt><dd>{d.email || "Not given"}</dd>
              <dt>Tests</dt><dd>{name(d.panels).join(", ")} · {naira(total(d.panels))}</dd>
              <dt>Preferred day</dt><dd>{d.preferred_day ?? "—"}</dd>
              {d.notes && <><dt>Notes</dt><dd>{d.notes}</dd></>}
            </dl>
            <div className="verify-actions">
              <form action={accept} className="inline-form">
                <input type="hidden" name="id" value={d.id} />
                <label className="field" htmlFor={`col-${d.id}`}>Sample collected at<input id={`col-${d.id}`} name="collected_at" type="datetime-local" defaultValue={nowLocal()} required /></label>
                <button className="btn btn-primary" type="submit">Accept as a request</button>
              </form>
              <form action={reject} className="inline-form">
                <input type="hidden" name="id" value={d.id} />
                <label className="field" htmlFor={`why-${d.id}`}>Reason to reject<input id={`why-${d.id}`} name="reason" maxLength={300} placeholder="For example: duplicate booking" /></label>
                <button className="btn" type="submit">Reject</button>
              </form>
            </div>
          </div>
        </section>
      ))}
      {done.length > 0 && (
        <section className="panel" aria-labelledby="h-done">
          <div className="panel-head"><div><h2 id="h-done">Recently decided</h2></div></div>
          <table className="grid cards">
            <thead><tr><th>Draft</th><th>Customer</th><th>Decision</th><th>By</th><th>When</th></tr></thead>
            <tbody>{done.map((d) => (
              <tr key={d.id}>
                <td className="primary" data-label="Draft">{d.id}</td>
                <td data-label="Customer">{d.full_name}</td>
                <td data-label="Decision">{d.status === "accepted" ? <>Accepted as <Link href={`/orders/${d.order_id}`}>{d.order_id}</Link></> : <>Rejected: {d.decision_note}</>}</td>
                <td data-label="By">{staff[d.decided_by ?? ""]?.display_name ?? "—"}</td>
                <td data-label="When">{d.decided_at ? shortDateTime(d.decided_at) : "—"}</td>
              </tr>))}</tbody>
          </table>
        </section>
      )}
    </>
  );
}
