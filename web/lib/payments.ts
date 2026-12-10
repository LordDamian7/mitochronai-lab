import { audit, db, nowIso } from "./db";
import { isDemo } from "./demo";

/**
 * Read-only view of the lab's payment platform. The app only ever reads transactions (HTTP GET) and matches them to
 * requests; there is no code here, or anywhere in the app, that charges, refunds or moves money. The key stays on the
 * server (MCL_PAYSTACK_SECRET) and is never sent to a browser or written to the database or audit log.
 * Paystack has no read-only key, so the lab should use a key on a sub-account with no payout rights where it can.
 */
export type Payment = { id: string; provider: string; reference: string; amount_ngn: number; status: string; paid_at: string | null; customer_email: string | null; channel: string | null; order_id: string | null; match_note: string | null; synced_at: string };
export type OrderPayState = { order_id: string; lab_patient_id: string; full_name: string; received_at: string; total_ngn: number; paid_ngn: number; state: "paid" | "part_paid" | "unpaid" };

const PAYSTACK = "https://api.paystack.co";
export const paymentsProvider = () => (isDemo() ? "demo" : process.env.MCL_PAYSTACK_SECRET ? "paystack" : null);

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Fetches recent successful transactions. Only GET requests are ever made. */
export async function fetchPaystack(secret: string, fetcher: Fetcher = fetch, pages = 2): Promise<Payment[]> {
  const out: Payment[] = [];
  for (let page = 1; page <= pages; page++) {
    const res = await fetcher(`${PAYSTACK}/transaction?perPage=100&page=${page}&status=success`, { method: "GET", headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" } });
    if (!res.ok) throw new Error(`Paystack answered ${res.status}. Check the key on the server.`);
    const j = (await res.json()) as { data?: { id: number; reference: string; amount: number; status: string; paid_at: string | null; channel: string | null; currency: string; customer?: { email?: string } }[] };
    const rows = j.data ?? [];
    for (const t of rows) {
      if (t.currency !== "NGN") continue;
      out.push({ id: `paystack:${t.id}`, provider: "paystack", reference: String(t.reference).slice(0, 100), amount_ngn: Math.round(t.amount / 100), status: t.status, paid_at: t.paid_at, customer_email: t.customer?.email?.slice(0, 120) ?? null, channel: t.channel, order_id: null, match_note: null, synced_at: nowIso() });
    }
    if (rows.length < 100) break;
  }
  return out;
}

const orderTotal = (orderId: string) => (db().prepare("SELECT COALESCE(SUM(price_ngn),0) n FROM order_panels WHERE order_id = ?").get(orderId) as { n: number }).n;

/** Works out which request a payment is for: a request or patient ID in the reference, or the same e-mail and exact amount. */
export function matchPayment(p: Pick<Payment, "reference" | "customer_email" | "amount_ngn" | "paid_at">): { order_id: string | null; note: string } {
  const ref = p.reference.toUpperCase();
  const byOrder = /ORD-\d{3,}/.exec(ref)?.[0];
  if (byOrder && db().prepare("SELECT 1 FROM orders WHERE id = ?").get(byOrder)) return { order_id: byOrder, note: "Request ID in the payment reference" };
  const byPatient = /MCA-\d{4}-\d{4}/.exec(ref)?.[0];
  if (byPatient) {
    const o = db().prepare("SELECT o.id FROM orders o JOIN patients p ON p.id = o.patient_id WHERE p.lab_patient_id = ? ORDER BY o.received_at DESC LIMIT 1").get(byPatient) as { id: string } | undefined;
    if (o) return { order_id: o.id, note: "Patient ID in the payment reference (latest request)" };
  }
  if (p.customer_email) {
    const cands = db().prepare("SELECT o.id FROM orders o JOIN patients p ON p.id = o.patient_id WHERE lower(p.email) = lower(?) ORDER BY o.received_at DESC LIMIT 10").all(p.customer_email) as { id: string }[];
    const exact = cands.filter((c) => orderTotal(c.id) === p.amount_ngn);
    if (exact.length === 1) return { order_id: exact[0].id, note: "Same e-mail and exact amount" };
    if (exact.length > 1) return { order_id: null, note: "Same e-mail and amount match more than one request: match it by hand" };
  }
  return { order_id: null, note: "No match found" };
}

/** Pulls the latest transactions (or the demo's fictional ones) and stores them with their matches. */
export async function syncPayments(by: { id: string; role: string }, fetcher: Fetcher = fetch): Promise<{ ok: true; added: number; matched: number } | { ok: false; reason: string }> {
  if (by.role !== "admin" && by.role !== "chief_scientist") return { ok: false, reason: "Only a chief scientist or administrator can check payments." };
  const provider = paymentsProvider();
  if (!provider) return { ok: false, reason: "No payment platform is connected. The lab's administrator adds the key on the server (MCL_PAYSTACK_SECRET)." };
  let rows: Payment[];
  try { rows = provider === "demo" ? demoPayments() : await fetchPaystack(process.env.MCL_PAYSTACK_SECRET!, fetcher); }
  catch (e) { return { ok: false, reason: e instanceof Error ? e.message : "The payment platform didn't answer." }; }
  let added = 0, matched = 0;
  const known = db().prepare("SELECT 1 FROM payments WHERE id = ?");
  const ins = db().prepare("INSERT INTO payments (id,provider,reference,amount_ngn,status,paid_at,customer_email,channel,order_id,match_note,synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  for (const p of rows) {
    if (known.get(p.id)) continue;
    const m = matchPayment(p);
    ins.run(p.id, p.provider, p.reference, p.amount_ngn, p.status, p.paid_at, p.customer_email, p.channel, m.order_id, m.note, p.synced_at);
    added++; if (m.order_id) matched++;
  }
  audit({ type: "human", id: by.id }, "payments.synced", `Checked ${provider} payments: ${added} new, ${matched} matched to requests`);
  return { ok: true, added, matched };
}

/** Staff match a payment by hand. Audited. Never changes anything at the payment platform. */
export function setPaymentOrder(paymentId: string, orderId: string, by: { id: string; role: string }): { ok: true } | { ok: false; reason: string } {
  if (by.role !== "admin" && by.role !== "chief_scientist") return { ok: false, reason: "Only a chief scientist or administrator can match payments." };
  if (!db().prepare("SELECT 1 FROM payments WHERE id = ?").get(paymentId)) return { ok: false, reason: "That payment isn't on the list." };
  const oid = orderId.trim().toUpperCase();
  if (oid && !db().prepare("SELECT 1 FROM orders WHERE id = ?").get(oid)) return { ok: false, reason: `There's no request ${oid}.` };
  db().prepare("UPDATE payments SET order_id = ?, match_note = ? WHERE id = ?").run(oid || null, oid ? "Matched by hand" : "Unmatched by hand", paymentId);
  audit({ type: "human", id: by.id }, "payments.matched", oid ? `Payment ${paymentId} matched to ${oid}` : `Payment ${paymentId} unmatched`, "order", oid || undefined);
  return { ok: true };
}

export const recentPayments = () => db().prepare("SELECT * FROM payments ORDER BY COALESCE(paid_at, synced_at) DESC LIMIT 100").all() as Payment[];

/** Each recent request's total against what has been paid. */
export function payStates(days = 30): OrderPayState[] {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const rows = db().prepare(`SELECT o.id order_id, p.lab_patient_id, p.full_name, o.received_at,
      (SELECT COALESCE(SUM(price_ngn),0) FROM order_panels WHERE order_id = o.id) total_ngn,
      (SELECT COALESCE(SUM(amount_ngn),0) FROM payments WHERE order_id = o.id AND status = 'success') paid_ngn
    FROM orders o JOIN patients p ON p.id = o.patient_id WHERE o.received_at >= ? AND o.status != 'rejected' ORDER BY o.received_at DESC`).all(since) as Omit<OrderPayState, "state">[];
  return rows.map((r) => ({ ...r, state: r.paid_ngn >= r.total_ngn && r.total_ngn > 0 ? "paid" : r.paid_ngn > 0 ? "part_paid" : "unpaid" }));
}

/** The demo's fictional transactions: one paid by request ID, one by e-mail, one that matches nothing. */
function demoPayments(): Payment[] {
  const orders = db().prepare("SELECT o.id, p.email FROM orders o JOIN patients p ON p.id = o.patient_id ORDER BY o.received_at DESC LIMIT 3").all() as { id: string; email: string | null }[];
  const at = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
  const row = (n: number, reference: string, amount: number, email: string | null, h: number): Payment =>
    ({ id: `demo:${n}`, provider: "demo", reference, amount_ngn: amount, status: "success", paid_at: at(h), customer_email: email, channel: n % 2 ? "card" : "bank_transfer", order_id: null, match_note: null, synced_at: nowIso() });
  const out: Payment[] = [];
  if (orders[0]) out.push(row(1, `LAB-${orders[0].id}-DEMO`, orderTotal(orders[0].id), null, 3));
  if (orders[1]) out.push(row(2, "DEMO-TRF-88213", orderTotal(orders[1].id), orders[1].email || null, 7));
  out.push(row(3, "DEMO-TRF-90017", 4200, "someone@example.com", 20));
  return out;
}
