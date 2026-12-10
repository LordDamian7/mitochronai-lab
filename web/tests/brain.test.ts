// Model API key settings.
import "./helpers.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.MCL_SECRET_KEY = "test-secret-key-for-this-file-only-0123456789";
delete process.env.MCL_DEMO;
const { db } = await import("@/lib/db");
const secrets = await import("@/lib/secrets");
const brain = await import("@/lib/brain");
const { answer } = await import("@/lib/assistant");

const ADMIN = { id: "STF-900", role: "admin" };
const SCI = { id: "STF-900", role: "scientist" };
const KEY = "fake-test-key-ABCDEFGH1234"; // not a real key; avoids the sk- secret pattern
type Call = { url: string; init: RequestInit };
const fakeFetch = (reply: (c: Call) => { status: number; json: unknown }) => {
  const calls: Call[] = [];
  const f = async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); const r = reply(c); return new Response(JSON.stringify(r.json), { status: r.status, headers: { "content-type": "application/json" } }); };
  return Object.assign(f, { calls });
};
const hdr = (c: Call, name: string) => new Headers(c.init.headers).get(name);
const auditText = () => (db().prepare("SELECT group_concat(detail, ' | ') t FROM audit_log").get() as { t: string }).t;

// ── secrets ──────────────────────────────────────────────────────────────────
test("secrets are sealed and only open with the same server key", () => {
  const s = secrets.seal(KEY);
  assert.ok(!s.includes(KEY));
  assert.equal(secrets.unseal(s), KEY);
  const old = process.env.MCL_SECRET_KEY;
  process.env.MCL_SECRET_KEY = "a-different-key-0123456789-0123456789";
  assert.equal(secrets.unseal(s), null);
  process.env.MCL_SECRET_KEY = "short";
  assert.equal(secrets.canStoreSecrets(), false);
  assert.throws(() => secrets.seal("x"));
  process.env.MCL_SECRET_KEY = old;
  assert.equal(secrets.unseal(s + "x"), null);
});

// ── model API key ───────────────────────────────────────────────────────────
test("only managers save a model API; bad addresses refused; the key is stored encrypted and never logged", () => {
  assert.match((brain.saveApiConfig({ provider: "openai", model: "gpt-4.1-mini", key_name: "OPENAI_API_KEY", key_value: KEY }, SCI) as { reason: string }).reason, /chief scientist or administrator/);
  assert.match((brain.saveApiConfig({ provider: "openai_compatible", base_url: "http://api.example.org/v1", model: "m1", key_name: "K", key_value: KEY }, ADMIN) as { reason: string }).reason, /https/);
  assert.match((brain.saveApiConfig({ provider: "openai", model: "gpt", key_name: "OPENAI_API_KEY" }, ADMIN) as { reason: string }).reason, /Paste the API key/);
  assert.match((brain.saveApiConfig({ provider: "nope", model: "gpt", key_name: "K", key_value: KEY }, ADMIN) as { reason: string }).reason, /provider/);
  assert.ok(brain.saveApiConfig({ provider: "openai", model: "gpt-4.1-mini", key_name: "OPENAI_API_KEY", key_value: KEY }, ADMIN).ok);
  const c = brain.apiConfig()!;
  assert.equal(c.base_url, "https://api.openai.com/v1");
  assert.equal(c.key_hint, "…1234");
  assert.ok(c.has_key && !("key_enc" in c));
  const row = db().prepare("SELECT key_enc FROM model_api").get() as { key_enc: string };
  assert.ok(!row.key_enc.includes(KEY));
  assert.ok(!auditText().includes(KEY));
  // A blank key keeps the saved one.
  assert.ok(brain.saveApiConfig({ provider: "openai", model: "gpt-4.1", key_name: "OPENAI_API_KEY", key_value: "" }, ADMIN).ok);
  assert.equal(brain.apiConfig()!.key_hint, "…1234");
});

test("OpenAI-style call: key goes only to the configured address, as a bearer token", async () => {
  const f = fakeFetch(() => ({ status: 200, json: { choices: [{ message: { content: "Gaya can reach this model." } }] } }));
  const r = await brain.testApi(ADMIN, f);
  assert.ok(r.ok);
  assert.equal(f.calls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(hdr(f.calls[0], "authorization"), `Bearer ${KEY}`);
  assert.equal(brain.apiConfig()!.last_test_ok, 1);
});

test("Anthropic call uses x-api-key and the messages endpoint; provider errors are reported", async () => {
  assert.ok(brain.saveApiConfig({ provider: "anthropic", model: "claude-haiku-5-5", key_name: "ANTHROPIC_API_KEY", key_value: KEY }, ADMIN).ok);
  const ok = fakeFetch(() => ({ status: 200, json: { content: [{ type: "text", text: "Hello." }] } }));
  const r = await brain.apiDraft("hi", ok);
  assert.ok(r.ok && r.text === "Hello.");
  assert.equal(ok.calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(hdr(ok.calls[0], "x-api-key"), KEY);
  assert.equal(hdr(ok.calls[0], "authorization"), null);
  const bad = fakeFetch(() => ({ status: 401, json: { error: { message: "invalid x-api-key" } } }));
  const e = await brain.apiDraft("hi", bad);
  assert.ok(!e.ok && /401.*invalid/.test(e.reason));
});

test("with the API chosen, staff general questions use it and are labelled; customers never get a model answer", async () => {
  db().prepare("UPDATE labs SET model_source = 'byo'").run();
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ content: [{ type: "text", text: "EDTA prevents clotting by binding calcium." }] }), { status: 200 })) as typeof fetch;
  try {
    const s = await answer("What does EDTA do in a purple top tube?", "staff");
    assert.equal(s.kind, "model");
    assert.match(s.sources.join(), /claude-haiku-5-5; not checked against this lab's SOPs/);
    const c = await answer("What does EDTA do in a purple top tube?", "customer");
    assert.notEqual(c.kind, "model");
  } finally { globalThis.fetch = real; }
});

test("removing the key stops the API", async () => {
  assert.ok(brain.removeApiKey(ADMIN).ok);
  const r = await brain.apiDraft("hi", fakeFetch(() => ({ status: 200, json: {} })));
  assert.ok(!r.ok && /No API key/.test(r.reason));
});

test("in the public demo everything here is switched off", async () => {
  process.env.MCL_DEMO = "1";
  try {
    assert.ok(!brain.saveApiConfig({ provider: "openai", model: "gpt", key_name: "K", key_value: KEY }, ADMIN).ok);
  } finally { delete process.env.MCL_DEMO; }
});

test("the removed A2A channel leaves no tables or routes behind", async () => {
  const t = db().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'a2a%'").all();
  assert.equal(t.length, 0);
  const { existsSync } = await import("node:fs");
  assert.ok(!existsSync("app/api/a2a") && !existsSync("app/.well-known"));
});
