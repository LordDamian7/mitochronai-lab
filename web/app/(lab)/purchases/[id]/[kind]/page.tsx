import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import PrintButton from "@/components/PrintButton";
import PurchaseDoc from "@/components/PurchaseDoc";
import { requireUser } from "@/lib/auth";
import { canSeeBusiness } from "@/lib/business";
import { purchase } from "@/lib/purchases";

export async function generateMetadata({ params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  return { title: `${kind === "receipt" ? "Receipt" : "Invoice"} ${id}` };
}

/** /purchases/PUR-0001/invoice and /purchases/PUR-0001/receipt. Chief scientist and administrators only (they show costs). */
export default async function PurchaseDocPage({ params }: { params: Promise<{ id: string; kind: string }> }) {
  const me = await requireUser();
  if (!canSeeBusiness(me)) redirect("/dashboard?denied=purchases");
  const { id, kind } = await params;
  const p = purchase(id);
  if (!p || (kind !== "invoice" && kind !== "receipt")) notFound();
  const other = kind === "invoice" ? "receipt" : "invoice";
  return (
    <>
      <div className="pagehead noprint">
        <div>
          <div className="eyebrow"><Link href="/inventory#h-deliveries">Deliveries</Link> / <span className="mono">{p.id}</span></div>
          <h1>{kind === "invoice" ? "Purchase invoice" : "Receipt"} for {p.supplier}</h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn" href={`/purchases/${p.id}/${other}`}>Open the {other}</Link>
          <PrintButton>Print or save as PDF</PrintButton>
        </div>
      </div>
      <PurchaseDoc p={p} kind={kind} />
    </>
  );
}
