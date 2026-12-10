import { audit, db, nowIso } from "./db";
import { reagents, receiveLot } from "./inventory";

/**
 * Deliveries the lab buys: reagents, test kits, equipment (microscopes, centrifuges, analysers), other laboratory
 * medical devices and consumables. Each delivery gets a purchase invoice and a goods-received receipt, printed on the
 * letterhead from these rows. Reagents and kits from the reagent list also become a lot in quarantine, as before.
 */
export type Category = "reagent" | "test_kit" | "equipment" | "device" | "consumable";
export const CATEGORIES: [Category, string, string][] = [
  ["reagent", "Reagent", "kit"],
  ["test_kit", "Test kit", "kit"],
  ["equipment", "Equipment (microscope, centrifuge, analyser…)", "unit"],
  ["device", "Other laboratory medical device", "unit"],
  ["consumable", "Consumables (tubes, slides, gloves…)", "pack"],
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(([k, l]) => [k, l.replace(/ \(.*\)$/, "")])) as Record<Category, string>;
export const PAYMENT_METHODS = ["Cash", "Bank transfer", "POS (card)", "Cheque", "On credit (pay later)"];
export const MAX_LINES = 6;

export type Purchase = { id: string; supplier: string; supplier_contact: string | null; supplier_ref: string | null; received_on: string; payment_method: string; amount_paid_ngn: number; note: string | null; received_by: string; created_at: string };
export type PurchaseItem = { purchase_id: string; line: number; category: Category; description: string; reagent_id: string | null; lot_no: string | null; expiry: string | null; serial_no: string | null; qty: number; unit: string; unit_cost_ngn: number };
export type LineInput = { category: string; reagent_id: string; description: string; lot_no: string; expiry: string; serial_no: string; qty: string; unit_cost: string };

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });
const money = (raw: string) => Number(raw.replace(/[₦,\s]/g, ""));

export const purchase = (id: string) => db().prepare("SELECT * FROM purchases WHERE id = ?").get(id) as Purchase | undefined;
export const itemsOf = (id: string) => db().prepare("SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY line").all(id) as PurchaseItem[];
export const totalOf = (items: PurchaseItem[]) => items.reduce((s, i) => s + i.qty * i.unit_cost_ngn, 0);
export const recentPurchases = (limit = 12) => db().prepare(`SELECT p.*, COALESCE(SUM(i.qty * i.unit_cost_ngn), 0) total, COUNT(i.line) lines
  FROM purchases p LEFT JOIN purchase_items i ON i.purchase_id = p.id GROUP BY p.id ORDER BY p.created_at DESC LIMIT ?`).all(limit) as (Purchase & { total: number; lines: number })[];
/** Equipment, devices and consumables bought (reagents and kits are tracked as lots on the stock table). */
export const equipmentRegister = () => db().prepare(`SELECT i.*, p.supplier, p.received_on FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
  WHERE i.reagent_id IS NULL ORDER BY p.received_on DESC, i.purchase_id DESC, i.line`).all() as (PurchaseItem & { supplier: string; received_on: string })[];

/** Record a delivery with one or more items. Everything is saved in one transaction, or nothing is. */
export function recordPurchase(input: { supplier: string; supplier_contact: string; supplier_ref: string; payment_method: string; amount_paid: string; note: string; lines: LineInput[] }, by: string):
  { ok: true; id: string } | Fail {
  const supplier = input.supplier.trim().replace(/\s+/g, " ");
  if (supplier.length < 2 || supplier.length > 120) return fail("Enter the supplier's name.");
  if (!PAYMENT_METHODS.includes(input.payment_method)) return fail("Choose how the delivery was paid for.");
  const filled = input.lines.filter((l) => l.category || l.reagent_id || l.description.trim() || l.qty.trim() || l.unit_cost.trim());
  if (!filled.length) return fail("Add at least one item to the delivery.");
  const known = new Map(reagents().map((r) => [r.id, r]));
  const lines: Omit<PurchaseItem, "purchase_id">[] = [];
  for (const [i, l] of filled.entries()) {
    const n = `Item ${i + 1}`;
    const cat = CATEGORIES.find(([k]) => k === l.category);
    if (!cat) return fail(`${n}: choose what kind of item it is.`);
    const r = l.reagent_id ? known.get(l.reagent_id) : undefined;
    if (l.reagent_id && !r) return fail(`${n}: choose a reagent from the list.`);
    if (r && cat[0] !== "reagent" && cat[0] !== "test_kit") return fail(`${n}: only reagents and test kits can be linked to the reagent list.`);
    const description = (r ? r.name : l.description).trim().replace(/\s+/g, " ");
    if (description.length < 2 || description.length > 160) return fail(`${n}: describe the item (for example "Binocular microscope, Olympus CX23").`);
    const qty = Number(l.qty), cost = money(l.unit_cost);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) return fail(`${n}: enter the quantity received (1-10,000).`);
    if (!l.unit_cost.trim() || !Number.isInteger(cost) || cost < 0 || cost > 100_000_000) return fail(`${n}: enter the price per ${cat[2]} in naira.`);
    const lot = l.lot_no.trim().toUpperCase(), serial = l.serial_no.trim().slice(0, 60);
    if (r && (!lot || !l.expiry)) return fail(`${n}: enter the lot number and expiry date printed on the kit.`);
    lines.push({ line: i + 1, category: cat[0], description, reagent_id: r?.id ?? null, lot_no: lot || null, expiry: l.expiry || null, serial_no: serial || null, qty, unit: cat[2], unit_cost_ngn: cost });
  }
  const total = lines.reduce((s, l) => s + l.qty * l.unit_cost_ngn, 0);
  const credit = input.payment_method.startsWith("On credit");
  const paid = input.amount_paid.trim() === "" ? (credit ? 0 : total) : money(input.amount_paid);
  if (!Number.isInteger(paid) || paid < 0) return fail("Enter the amount paid in naira, or leave it empty if it was paid in full.");
  if (paid > total) return fail(`The amount paid (₦${paid.toLocaleString("en-NG")}) is more than the delivery total (₦${total.toLocaleString("en-NG")}).`);

  const d = db();
  const last = d.prepare("SELECT id FROM purchases ORDER BY id DESC LIMIT 1").get() as { id: string } | undefined;
  const id = `PUR-${String((last ? Number(last.id.slice(4)) : 0) + 1).padStart(4, "0")}`;
  const today = nowIso().slice(0, 10);
  d.exec("BEGIN");
  try {
    d.prepare("INSERT INTO purchases (id, supplier, supplier_contact, supplier_ref, received_on, payment_method, amount_paid_ngn, note, received_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(id, supplier, input.supplier_contact.trim().slice(0, 120) || null, input.supplier_ref.trim().slice(0, 60) || null, today, input.payment_method, paid, input.note.trim().slice(0, 500) || null, by, nowIso());
    for (const l of lines) {
      d.prepare("INSERT INTO purchase_items (purchase_id, line, category, description, reagent_id, lot_no, expiry, serial_no, qty, unit, unit_cost_ngn) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, l.line, l.category, l.description, l.reagent_id, l.lot_no, l.expiry, l.serial_no, l.qty, l.unit, l.unit_cost_ngn);
      if (l.reagent_id) {
        const r = receiveLot({ reagent_id: l.reagent_id, lot_no: l.lot_no!, expiry: l.expiry!, kits: l.qty, cost: l.unit_cost_ngn }, by);
        if (!r.ok) throw new Error(`Item ${l.line}: ${r.reason}`);
      }
    }
    audit({ type: "human", id: by }, "purchase.recorded",
      `${id} from ${supplier}: ${lines.length} item${lines.length === 1 ? "" : "s"}, total ₦${total.toLocaleString("en-NG")}, paid ₦${paid.toLocaleString("en-NG")} (${input.payment_method}); invoice and receipt generated`, "purchase", id);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    return fail(e instanceof Error ? e.message : "Saving the delivery failed.");
  }
  return { ok: true, id };
}
