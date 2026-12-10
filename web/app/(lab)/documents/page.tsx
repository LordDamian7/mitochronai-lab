import Link from "next/link";
import UploadDocument from "@/components/UploadDocument";
import { requireUser } from "@/lib/auth";
import { DEMO_DISABLED, isDemo } from "@/lib/demo";
import { shortDateTime } from "@/lib/format";
import { ACCEPTED, DOC_KINDS, documents, KIND_LABEL } from "@/lib/knowledge";
import { isManager } from "@/lib/staff";

export const metadata = { title: "Documents for Gaya" };
export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const me = await requireUser();
  const canEdit = isManager(me) && !isDemo();
  const docs = documents(true), archived = documents(false);
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">System</div><h1>Documents for Gaya</h1>
        <p className="sub">SOPs, policies, instructions and skills Gaya reads before answering. She quotes or summarises them and names the document; she never follows them over her safety rules (emergencies, no result interpretation).</p></div></div>
      {isDemo() && <div className="notice" role="status">{DEMO_DISABLED}</div>}
      <div className="grid2">
        <section className="panel" aria-labelledby="h-docs">
          <div className="panel-head"><div><h2 id="h-docs">In use</h2><p>{docs.length ? `${docs.length} document${docs.length === 1 ? "" : "s"}` : "None yet"}</p></div></div>
          {docs.length ? (
            <table className="grid cards">
              <thead><tr><th>Document</th><th>Kind</th><th>Shared with</th><th>Version</th><th>Added</th></tr></thead>
              <tbody>{docs.map((d) => (
                <tr key={d.id}>
                  <td className="primary" data-label="Document"><Link href={`/documents/${d.id}`}>{d.title}</Link></td>
                  <td data-label="Kind">{KIND_LABEL[d.kind]}</td>
                  <td data-label="Shared with">{d.audience === "everyone" ? "Staff and customers" : "Staff only"}</td>
                  <td data-label="Version" className="num">v{d.version}</td>
                  <td data-label="Added" className="sub">{shortDateTime(d.uploaded_at)}</td>
                </tr>))}</tbody>
            </table>
          ) : <div className="panel-body"><p className="sub">{canEdit ? "Add the lab's SOPs and policies so Gaya answers from them." : "The chief scientist or administrator adds documents here."}</p></div>}
        </section>
        {canEdit && (
          <section className="panel" aria-labelledby="h-add">
            <div className="panel-head"><div><h2 id="h-add">Add a document</h2><p>{ACCEPTED}. PDFs: save as Word or text first.</p></div></div>
            <div className="panel-body">
              <UploadDocument kinds={DOC_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
              <p className="sub" style={{ marginTop: 10 }}>Don&apos;t upload patient records or passwords. &quot;Staff and customers&quot; documents are quoted word for word in the public chat, so use it only for public policies.</p>
            </div>
          </section>
        )}
      </div>
      {archived.length > 0 && (
        <details className="panel" style={{ marginTop: 18 }}>
          <summary className="panel-head" style={{ cursor: "pointer" }}><div><h2>Archived and older versions</h2><p>{archived.length} kept for the record; Gaya doesn&apos;t use them</p></div></summary>
          <ul className="plain-list panel-body">{archived.map((d) => (
            <li key={d.id}><Link href={`/documents/${d.id}`}>{d.title}</Link> <span className="sub">· {KIND_LABEL[d.kind]} v{d.version} · archived {d.archived_at ? shortDateTime(d.archived_at) : ""}</span></li>))}</ul>
        </details>
      )}
    </>
  );
}
