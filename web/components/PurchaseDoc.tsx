import Letterhead from "@/components/Letterhead";
import { naira } from "@/lib/business";
import { lab, staffMap } from "@/lib/lab";
import { CATEGORY_LABEL, itemsOf, totalOf, type Purchase } from "@/lib/purchases";

const dmy = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * The purchase invoice (what the lab owes the supplier for a delivery) or the receipt (goods received in good order,
 * and what was paid), on the lab's letterhead. Both come from the same recorded delivery.
 */
export default function PurchaseDoc({ p, kind }: { p: Purchase; kind: "invoice" | "receipt" }) {
  const items = itemsOf(p.id), total = totalOf(items), owed = total - p.amount_paid_ngn, staff = staffMap(), credit = p.payment_method.startsWith("On credit"), BRAND = { name: lab().name };
  const number = `${kind === "invoice" ? "INV" : "RCT"}-${p.id.slice(4)}`;
  return (
    <Letterhead label={`${kind === "invoice" ? "Purchase invoice" : "Receipt"} ${number}`}>
      <h2>{kind === "invoice" ? "PURCHASE INVOICE" : "GOODS RECEIVED RECEIPT"}</h2>
      <div className="pblock">
        <div><span>{kind === "invoice" ? "INVOICE NO." : "RECEIPT NO."}</span><b className="mono">{number}</b></div>
        <div><span>DATE RECEIVED</span><b>{dmy(p.received_on)}</b></div>
        <div><span>SUPPLIER</span><b>{p.supplier}</b></div>
        <div><span>SUPPLIER&apos;S REF.</span><b>{p.supplier_ref ?? "—"}</b></div>
        <div><span>SUPPLIER CONTACT</span><b>{p.supplier_contact ?? "—"}</b></div>
        <div><span>BOUGHT BY</span><b>{BRAND.name}</b></div>
        <div><span>PAYMENT</span><b>{p.payment_method}</b></div>
        <div><span>DELIVERY</span><b className="mono">{p.id}</b></div>
      </div>
      <div className="tablewrap"><table className="rtab">
        <thead><tr><th>#</th><th>Item</th><th>Kind</th><th>Lot / serial no.</th><th>Qty</th><th>Price each</th><th>Amount</th></tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.line}><td>{i.line}</td><td>{i.description}{i.expiry ? <span style={{ color: "var(--ink-2)" }}> · exp {dmy(i.expiry)}</span> : null}</td><td>{CATEGORY_LABEL[i.category]}</td>
            <td>{[i.lot_no && `Lot ${i.lot_no}`, i.serial_no && `S/N ${i.serial_no}`].filter(Boolean).join(" · ") || "—"}</td>
            <td>{i.qty} {i.unit}{i.qty === 1 ? "" : "s"}</td><td>{naira(i.unit_cost_ngn)}</td><td className="res">{naira(i.qty * i.unit_cost_ngn)}</td></tr>))}</tbody>
        <tfoot>
          <tr><td colSpan={6} style={{ textAlign: "right" }}><b>Total</b></td><td className="res">{naira(total)}</td></tr>
          <tr><td colSpan={6} style={{ textAlign: "right" }}>Paid</td><td>{naira(p.amount_paid_ngn)}</td></tr>
          <tr><td colSpan={6} style={{ textAlign: "right" }}><b>{owed > 0 ? "Balance due to supplier" : "Balance"}</b></td><td className="res">{naira(owed)}</td></tr>
        </tfoot>
      </table></div>
      {p.note && <p style={{ margin: 0 }}><b>Note:</b> {p.note}</p>}
      <p style={{ margin: 0 }}>{kind === "invoice"
        ? `Goods supplied by ${p.supplier} to ${BRAND.name}. ${owed > 0 ? `${naira(owed)} remains to be paid.` : "Paid in full."}`
        : `${BRAND.name} received the goods listed above from ${p.supplier} on ${dmy(p.received_on)}${p.amount_paid_ngn ? ` and has paid ${naira(p.amount_paid_ngn)}${credit ? " so far" : ` by ${p.payment_method.toLowerCase()}`}` : ""}.${owed > 0 ? ` ${naira(owed)} is still owed.` : ""}${items.some((i) => i.reagent_id) ? " Reagents and kits stay in quarantine until they pass new-lot verification." : ""}`}</p>
      <div className="sigs">
        <div className="sig"><span className="k">RECEIVED BY</span><div className="pending" style={{ color: "var(--ink-2)", fontWeight: 400 }}>____________________</div>
          <b>{staff[p.received_by]?.display_name ?? "—"}</b><span>{BRAND.name}</span></div>
        <div className="sig"><span className="k">{kind === "invoice" ? "SUPPLIER" : "DELIVERED BY"}</span><div className="pending" style={{ color: "var(--ink-2)", fontWeight: 400 }}>____________________</div>
          <b>{p.supplier}</b><span>Name and signature</span></div>
      </div>
    </Letterhead>
  );
}
