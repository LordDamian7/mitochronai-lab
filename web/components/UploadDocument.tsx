"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Kind = { value: string; label: string };

/** Sends a document to /api/documents/upload. With `replaces`, the new file becomes the next version of that document. */
export default function UploadDocument({ kinds, replaces, defaults }: { kinds: Kind[]; replaces?: string; defaults?: { title: string; kind: string; audience: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = replaces ? `/documents/${replaces}` : "/documents";
  return (
    <form className="form-grid" style={{ display: "grid", gap: 10 }} onSubmit={async (e) => {
      e.preventDefault();
      const f = e.currentTarget.elements;
      const file = (f.namedItem("file") as HTMLInputElement).files?.[0];
      if (!file) return;
      const val = (n: string) => encodeURIComponent((f.namedItem(n) as HTMLInputElement | HTMLSelectElement).value);
      setBusy(true); setError(null);
      try {
        const res = await fetch("/api/documents/upload", {
          method: "POST", body: file,
          headers: { "Content-Type": "application/octet-stream", "x-doc-filename": encodeURIComponent(file.name), "x-doc-title": val("title"),
            "x-doc-kind": val("kind"), "x-doc-audience": val("audience"), ...(replaces ? { "x-doc-replaces": encodeURIComponent(replaces) } : {}) },
        });
        const r = await res.json().catch(() => ({ ok: false, reason: "The app didn't answer properly. Try again." }));
        if (!r.ok) { setError(r.reason); return; }
        router.push(`/documents/${r.id}?saved=${r.version}`);
        router.refresh();
      } finally { setBusy(false); }
    }}>
      <label className="field" htmlFor="doc-title">Title<input id="doc-title" name="title" required minLength={3} maxLength={120} defaultValue={defaults?.title} placeholder="e.g. Sample rejection criteria" /></label>
      <label className="field" htmlFor="doc-kind">Kind
        <select id="doc-kind" name="kind" defaultValue={defaults?.kind ?? "sop"}>{kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></label>
      <label className="field" htmlFor="doc-audience">Gaya may share it with
        <select id="doc-audience" name="audience" defaultValue={defaults?.audience ?? "staff"}>
          <option value="staff">Staff only</option>
          <option value="everyone">Staff and customers (quoted word for word)</option>
        </select></label>
      <label className="field" htmlFor="doc-file">File (.txt, .md, .csv or Word .docx, up to 3 MB)
        <input id="doc-file" name="file" type="file" accept=".txt,.md,.csv,.docx" required /></label>
      {error && <div className="notice err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Reading the file…" : replaces ? "Upload new version" : "Add document"}</button>
        {replaces && <a className="btn" href={back}>Cancel</a>}
      </div>
    </form>
  );
}
