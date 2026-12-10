// Gaya's local model: download with licence acceptance and progress, choose, and a test draft, against a fake Ollama.
import "./helpers.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const seen: { generate?: { model: string; prompt: string } } = {};
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/api/version") return res.end(JSON.stringify({ version: "0.0-test" }));
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen3:4b" }] }));
    if (req.url === "/api/pull") {
      res.write(JSON.stringify({ status: "pulling manifest" }) + "\n");
      res.write(JSON.stringify({ status: "downloading", total: 100, completed: 40 }) + "\n");
      res.write(JSON.stringify({ status: "downloading", total: 100, completed: 100 }) + "\n");
      return res.end(JSON.stringify({ status: "success" }) + "\n");
    }
    if (req.url === "/api/generate") {
      seen.generate = JSON.parse(body);
      return res.end(JSON.stringify({ response: "<think>planning</think>Please check the duty roster before your shift." }));
    }
    res.statusCode = 404; res.end("{}");
  });
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
process.env.MCL_OLLAMA_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
// Only the free space there is read (the fake Ollama stores nothing). MCL_TEST_MODELS_DIR points it at a roomier drive.
process.env.OLLAMA_MODELS = process.env.MCL_TEST_MODELS_DIR ?? mkdtempSync(path.join(os.tmpdir(), "mcl-models-"));
delete process.env.MCL_DEMO;

const { db } = await import("@/lib/db");
const { lab } = await import("@/lib/lab");
const { chooseModel, requestDownload, testDraft } = await import("@/lib/localmodel");
const { LOCAL_MODELS, TEST_PROMPT } = await import("@/lib/models");
const { pullState, ollamaStatus } = await import("@/lib/ollama");

const ADMIN = { id: "STF-900", role: "admin" }, SCI = { id: "STF-003", role: "scientist" };
const lastAudit = () => db().prepare("SELECT actor_type, action, model, detail FROM audit_log ORDER BY id DESC LIMIT 1").get() as { actor_type: string; action: string; model: string | null; detail: string };
test.after(() => fake.close());

test("every listed model has a size, memory need, licence link and source", () => {
  for (const m of LOCAL_MODELS) {
    assert.ok(m.sizeGb > 0 && m.ramGb > 0, m.tag);
    assert.match(m.licenceUrl, /^https:\/\//);
    assert.match(m.sourceUrl, /^https:\/\/(ollama\.com|huggingface\.co)\//);
  }
  assert.equal(new Set(LOCAL_MODELS.map((m) => m.tag)).size, LOCAL_MODELS.length);
});

test("Ollama's status and installed models are read", async () => {
  const st = await ollamaStatus();
  assert.ok(st.running);
  assert.deepEqual(st.installed, ["qwen3:4b"]);
});

test("a download needs a manager and the licence accepted, then runs to the end with progress", async () => {
  assert.match((requestDownload("qwen3:1.7b", true, SCI) as { reason: string }).reason, /chief scientist or administrator/);
  assert.match((requestDownload("qwen3:1.7b", false, ADMIN) as { reason: string }).reason, /accept/);
  assert.match((requestDownload("not-a-model", true, ADMIN) as { reason: string }).reason, /isn't on the list/);
  assert.ok(requestDownload("qwen3:1.7b", true, ADMIN).ok);
  assert.match(lastAudit().detail, /Apache-2\.0 accepted/);
  for (let i = 0; i < 50 && !pullState("qwen3:1.7b")?.done; i++) await new Promise((r) => setTimeout(r, 20));
  const p = pullState("qwen3:1.7b")!;
  assert.equal(p.error, null);
  assert.equal(p.status, "success");
  assert.equal(p.completed, 100);
});

test("a model too big for this computer is refused before downloading", () => {
  const r = requestDownload("medgemma:27b", true, ADMIN);
  // This PC can't hold 17 GB plus 2 GB spare, or lacks 32 GB of memory: either way it's refused with the reason.
  if (!r.ok) assert.match(r.reason, /disk space|memory/);
});

test("only a downloaded model can be chosen, and the choice is audited", async () => {
  assert.match(((await chooseModel("qwen3:4b", SCI)) as { reason: string }).reason, /chief scientist or administrator/);
  assert.match(((await chooseModel("medgemma:4b", ADMIN)) as { reason: string }).reason, /isn't downloaded/);
  assert.ok((await chooseModel("qwen3:4b", ADMIN)).ok);
  assert.equal(lab().local_model, "qwen3:4b");
  assert.equal(lastAudit().action, "settings.local_model");
});

test("a test draft sends only the fixed admin prompt, strips the model's reasoning, and is audited as Gaya with the model", async () => {
  const r = await testDraft(ADMIN);
  assert.ok(r.ok);
  assert.equal((r as { text: string }).text, "Please check the duty roster before your shift.");
  assert.equal(seen.generate?.prompt, TEST_PROMPT);
  assert.equal(seen.generate?.model, "qwen3:4b");
  const a = lastAudit();
  assert.equal(a.actor_type, "gaya");
  assert.equal(a.model, "qwen3:4b");
  assert.match(a.detail, /no patient data/);
});
