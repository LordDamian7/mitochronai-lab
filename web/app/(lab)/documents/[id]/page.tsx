import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import UploadDocument from "@/components/UploadDocument";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isDemo } from "@/lib/demo";
import { shortDateTime } from "@/lib/format";
import { archiveDocument, DOC_KINDS, documentText, KIND_LABEL } from "@/lib/knowledge";
import { isManager } from "@/lib/staff";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = /^DOC-\d{3,}$/.test(id) ? documentText(id) : undefined;
  return { title: d ? d.title : "Document" };
}

async function archive(formData: FormData) {
  "use server";
  const me = await requireUser();
  const id = String(formData.get("id") ?? "");
  const r = archiveDocument(id, me);
  redirect(r.ok ? `/documents/${id}?archived=1` : `/documents/${id}?error=${encodeURIComponent(r.reason)}`);
}

export default async function DocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; archived?: string; error?: string; replace?: string }> }) {
  const me = await requireUser();
  const { id } = await params, f = await searchParams;
  const d = /^DOC-\d{3,}$/.test(id) ? documentText(id) : undefined;
  if (!d) notFound();
  const canEdit = isManager(me) && !isDemo() && d.active === 1;
  // The chain of versions: older ones this replaced, and the one that replaced it.
  const history = db().prepare(`WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT l.replaces FROM lab_documents l JOIN up ON l.id = up.id WHERE l.replaces IS NOT NULL),
    down(id) AS (SELECT ?1 UNION SELECT l.id FROM lab_documents l JOIN down ON l.replaces = down.id)
    SELECT id, version, active, uploaded_at FROM lab_documents WHERE id IN (SELECT id FROM up UNION SELECT id FROM down) ORDER BY version DESC`).all(id) as { id: string; version: number; active: number; uploaded_at: string }[];
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow"><Link href="/documents">Documents for Gaya</Link> · {KIND_LABEL[d.kind]}</div><h1>{d.title}</h1>
        <p className="sub">Version {d.version} · added {shortDateTime(d.uploaded_at)} · {d.audience === "everyone" ? "Gaya may quote it to staff and customers" : "Gaya uses it with staff only"}{d.active ? "" : " · archived, not used by Gaya"}</p></div></div>
      {f.saved && <div className="notice" role="status" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>Saved as version {f.saved}. Gaya uses it from now on.</div>}
      {f.archived && <div className="notice" role="status">Archived. Gaya no longer uses this document; it stays here for the record.</div>}
      {f.error && <div className="notice err" role="alert">{f.error}</div>}
      <div className="grid2">
        <section className="panel" aria-labelledby="h-text">
          <div className="panel-head"><div><h2 id="h-text">Text Gaya reads</h2><p>{d.body.length.toLocaleString()} characters</p></div></div>
          <div className="panel-body"><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "70vh", overflow: "auto", fontSize: 14, lineHeight: 1.55 }}>{d.body}</div></div>
        </section>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {history.length > 1 && (
            <section className="panel" aria-labelledby="h-ver">
              <div className="panel-head"><div><h2 id="h-ver">Versions</h2></div></div>
              <ul className="plain-list panel-body">{history.map((h) => (
                <li key={h.id}>{h.id === id ? <b>v{h.version}</b> : <Link href={`/documents/${h.id}`}>v{h.version}</Link>} <span className="sub">· {shortDateTime(h.uploaded_at)}{h.active ? " · in use" : ""}</span></li>))}</ul>
            </section>
          )}
          {canEdit && (
            <section className="panel" aria-labelledby="h-new">
              <div className="panel-head"><div><h2 id="h-new">Upload a new version</h2><p>The current version is kept, archived</p></div></div>
              <div className="panel-body">
                <UploadDocument kinds={DOC_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} replaces={d.id} defaults={{ title: d.title, kind: d.kind, audience: d.audience }} />
              </div>
            </section>
          )}
          {canEdit && (
            <section className="panel" aria-labelledby="h-arch">
              <div className="panel-head"><div><h2 id="h-arch">Stop using it</h2><p>Archive: Gaya stops using it, the text stays here</p></div></div>
              <form action={archive} className="panel-body"><input type="hidden" name="id" value={d.id} /><button className="btn" type="submit">Archive this document</button></form>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
