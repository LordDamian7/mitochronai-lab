"use client";
import { useCallback, useEffect, useState } from "react";

type Pull = { status: string; completed: number; total: number; done: boolean; error: string | null };
type Model = {
  tag: string; name: string; publisher: string; sizeGb: number; ramGb: number; licence: string; licenceUrl: string; sourceUrl: string;
  medical: boolean; note: string; installed: boolean; blocked: string | null; pull: Pull | null;
};
type State = { demo: boolean; ollama: { running: boolean; version: string | null }; chosen: string | null; disk: { dir: string; freeGb: number } | null; models: Model[] };

const pct = (p: Pull) => (p.total ? Math.round((p.completed / p.total) * 100) : 0);

/** Local mode: pick, download and test the language model Gaya drafts with. Every action is checked and audited on the server. */
export default function ModelPicker({ canEdit, notListed }: { canEdit: boolean; notListed: string }) {
  const [s, setS] = useState<State | null>(null);
  const [tag, setTag] = useState<string>("");
  const [accepted, setAccepted] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<{ text: string; ms: number; model: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/models", { cache: "no-store" });
    if (!r.ok) return;
    const j = (await r.json()) as State;
    setS(j);
    setTag((t) => t || j.chosen || j.models[0]?.tag || "");
  }, []);
  useEffect(() => { void load(); }, [load]);
  const downloading = !!s?.models.some((m) => m.pull && !m.pull.done);
  useEffect(() => {
    if (!downloading) return;
    const t = setInterval(() => void load(), 1500);
    return () => clearInterval(t);
  }, [downloading, load]);

  const post = async (body: object) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({ ok: false, reason: "The app didn't answer properly. Try again." }));
      await load();
      return j as { ok: boolean; reason?: string; text?: string; ms?: number; model?: string };
    } finally { setBusy(false); }
  };

  if (!s) return <p className="sub" style={{ margin: 0 }}>Checking this computer…</p>;
  const m = s.models.find((x) => x.tag === tag) ?? s.models[0];
  const chosen = s.models.find((x) => x.tag === s.chosen);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {s.demo ? <div className="notice" role="note">This shows how a lab chooses Gaya&apos;s model. Downloads are off in the public demo, and no model runs here.</div>
        : !s.ollama.running ? <div className="notice err" role="alert">Ollama isn&apos;t running on this computer. Install it from <a href="https://ollama.com/download">ollama.com/download</a>, start it, then reload this page.</div>
        : <p className="sub" style={{ margin: 0 }}>Ollama {s.ollama.version} is running.{s.disk ? ` ${s.disk.freeGb.toFixed(1)} GB free where models are stored.` : ""} {chosen ? <>Gaya drafts with <b>{chosen.name}</b>.</> : "No model chosen yet."}</p>}

      <label className="field" htmlFor="model-pick">Model
        <select id="model-pick" value={m.tag} onChange={(e) => { setTag(e.target.value); setAccepted(false); setMsg(null); setDraft(null); }}>
          {s.models.map((x) => <option key={x.tag} value={x.tag}>{x.name} · {x.sizeGb} GB{x.installed ? " · downloaded" : ""}{x.tag === s.chosen ? " · in use" : ""}</option>)}
        </select>
      </label>

      <div aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 4, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 8 }}>
        <div><b>{m.name}</b> by {m.publisher}{m.medical && <> · <span className="pill info">trained on medical text</span></>}</div>
        <div>Download {m.sizeGb} GB · needs about {m.ramGb} GB of memory · licence: <a href={m.licenceUrl} target="_blank" rel="noreferrer">{m.licence}</a> · <a href={m.sourceUrl} target="_blank" rel="noreferrer">source</a></div>
        <div className="sub">{m.note}</div>
      </div>

      {!s.demo && canEdit && s.ollama.running && (
        m.pull && !m.pull.done ? (
          <div><progress max={100} value={pct(m.pull)} style={{ width: "100%" }} aria-label={`Downloading ${m.name}`} />
            <p className="sub" style={{ margin: 0 }}>{m.pull.total ? `${(m.pull.completed / 1e9).toFixed(2)} of ${(m.pull.total / 1e9).toFixed(2)} GB (${pct(m.pull)}%)` : m.pull.status}. You can leave this page; the download continues.</p></div>
        ) : m.installed ? (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {m.tag !== s.chosen && <button className="btn btn-primary" type="button" disabled={busy} onClick={async () => { const r = await post({ action: "choose", tag: m.tag }); setMsg(r.ok ? { ok: true, text: `Gaya now drafts with ${m.name}.` } : { ok: false, text: r.reason ?? "Couldn't change the model." }); }}>Use {m.name} for Gaya</button>}
            {m.tag === s.chosen && <button className="btn" type="button" disabled={busy} onClick={async () => { setDraft(null); const r = await post({ action: "test" }); if (r.ok) setDraft({ text: r.text ?? "", ms: r.ms ?? 0, model: r.model ?? "" }); else setMsg({ ok: false, text: r.reason ?? "The test failed." }); }}>{busy ? "Drafting…" : "Test a draft"}</button>}
          </div>
        ) : m.blocked ? (
          <div className="notice err" role="alert">{m.blocked}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label htmlFor="accept" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><input id="accept" type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} style={{ marginTop: 3 }} />
              <span>The lab has read and accepts the <a href={m.licenceUrl} target="_blank" rel="noreferrer">{m.licence}</a>. The model is downloaded from its publisher&apos;s registry through Ollama.</span></label>
            <div><button className="btn btn-primary" type="button" disabled={busy || !accepted} onClick={async () => { const r = await post({ action: "download", tag: m.tag, accepted }); if (!r.ok) setMsg({ ok: false, text: r.reason ?? "The download didn't start." }); }}>Download {m.name} ({m.sizeGb} GB)</button></div>
          </div>
        )
      )}
      {m.pull?.done && m.pull.error && <div className="notice err" role="alert">Download failed: {m.pull.error}</div>}
      {msg && <div className={`notice${msg.ok ? "" : " err"}`} role={msg.ok ? "status" : "alert"} style={msg.ok ? { background: "var(--ok-bg)", color: "var(--ok)" } : undefined}>{msg.text}</div>}
      {draft && (
        <div className="panel" style={{ margin: 0 }}><div className="panel-body">
          <span className="sub">Drafted by Gaya (AI) with {draft.model} in {(draft.ms / 1000).toFixed(1)} s. It can be wrong. Check it before you use it. Gaya doesn&apos;t see patient results.</span>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{draft.text}</p>
        </div></div>
      )}
      <p className="sub" style={{ margin: 0 }}>Gaya uses this model for drafting only: letters, staff notes, SOP look-ups and summaries of work waiting. It never sends results, flags or diagnoses to the model, and every draft needs a person&apos;s approval. {notListed}</p>
    </div>
  );
}
