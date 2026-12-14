import { redirect } from "next/navigation";
import { ApiKeyForm } from "@/components/BrainSettings";
import { apiConfig, PROVIDERS } from "@/lib/brain";
import { canStoreSecrets } from "@/lib/secrets";
import ModelPicker from "@/components/ModelPicker";
import { requireUser } from "@/lib/auth";
import { DEMO_DISABLED, isDemo } from "@/lib/demo";
import { NOT_LISTED } from "@/lib/models";
import { audit, db } from "@/lib/db";
import { publish } from "@/lib/events";
import { lab } from "@/lib/lab";
import { emailReady, emailSettings } from "@/lib/email";
import { dateTime } from "@/lib/format";
import { isManager, ROLE_LABEL, type Role } from "@/lib/staff";

export const metadata = { title: "Settings" };
const MODELS = [
  ["local", "Local language model on the lab's computer (for drafting)", "Runs on this computer through Ollama; drafts stay in the building. Planned: blocking the model from the internet is not enforced yet."],
  ["byo", "The lab's own API key", "Gaya's general answers to staff come from a cloud model the lab pays for (OpenAI, Anthropic or another). Staff questions are sent to that provider; lab facts and the safety rules never depend on it."],
  ["connect", "MitochronAi Connect", "Planned: a managed model. Not available yet."],
] as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

async function save(formData: FormData) {
  "use server";
  const me = await requireUser();
  if (!isManager(me)) redirect("/settings?error=1");
  if (isDemo()) redirect(`/settings?error=demo`);
  const L = lab();
  const model = String(formData.get("model"));
  const comments = formData.get("comments") === "on" ? 1 : 0;
  if (!["local", "byo", "connect"].includes(model)) redirect("/settings?error=1");
  db().prepare("UPDATE labs SET model_source = ?, comments_enabled = ? WHERE id = ?").run(model, comments, L.id);
  if (model !== L.model_source) audit({ type: "human", id: me.id }, "settings.model", `Gaya's model source changed from ${L.model_source} to ${model}`);
  if (comments !== L.comments_enabled) audit({ type: "human", id: me.id }, "settings.comments", `Optional AI-drafted comments turned ${comments ? "on" : "off"}`);
  publish("settings.changed", undefined, me.display_name);
  redirect("/settings?saved=1");
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const me = await requireUser();
  const { saved, error } = await searchParams;
  const L = lab(), canEdit = isManager(me);
  const em = { ready: emailReady(), s: emailSettings(), last: (db().prepare("SELECT MAX(at) at FROM email_messages WHERE direction = 'in'").get() as { at: string | null }).at };
  const staff = db().prepare("SELECT id, display_name, role, username, active FROM staff ORDER BY role DESC, display_name").all() as { id: string; display_name: string; role: string; username: string | null; active: number }[];
  const roster = db().prepare("SELECT staff_id, weekday FROM duty_roster").all() as { staff_id: string; weekday: number }[];
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">{L.name}</div><h1>Settings</h1></div></div>
      {saved && <div className="notice" role="status" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>Settings saved and recorded in the audit log.</div>}
      {error && <div className="notice err" role="alert">{error === "demo" ? DEMO_DISABLED : "Only a chief scientist or administrator can change settings."}</div>}
      <form action={save} className="grid2">
        <section className="panel" aria-labelledby="h-model">
          <div className="panel-head"><div><h2 id="h-model">Where Gaya&apos;s model runs</h2><p>Patient records stay in this lab&apos;s workspace whichever you choose</p></div></div>
          <div className="panel-body">
            <fieldset className="field checks-list" style={{ gridTemplateColumns: "minmax(0,1fr)" }} disabled={!canEdit}><legend className="sr-only">Model source</legend>
              {MODELS.filter(([v]) => !(isDemo() && v === "connect")).map(([v, l, d]) => (
                <label key={v} htmlFor={`m-${v}`} style={{ alignItems: "flex-start", padding: "10px 12px" }}>
                  <input type="radio" id={`m-${v}`} name="model" value={v} defaultChecked={L.model_source === v} style={{ marginTop: 2 }} />
                  <span><b>{l}</b><br /><span className="sub">{d}</span></span>
                </label>
              ))}
            </fieldset>
            <p className="sub" style={{ margin: 0 }}>{isDemo() ? "How a lab could choose; not active in this demo." : "Every change is recorded in the audit log."}</p>
          </div>
        </section>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
          {!isDemo() && <section className="panel" aria-labelledby="h-com">
            <div className="panel-head"><div><h2 id="h-com">Optional comments</h2><p>Off by default. Gaya adds no clinical interpretation of its own.</p></div></div>
            <div className="panel-body">
              <fieldset className="checks-inline" disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}><legend className="sr-only">Comments</legend>
                <label htmlFor="comments"><input type="checkbox" id="comments" name="comments" defaultChecked={!!L.comments_enabled} /> Let Gaya draft a comment on each report for a scientist to edit</label>
              </fieldset>
            </div>
          </section>}
          {canEdit && !isDemo() && <div><button className="btn btn-primary" type="submit">Save settings</button></div>}
          <section className="panel" aria-labelledby="h-staff">
            <div className="panel-head"><div><h2 id="h-staff">Staff and duty roster</h2><p>Gaya checks every result against this roster</p></div>{canEdit && <a className="btn btn-sm" href="/staff">Manage staff</a>}</div>
            <div className="tablewrap"><table className="grid cards" style={{ minWidth: 0 }}>
              <thead><tr><th>Name</th><th>Role</th><th>On duty</th></tr></thead>
              <tbody>{staff.map((s) => (
                <tr key={s.id}><td data-label="Name" className="primary">{s.display_name}<br /><span className="sub mono">{s.username ?? "no login"}</span></td>
                  <td data-label="Role">{s.role === "chief_scientist" ? <span className="pill info">Chief scientist</span> : s.role === "admin" ? <span className="pill mute">Administrator</span> : <span className="pill mute">{ROLE_LABEL[s.role as Role] ?? s.role}</span>}</td>
                  <td data-label="On duty" className="sub">{roster.filter((r) => r.staff_id === s.id).map((r) => DAYS[r.weekday - 1]).join(" · ") || "—"}</td></tr>))}</tbody>
            </table></div>
          </section>
        </div>
      </form>
      {canEdit && (
        <div style={{ marginTop: 18 }}>
          <section className="panel" aria-labelledby="h-api">
            <div className="panel-head"><div><h2 id="h-api">Model API key</h2><p>{L.model_source === "byo" ? "In use: Gaya's general answers come from this API" : "Used when \"The lab's own API key\" is chosen above"}</p></div></div>
            <div className="panel-body">
              <ApiKeyForm api={isDemo() ? null : apiConfig()} providers={PROVIDERS} disabled={isDemo()} secretsReady={canStoreSecrets()} />
              {isDemo() && <p className="sub">{DEMO_DISABLED}</p>}
            </div>
          </section>
          <section className="panel" aria-labelledby="h-email" style={{ marginTop: 18 }}>
            <div className="panel-head"><div><h2 id="h-email">Gaya by email</h2><p>Customers email the lab; Gaya drafts each reply and staff send it</p></div></div>
            <div className="panel-body">
              <dl className="facts">
                <dt>Status</dt><dd>{em.ready.ok ? "On" : em.ready.reason}</dd>
                <dt>Front-desk address</dt><dd className="mono">{em.s.from || "Not set"}</dd>
                <dt>Most replies a day</dt><dd>{em.s.dailyCap}</dd>
                <dt>Last email received</dt><dd>{em.last ? dateTime(em.last) : "None yet"}</dd>
              </dl>
              <p className="sub">These are server settings (GAYA_EMAIL_ENABLED, RESEND_API_KEY, RESEND_WEBHOOK_SECRET, MCL_EMAIL_FROM). The lab&apos;s administrator sets them where the server runs; they can&apos;t be changed here.</p>
            </div>
          </section>
        </div>
      )}
      {(L.model_source === "local" || isDemo()) && (
        <section className="panel" aria-labelledby="h-local">
          <div className="panel-head"><div><h2 id="h-local">Local language model (for drafting)</h2><p>Choose, download and test the model Gaya drafts with on this computer</p></div></div>
          <div className="panel-body"><ModelPicker canEdit={canEdit} notListed={NOT_LISTED} /></div>
        </section>
      )}
    </>
  );
}
