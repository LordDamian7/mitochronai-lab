import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canSeeBusiness, naira } from "@/lib/business";
import { PANELS } from "@/lib/catalogue";
import { publish } from "@/lib/events";
import { decideLot, reagents, stock } from "@/lib/inventory";
import { CATEGORIES, CATEGORY_LABEL, equipmentRegister, MAX_LINES, PAYMENT_METHODS, recentPurchases, recordPurchase } from "@/lib/purchases";
import { lab, staffMap } from "@/lib/lab";

export const metadata = { title: "Reagents, kits and equipment" };
const dmy = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const panelNames = (codes: string) => { const c = codes.split(","); return c.length > 4 ? `${c.length} culture tests` : c.map((x) => PANELS.find((p) => p.code === x)?.name ?? x).join(", "); };

async function receive(formData: FormData) {
  "use server";
  const me = await requireUser();
  if (!canSeeBusiness(me)) redirect("/inventory?error=" + encodeURIComponent("Only the chief scientist or an administrator can receive deliveries."));
  const f = (k: string) => String(formData.get(k) ?? "");
  const lines = Array.from({ length: MAX_LINES }, (_, i) => ({ category: f(`cat_${i}`), reagent_id: f(`reagent_${i}`), description: f(`desc_${i}`), lot_no: f(`lot_${i}`),
    expiry: f(`expiry_${i}`), serial_no: f(`serial_${i}`), qty: f(`qty_${i}`), unit_cost: f(`cost_${i}`) }));
  const r = recordPurchase({ supplier: f("supplier"), supplier_contact: f("supplier_contact"), supplier_ref: f("supplier_ref"), payment_method: f("payment_method"), amount_paid: f("amount_paid"), note: f("note"), lines }, me.id);
  if (!r.ok) redirect(`/inventory?error=${encodeURIComponent(r.reason)}#h-recv`);
  publish("stock.received", undefined, me.display_name);
  redirect(`/inventory?received=${r.id}#h-deliveries`);
}

async function decide(formData: FormData) {
  "use server";
  const me = await requireUser();
  if (!canSeeBusiness(me)) redirect("/inventory?error=" + encodeURIComponent("Only the chief scientist or an administrator can accept or reject a lot."));
  const decision = String(formData.get("decision")) === "rejected" ? "rejected" : "accepted";
  const r = decideLot(Number(formData.get("lot_id")), decision, String(formData.get("note") ?? ""), me.id);
  if (!r.ok) redirect(`/inventory?error=${encodeURIComponent(r.reason)}`);
  publish("stock.qa", undefined, me.display_name);
  redirect(`/inventory?qa=${decision}`);
}

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ received?: string; qa?: string; error?: string }> }) {
  const me = await requireUser();
  const { received, qa, error } = await searchParams;
  const manager = canSeeBusiness(me), rows = stock(), staff = staffMap(), L = lab();
  const deliveries = manager ? recentPurchases() : [], equipment = manager ? equipmentRegister() : [];
  const quarantined = rows.flatMap((r) => r.lots.filter((l) => l.qa_status === "quarantine" && l.kits_in_stock > 0).map((l) => ({ r, l })));
  return (
    <>
      <div className="pagehead">
        <div><div className="eyebrow">{L.name}</div><h1>Reagents, kits and equipment</h1>
          <div className="sub">Gaya holds any result made with a lot that is expired, past its opened-kit stability, or not yet accepted by QA.{manager ? "" : " Stock levels and costs are visible to the chief scientist and administrators."}</div></div>
      </div>
      {received && <div className="notice ok" role="status">Delivery <span className="mono">{received}</span> recorded. <Link href={`/purchases/${received}/invoice`}>Open the invoice</Link> or <Link href={`/purchases/${received}/receipt`}>the receipt</Link>. New reagent lots stay in quarantine until they pass new-lot verification.</div>}
      {qa && <div className="notice" role="status" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>Lot {qa}. The decision is in the audit log.</div>}
      {error && <div className="notice err" role="alert">{error}</div>}

      {manager && (
        <div className="kpis">
          <div className="panel kpi"><span>Kits in stock</span><b>{rows.reduce((s, r) => s + r.usable_kits, 0)}</b><small>unopened, accepted and in date</small></div>
          <div className="panel kpi"><span>Stock value</span><b>{naira(rows.reduce((s, r) => s + r.value_ngn, 0))}</b><small>usable lots at purchase cost</small></div>
          <div className="panel kpi"><span>Low stock</span><b style={{ color: rows.some((r) => r.low) ? "var(--warn)" : undefined }}>{rows.filter((r) => r.low).length}</b><small>at or below the reorder level</small></div>
          <div className="panel kpi"><span>Expiring in 30 days</span><b style={{ color: rows.some((r) => r.expiring) ? "var(--warn)" : undefined }}>{rows.filter((r) => r.expiring).length}</b><small>use these lots first</small></div>
          <div className="panel kpi"><span>Awaiting QA</span><b style={{ color: quarantined.length ? "var(--warn)" : undefined }}>{quarantined.length}</b><small>new lots in quarantine</small></div>
        </div>
      )}

      <section className="panel" aria-labelledby="h-stock">
        <div className="panel-head"><div><h2 id="h-stock">Stock by reagent</h2><p>Lots are used first-expiring-first; an opened kit is finished before a new one is opened</p></div></div>
        <div className="tablewrap"><table className="grid cards stock">
          <thead><tr><th>Reagent</th><th>Used for</th><th>Lots</th><th>Storage</th>{manager && <><th>Usable tests</th><th>Kits</th><th>Cost / test</th></>}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td data-label="Reagent" className="primary">{r.name}<br /><span className="sub">{r.method} · {r.tests_per_kit} tests per kit</span></td>
              <td data-label="Used for" className="sub">{panelNames(r.panels)}</td>
              <td data-label="Lots"><div className="lots">{r.lots.filter((l) => l.kits_in_stock > 0 || l.open_tests_left > 0 || l.qa_status === "quarantine").map((l) => (
                <div key={l.id} className="lot">
                  <span className="mono">{l.lot_no}</span>
                  <span className={`pill ${l.problem ? (l.qa_status === "quarantine" ? "warn" : "crit") : "ok"}`}>{l.problem ? (l.qa_status === "quarantine" ? "Quarantine" : l.qa_status === "rejected" ? "Rejected" : "Expired") : "Accepted"}</span>
                  <span className="sub">exp {dmy(l.expiry)}{l.open_tests_left > 0 && l.open_expiry ? ` · opened ${dmy(l.opened_on)}, use by ${dmy(l.open_expiry)}` : ""}{manager ? ` · ${l.kits_in_stock} kit${l.kits_in_stock === 1 ? "" : "s"}${l.open_tests_left ? ` + ${l.open_tests_left} tests open` : ""}` : ""}</span>
                  {l.qa_on && <span className="sub">QA: {l.qa_note} ({staff[l.qa_by ?? ""]?.display_name ?? "—"}, {dmy(l.qa_on)})</span>}
                </div>))}</div></td>
              <td data-label="Storage" className="sub">{r.storage}{r.open_stability_days ? ` · ${r.open_stability_days} days once opened` : ""}</td>
              {manager && <>
                <td data-label="Usable tests" className="num">{r.usable_tests.toLocaleString("en-NG")}</td>
                <td data-label="Kits" className="num">{r.usable_kits}{r.low && <> <span className="pill warn">reorder</span></>}</td>
                <td data-label="Cost / test" className="num sub">{r.cost_per_test === null ? "—" : naira(r.cost_per_test)}</td>
              </>}
            </tr>))}</tbody>
        </table></div>
      </section>

      {manager && <>
        <section className="panel" aria-labelledby="h-recv">
          <div className="panel-head"><div><h2 id="h-recv">Receive a delivery</h2><p>Reagents, test kits, equipment, devices and consumables. Saving creates the purchase invoice and the receipt. Reagents and kits picked from the list go into quarantine until verified.</p></div></div>
          <form action={receive} className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="formgrid">
              <label className="field" htmlFor="supplier">Supplier<input id="supplier" name="supplier" required maxLength={120} autoComplete="off" /></label>
              <label className="field" htmlFor="supplier_contact">Supplier phone or address<input id="supplier_contact" name="supplier_contact" maxLength={120} autoComplete="off" /></label>
              <label className="field" htmlFor="supplier_ref">Supplier&apos;s invoice or delivery note number<input id="supplier_ref" name="supplier_ref" maxLength={60} autoComplete="off" /></label>
              <label className="field" htmlFor="payment_method">Paid by<select id="payment_method" name="payment_method" required defaultValue=""><option value="" disabled>Choose…</option>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
              <label className="field" htmlFor="amount_paid">Amount paid (₦, empty if paid in full)<input id="amount_paid" name="amount_paid" inputMode="numeric" autoComplete="off" /></label>
              <label className="field" htmlFor="note">Note (optional)<input id="note" name="note" maxLength={500} autoComplete="off" /></label>
            </div>
            <div className="tablewrap"><table className="grid cards delivery">
              <thead><tr><th>Kind</th><th>From the reagent list</th><th>Description</th><th>Lot no.</th><th>Expiry</th><th>Serial no.</th><th>Qty</th><th>Price each (₦)</th></tr></thead>
              <tbody>{Array.from({ length: MAX_LINES }, (_, i) => (
                <tr key={i}>
                  <td data-label={`Item ${i + 1}`}><label className="sr-only" htmlFor={`cat_${i}`}>Item {i + 1} kind</label><select id={`cat_${i}`} name={`cat_${i}`} defaultValue="" required={i === 0}><option value="">{i === 0 ? "Choose…" : "Not used"}</option>{CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                  <td data-label="From the reagent list"><label className="sr-only" htmlFor={`reagent_${i}`}>Item {i + 1} reagent</label><select id={`reagent_${i}`} name={`reagent_${i}`} defaultValue=""><option value="">Not on the list</option>{reagents().map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
                  <td data-label="Description"><label className="sr-only" htmlFor={`desc_${i}`}>Item {i + 1} description</label><input id={`desc_${i}`} name={`desc_${i}`} maxLength={160} autoComplete="off" /></td>
                  <td data-label="Lot no."><label className="sr-only" htmlFor={`lot_${i}`}>Item {i + 1} lot number</label><input id={`lot_${i}`} name={`lot_${i}`} maxLength={24} autoComplete="off" /></td>
                  <td data-label="Expiry"><label className="sr-only" htmlFor={`expiry_${i}`}>Item {i + 1} expiry</label><input id={`expiry_${i}`} name={`expiry_${i}`} type="date" /></td>
                  <td data-label="Serial no."><label className="sr-only" htmlFor={`serial_${i}`}>Item {i + 1} serial number</label><input id={`serial_${i}`} name={`serial_${i}`} maxLength={60} autoComplete="off" /></td>
                  <td data-label="Qty"><label className="sr-only" htmlFor={`qty_${i}`}>Item {i + 1} quantity</label><input id={`qty_${i}`} name={`qty_${i}`} type="number" min="1" max="10000" /></td>
                  <td data-label="Price each (₦)"><label className="sr-only" htmlFor={`cost_${i}`}>Item {i + 1} price each</label><input id={`cost_${i}`} name={`cost_${i}`} inputMode="numeric" autoComplete="off" /></td>
                </tr>))}</tbody>
            </table></div>
            <p className="sub" style={{ margin: 0 }}>For a reagent or kit on the list, pick it and enter its lot and expiry; its name is used as the description. For equipment, add the serial number. Rows left as &quot;Not used&quot; are ignored.</p>
            <div><button className="btn btn-primary" type="submit">Record delivery</button></div>
          </form>
        </section>

        <div className="grid2">
          <section className="panel" aria-labelledby="h-qa">
            <div className="panel-head"><div><h2 id="h-qa">New-lot verification</h2><p>Run QC on the new lot, then accept or reject it</p></div></div>
            <div className="panel-body">{quarantined.length ? quarantined.map(({ r, l }) => (
              <form key={l.id} action={decide} className="formgrid qa-form">
                <input type="hidden" name="lot_id" value={l.id} />
                <div className="span2"><b>{r.name}</b> · lot <span className="mono">{l.lot_no}</span> · exp {dmy(l.expiry)} · {l.kits_in_stock} kit(s)</div>
                <label className="field span2" htmlFor={`note-${l.id}`}>Verification result<input id={`note-${l.id}`} name="note" required placeholder="e.g. QC L1 and L2 within limits; 5 patient samples agree with the old lot" autoComplete="off" /></label>
                <div className="span2" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn" type="submit" name="decision" value="accepted">Accept lot</button>
                  <button className="btn" type="submit" name="decision" value="rejected" style={{ color: "var(--crit)" }}>Reject lot</button>
                </div>
              </form>)) : <p className="sub" style={{ margin: 0 }}>No lots waiting for verification.</p>}</div>
          </section>
          <section className="panel" aria-labelledby="h-deliveries">
            <div className="panel-head"><div><h2 id="h-deliveries">Deliveries</h2><p>Newest first, with their invoice and receipt</p></div></div>
            <div className="panel-body">{deliveries.length ? <ol className="timeline">{deliveries.map((p) => (
              <li key={p.id}><time>{dmy(p.received_on)}</time><span><span className="mono">{p.id}</span> · {p.supplier} · {p.lines} item{p.lines === 1 ? "" : "s"} · {naira(p.total)}{p.amount_paid_ngn < p.total ? <> · <b style={{ color: "var(--warn)" }}>{naira(p.total - p.amount_paid_ngn)} owed</b></> : ""}
                <br /><Link href={`/purchases/${p.id}/invoice`}>Invoice</Link> · <Link href={`/purchases/${p.id}/receipt`}>Receipt</Link></span></li>))}</ol>
              : <p className="sub" style={{ margin: 0 }}>No deliveries recorded yet.</p>}</div>
          </section>
        </div>

        <section className="panel" aria-labelledby="h-equip">
          <div className="panel-head"><div><h2 id="h-equip">Equipment, devices and consumables</h2><p>Everything bought that isn&apos;t a reagent lot</p></div></div>
          {equipment.length ? <div className="tablewrap"><table className="grid cards">
            <thead><tr><th>Item</th><th>Kind</th><th>Serial no.</th><th>Qty</th><th>Price each</th><th>Received</th><th>Supplier</th></tr></thead>
            <tbody>{equipment.map((e) => (
              <tr key={`${e.purchase_id}-${e.line}`}><td data-label="Item" className="primary">{e.description}</td><td data-label="Kind" className="sub">{CATEGORY_LABEL[e.category]}</td>
                <td data-label="Serial no." className="mono sub">{e.serial_no ?? "—"}</td><td data-label="Qty" className="num">{e.qty} {e.unit}{e.qty === 1 ? "" : "s"}</td>
                <td data-label="Price each" className="num">{naira(e.unit_cost_ngn)}</td><td data-label="Received" className="sub">{dmy(e.received_on)}</td>
                <td data-label="Supplier" className="sub"><Link href={`/purchases/${e.purchase_id}/invoice`}>{e.supplier}</Link></td></tr>))}</tbody>
          </table></div> : <div className="panel-body"><p className="sub" style={{ margin: 0 }}>Nothing yet. Equipment you receive as a delivery is listed here.</p></div>}
        </section>
      </>}
    </>
  );
}
