import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { naira } from "@/lib/business";
import { isDemo } from "@/lib/demo";
import { shortDateTime } from "@/lib/format";
import { payStates, paymentsProvider, recentPayments, setPaymentOrder, syncPayments } from "@/lib/payments";
import { isManager } from "@/lib/staff";

export const metadata = { title: "Payments" };

async function sync() {
  "use server";
  const me = await requireUser();
  const r = await syncPayments(me);
  redirect(r.ok ? `/frontdesk/payments?added=${r.added}&matched=${r.matched}` : `/frontdesk/payments?error=${encodeURIComponent(r.reason)}`);
}

async function match(formData: FormData) {
  "use server";
  const me = await requireUser();
  const r = setPaymentOrder(String(formData.get("payment") ?? ""), String(formData.get("order") ?? ""), me);
  redirect(r.ok ? "/frontdesk/payments?saved=1" : `/frontdesk/payments?error=${encodeURIComponent(r.reason)}`);
}

const STATE: Record<string, [string, string]> = { paid: ["Paid", "ok"], part_paid: ["Part paid", "warn"], unpaid: ["Unpaid", "mute"] };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ error?: string; added?: string; matched?: string; saved?: string }> }) {
  const me = await requireUser();
  if (!isManager(me)) redirect("/dashboard");
  const f = await searchParams;
  const provider = paymentsProvider(), pays = recentPayments(), states = payStates();
  const unpaid = states.filter((s) => s.state !== "paid");
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">Front desk · read-only</div><h1>Payments</h1>
        <p className="sub">Reads the lab&apos;s payment platform and matches each payment to a request. This page can&apos;t charge, refund or move money.</p></div>
        {provider && <form action={sync}><button className="btn btn-primary" type="submit">Check for new payments</button></form>}</div>
      {f.error && <div className="notice err" role="alert">{f.error}</div>}
      {f.added && <div className="notice" role="status">{f.added} new payment{f.added === "1" ? "" : "s"}, {f.matched} matched to requests.</div>}
      {!provider && <div className="notice" role="status">No payment platform is connected. The administrator adds the platform&apos;s key on the server as <span className="mono">MCL_PAYSTACK_SECRET</span>; it never appears on screen.</div>}
      {isDemo() && <div className="notice" role="status">Demo: the payments are fictional.</div>}
      <div className="kpis">
        <div className="panel kpi"><span>Requests, last 30 days</span><b>{states.length}</b><small>{states.length - unpaid.length} fully paid</small></div>
        <div className="panel kpi"><span>Outstanding</span><b>{naira(unpaid.reduce((a, s) => a + s.total_ngn - s.paid_ngn, 0))}</b><small>{unpaid.length} requests not fully paid</small></div>
        <div className="panel kpi"><span>Unmatched payments</span><b>{pays.filter((p) => !p.order_id).length}</b><small>match them by hand below</small></div>
      </div>
      <section className="panel" aria-labelledby="h-pay">
        <div className="panel-head"><div><h2 id="h-pay">Payments received</h2><p>{provider ? `From ${provider === "demo" ? "the demo" : "Paystack"}` : "None yet"}</p></div></div>
        {pays.length ? (
          <table className="grid cards">
            <thead><tr><th>Paid</th><th>Reference</th><th>Amount</th><th>Payer e-mail</th><th>Request</th></tr></thead>
            <tbody>{pays.map((p) => (
              <tr key={p.id}>
                <td className="primary" data-label="Paid">{p.paid_at ? shortDateTime(p.paid_at) : "—"}</td>
                <td data-label="Reference" className="mono">{p.reference}</td>
                <td data-label="Amount" className="num">{naira(p.amount_ngn)}</td>
                <td data-label="Payer e-mail">{p.customer_email ?? "—"}</td>
                <td data-label="Request">
                  <form action={match} className="inline-form">
                    <input type="hidden" name="payment" value={p.id} />
                    <label className="sr-only" htmlFor={`o-${p.id}`}>Request for payment {p.reference}</label>
                    <input id={`o-${p.id}`} name="order" defaultValue={p.order_id ?? ""} placeholder="ORD-…" maxLength={12} size={9} className="mono" />
                    <button className="btn btn-sm" type="submit">Save</button>
                  </form>
                  <small className="sub">{p.match_note}</small>
                </td>
              </tr>))}</tbody>
          </table>
        ) : <div className="panel-body"><p className="sub">No payments checked yet.</p></div>}
      </section>
      <section className="panel" aria-labelledby="h-state">
        <div className="panel-head"><div><h2 id="h-state">Requests and what&apos;s been paid</h2><p>Last 30 days</p></div></div>
        <table className="grid cards">
          <thead><tr><th>Request</th><th>Patient</th><th>Total</th><th>Paid</th><th>State</th></tr></thead>
          <tbody>{states.map((s) => (
            <tr key={s.order_id}>
              <td className="primary" data-label="Request"><Link href={`/orders/${s.order_id}`}>{s.order_id}</Link></td>
              <td data-label="Patient">{s.full_name} <span className="sub mono">{s.lab_patient_id}</span></td>
              <td data-label="Total" className="num">{naira(s.total_ngn)}</td>
              <td data-label="Paid" className="num">{naira(s.paid_ngn)}</td>
              <td data-label="State"><span className={`pill ${STATE[s.state][1]}`}>{STATE[s.state][0]}</span></td>
            </tr>))}</tbody>
        </table>
      </section>
    </>
  );
}
