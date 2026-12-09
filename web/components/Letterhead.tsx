/* eslint-disable @next/next/no-img-element */
import { DEMO_FOOTER, DEMO_WATERMARK, isDemo, LAB_WEBSITE } from "@/lib/demo";
import { lab } from "@/lib/lab";

/** A blank sheet of the lab's letterhead, for letters, invoices and receipts (same look as the result report). */
export default function Letterhead({ label, className, draft, editable, children }: { label: string; className?: string; draft?: boolean; editable?: boolean; children: React.ReactNode }) {
  const L = lab(), demo = isDemo();
  return (
    <article className={`paper${className ? ` ${className}` : ""}`} aria-label={label}>
      {demo ? <div className="watermark demo" aria-hidden="true">{DEMO_WATERMARK}</div> : draft && <div className="watermark" aria-hidden="true">DRAFT</div>}
      <img className="band" src="/brand/band-top.png" alt="" />
      <div className="lh-top">
        <img src="/brand/logo.png" alt="MitoChron AI: Intelligence. Health. Impact." />
        <div className="lh-contact"><b>{L.name}</b><span>{L.address}</span><span>Tel {L.phone}{demo ? "" : ` · ${LAB_WEBSITE}`}</span></div>
      </div>
      {/* contentEditable lets the administrator adjust a draft's wording before printing; nothing typed here is saved. */}
      <div className="doc" contentEditable={editable || undefined} suppressContentEditableWarning={editable || undefined}>{children}</div>
      <div className="lh-foot"><img src="/brand/band-bottom.png" alt="" />{demo ? <div><b>{DEMO_FOOTER}</b></div> : <div><b>SMARTER INTELLIGENCE · BETTER HEALTH · LASTING IMPACT</b><span>{LAB_WEBSITE}</span></div>}</div>
    </article>
  );
}
