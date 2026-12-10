import { audit, db, nowIso } from "./db";
import { DEMO_DISABLED, isDemo } from "./demo";
import { lab } from "./lab";
import { draft as ollamaDraft, isInstalled, ollamaStatus } from "./ollama";
import { canStoreSecrets, hint, NO_SECRET_KEY, seal, unseal } from "./secrets";
import { isManager } from "./staff";

/**
 * Gaya's "model brain": where her general answers come from.
 * local = Ollama on this computer; byo = the lab's own API key with a cloud provider.
 * Lab facts (hours, prices) and the rules (no interpretation, emergencies) never come from a model.
 */
type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });
type By = { id: string; role: string };
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const PROVIDERS = {
  openai: { label: "OpenAI", base: "https://api.openai.com/v1", model: "gpt-4.1-mini", keyName: "OPENAI_API_KEY" },
  anthropic: { label: "Anthropic (Claude)", base: "https://api.anthropic.com/v1", model: "claude-haiku-5-5", keyName: "ANTHROPIC_API_KEY" },
  openai_compatible: { label: "Other (OpenAI-compatible API)", base: "", model: "", keyName: "API_KEY" },
} as const;
export type Provider = keyof typeof PROVIDERS;

export type ApiConfig = {
  provider: Provider; base_url: string; model: string; key_name: string; key_hint: string | null; has_key: boolean;
  updated_at: string | null; last_test_at: string | null; last_test_ok: number | null;
};
type Row = Omit<ApiConfig, "has_key"> & { key_enc: string | null };

/** https anywhere; plain http only to this computer (a local gateway). No logins or query strings. */
export function checkApiUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.toString().replace(/\/+$/, "");
}

export function apiConfig(): ApiConfig | null {
  const r = db().prepare("SELECT * FROM model_api WHERE id = 1").get() as Row | undefined;
  if (!r) return null;
  const { key_enc, ...rest } = r;
  return { ...rest, has_key: !!key_enc };
}

export type ApiInput = { provider: string; base_url?: string; model: string; key_name: string; key_value?: string };

/** Saves provider, model and key. A blank key keeps the saved one. The key itself is never logged or shown. */
export function saveApiConfig(input: ApiInput, by: By): { ok: true } | Fail {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can change Gaya's model.");
  if (!(input.provider in PROVIDERS)) return fail("Choose a provider from the list.");
  const p = input.provider as Provider;
  const base = checkApiUrl(input.base_url?.trim() || PROVIDERS[p].base);
  if (!base) return fail("The API address must start with https:// (http:// only for this computer), with no login or query.");
  const model = input.model.trim();
  if (!/^[\w.:/@-]{2,100}$/.test(model)) return fail("Enter the model name exactly as the provider writes it, e.g. gpt-4.1-mini.");
  const keyName = input.key_name.trim();
  if (!/^[A-Za-z][\w-]{1,60}$/.test(keyName)) return fail("The key name is a label like OPENAI_API_KEY: letters, digits, _ or -.");
  const value = (input.key_value ?? "").trim();
  if (value && (value.length < 8 || value.length > 400 || /\s/.test(value))) return fail("That doesn't look like an API key: paste it without spaces.");
  const old = db().prepare("SELECT key_enc, key_hint FROM model_api WHERE id = 1").get() as { key_enc: string | null; key_hint: string | null } | undefined;
  if (value && !canStoreSecrets()) return fail(NO_SECRET_KEY);
  if (!value && !old?.key_enc) return fail("Paste the API key value. It's stored encrypted and never shown again.");
  const enc = value ? seal(value) : old!.key_enc, h = value ? hint(value) : old!.key_hint;
  db().prepare(`INSERT INTO model_api (id, provider, base_url, model, key_name, key_enc, key_hint, updated_by, updated_at, last_test_at, last_test_ok)
    VALUES (1,?,?,?,?,?,?,?,?,NULL,NULL)
    ON CONFLICT(id) DO UPDATE SET provider=excluded.provider, base_url=excluded.base_url, model=excluded.model, key_name=excluded.key_name,
      key_enc=excluded.key_enc, key_hint=excluded.key_hint, updated_by=excluded.updated_by, updated_at=excluded.updated_at, last_test_at=NULL, last_test_ok=NULL`)
    .run(p, base, model, keyName, enc, h, by.id, nowIso());
  audit({ type: "human", id: by.id }, "settings.model_api", `Model API set: ${PROVIDERS[p].label}, ${model} at ${new URL(base).host}; key ${keyName} ${value ? `replaced (${h})` : "unchanged"}`);
  return { ok: true };
}

export function removeApiKey(by: By): { ok: true } | Fail {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can change Gaya's model.");
  db().prepare("UPDATE model_api SET key_enc = NULL, key_hint = NULL, last_test_at = NULL, last_test_ok = NULL WHERE id = 1").run();
  audit({ type: "human", id: by.id }, "settings.model_api", "Model API key removed");
  return { ok: true };
}

/** One short completion from the configured API. The key goes only to the configured provider address. */
export async function apiDraft(prompt: string, fetcher: Fetcher = fetch): Promise<{ ok: true; text: string; ms: number; model: string } | Fail> {
  const r = db().prepare("SELECT * FROM model_api WHERE id = 1").get() as Row | undefined;
  if (!r) return fail("No model API is set up.");
  const key = unseal(r.key_enc);
  if (!key) return fail(r.key_enc ? "The saved API key can't be read: MCL_SECRET_KEY on the server has changed. Paste the key again." : "No API key is saved.");
  const t0 = Date.now(), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 60_000);
  try {
    let text = "";
    if (r.provider === "anthropic") {
      const res = await fetcher(`${r.base_url}/messages`, {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: r.model, max_tokens: 300, messages: [{ role: "user", content: prompt }] }),
      });
      const j = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string } };
      if (!res.ok) return fail(`The provider answered ${res.status}: ${(j.error?.message ?? "").slice(0, 160)}`);
      text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    } else {
      const res = await fetcher(`${r.base_url}/chat/completions`, {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: r.model, max_tokens: 300, temperature: 0.3, messages: [{ role: "user", content: prompt }] }),
      });
      const j = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
      if (!res.ok) return fail(`The provider answered ${res.status}: ${(j.error?.message ?? "").slice(0, 160)}`);
      text = (j.choices?.[0]?.message?.content ?? "").trim();
    }
    return text ? { ok: true, text, ms: Date.now() - t0, model: r.model } : fail("The provider sent an empty answer.");
  } catch (e) {
    return fail(ctl.signal.aborted ? "The provider took more than 60 seconds." : `Couldn't reach the provider (${e instanceof Error ? e.message : "network error"}).`);
  } finally {
    clearTimeout(timer);
  }
}

export async function testApi(by: By, fetcher: Fetcher = fetch): Promise<{ ok: true; text: string; ms: number } | Fail> {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can test Gaya's model.");
  const r = await apiDraft("Reply with exactly: Gaya can reach this model.", fetcher);
  db().prepare("UPDATE model_api SET last_test_at = ?, last_test_ok = ? WHERE id = 1").run(nowIso(), r.ok ? 1 : 0);
  audit({ type: "human", id: by.id }, "settings.model_api_test", r.ok ? `Model API test passed in ${r.ms} ms` : `Model API test failed: ${r.reason}`);
  return r;
}

/** The model behind Gaya's general answers right now, or null. Never in the public demo. */
export async function brainDraft(prompt: string, fetcher: Fetcher = fetch): Promise<{ ok: true; text: string; model: string } | Fail> {
  if (isDemo()) return fail(DEMO_DISABLED);
  const L = lab();
  if (L.model_source === "byo") return apiDraft(prompt, fetcher);
  if (L.model_source === "local" && L.local_model) {
    const st = await ollamaStatus();
    if (!st.running || !isInstalled(st.installed, L.local_model)) return fail("The local model isn't running.");
    const d = await ollamaDraft(L.local_model, prompt);
    return d.ok ? { ok: true, text: d.text, model: L.local_model } : d;
  }
  return fail("No model is set up.");
}
