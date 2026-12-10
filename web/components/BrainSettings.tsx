"use client";
import { useActionState, useState } from "react";
import { removeKeyAction, saveApiAction, testApiAction, type ActionState } from "@/app/(lab)/settings/actions";

type Provider = "openai" | "anthropic" | "openai_compatible";
type Api = { provider: Provider; base_url: string; model: string; key_name: string; key_hint: string | null; has_key: boolean; last_test_at: string | null; last_test_ok: number | null } | null;
type ProviderInfo = Record<Provider, { label: string; base: string; model: string; keyName: string }>;

function Note({ s }: { s: ActionState }) {
  if (!s?.message) return null;
  return <div className={`notice${s.ok ? "" : " err"}`} role={s.ok ? "status" : "alert"} style={s.ok ? { background: "var(--ok-bg)", color: "var(--ok)" } : undefined}>{s.message}</div>;
}

/** The lab's own API key for Gaya's model. The key is write-only: the page shows its last 4 characters at most. */
export function ApiKeyForm({ api, providers, disabled, secretsReady }: { api: Api; providers: ProviderInfo; disabled: boolean; secretsReady: boolean }) {
  const [saved, save, saving] = useActionState(saveApiAction, null);
  const [tested, test, testing] = useActionState(testApiAction, null);
  const [removed, remove] = useActionState(removeKeyAction, null);
  const [p, setP] = useState<Provider>(api?.provider ?? "openai");
  const d = providers[p];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {!secretsReady && <div className="notice" role="status">Keys can&apos;t be saved yet: the administrator must set <span className="mono">MCL_SECRET_KEY</span> (32 or more random characters) on the server. It encrypts the keys stored here.</div>}
      <form action={save} className="form-grid" autoComplete="off">
        <fieldset disabled={disabled} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <label className="field" htmlFor="provider">Provider
            <select id="provider" name="provider" value={p} onChange={(e) => setP(e.target.value as Provider)}>
              {(Object.keys(providers) as Provider[]).map((k) => <option key={k} value={k}>{providers[k].label}</option>)}
            </select></label>
          <label className="field" htmlFor="base_url">API address {p !== "openai_compatible" && <span className="sub">(leave blank for {d.base})</span>}
            <input id="base_url" name="base_url" type="url" inputMode="url" placeholder={d.base || "https://…/v1"} defaultValue={api?.provider === p && api.base_url !== d.base ? api.base_url : ""} required={p === "openai_compatible"} /></label>
          <label className="field" htmlFor="model">Model name
            <input id="model" name="model" placeholder={d.model || "model name"} defaultValue={api?.provider === p ? api.model : d.model} required maxLength={100} /></label>
          <label className="field" htmlFor="key_name">API key name
            <input id="key_name" name="key_name" className="mono" defaultValue={api?.key_name ?? d.keyName} key={`kn-${p}`} required maxLength={60} /></label>
          <label className="field" htmlFor="key_value">API key value {api?.has_key && <span className="sub">(saved: {api.key_hint}; leave blank to keep it)</span>}
            <input id="key_value" name="key_value" type="password" className="mono" autoComplete="new-password" spellCheck={false} placeholder={api?.has_key ? "Paste a new key to replace it" : "Paste the key"} maxLength={400} /></label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </fieldset>
      </form>
      <Note s={saved} />
      {api?.has_key && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <form action={test}><button className="btn" type="submit" disabled={disabled || testing}>{testing ? "Testing…" : "Test the key"}</button></form>
          <form action={remove}><button className="btn" type="submit" disabled={disabled}>Remove the key</button></form>
          {api.last_test_at && <span className="sub">Last test: {api.last_test_ok ? "passed" : "failed"}</span>}
        </div>
      )}
      <Note s={tested} /><Note s={removed} />
    </div>
  );
}
