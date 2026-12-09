import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel, type LocalModel } from "./models";

/**
 * Talks to Ollama on this computer: what's installed, downloading a model with progress, and one-off drafts.
 * Only Ollama's local address is used; the model itself is fetched by Ollama from its publisher's registry.
 */
export const OLLAMA_URL = (process.env.MCL_OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
const GB = 1e9;

export type Pull = { tag: string; status: string; completed: number; total: number; done: boolean; error: string | null; startedAt: string };

declare global {
  // eslint-disable-next-line no-var
  var __mclPulls: Map<string, Pull> | undefined;
}
const pulls = () => (globalThis.__mclPulls ??= new Map());
export const pullState = (tag: string) => pulls().get(tag) ?? null;
export const activePulls = () => [...pulls().values()];

async function call(p: string, init?: RequestInit & { timeoutMs?: number }) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), init?.timeoutMs ?? 3000);
  try { return await fetch(`${OLLAMA_URL}${p}`, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

/** Is Ollama running, and which models does it already have? */
export async function ollamaStatus(): Promise<{ running: boolean; version: string | null; installed: string[] }> {
  try {
    const v = await call("/api/version");
    if (!v.ok) return { running: false, version: null, installed: [] };
    const { version } = (await v.json()) as { version?: string };
    const tags = (await (await call("/api/tags")).json()) as { models?: { name: string }[] };
    return { running: true, version: version ?? null, installed: (tags.models ?? []).map((m) => m.name) };
  } catch {
    return { running: false, version: null, installed: [] };
  }
}

/** Ollama names an untagged model "name:latest"; a catalogue tag counts as installed under either spelling. */
export const isInstalled = (installed: string[], tag: string) => installed.some((n) => n === tag || n === `${tag}:latest` || n.toLowerCase() === tag.toLowerCase());

/** Where Ollama keeps models, and how much room is left there. */
export function freeSpace(): { dir: string; freeGb: number } | null {
  let dir = process.env.OLLAMA_MODELS ?? path.join(os.homedir(), ".ollama", "models");
  while (!fs.existsSync(dir)) { const up = path.dirname(dir); if (up === dir) return null; dir = up; }
  try { const s = fs.statfsSync(dir); return { dir, freeGb: (s.bavail * s.bsize) / GB }; } catch { return null; }
}

/** Why this computer shouldn't download the model, or null if it can. Leaves 2 GB spare so the lab's database can grow. */
export function cannotDownload(m: LocalModel): string | null {
  const disk = freeSpace();
  if (disk && disk.freeGb < m.sizeGb + 2) return `Not enough disk space: ${m.name} needs ${m.sizeGb} GB plus 2 GB spare, and ${disk.freeGb.toFixed(1)} GB is free on the drive that holds the models.`;
  const ram = os.totalmem() / GB;
  if (ram < m.ramGb * 0.9) return `This computer has ${ram.toFixed(0)} GB of memory; ${m.name} needs about ${m.ramGb} GB. Choose a smaller model.`;
  return null;
}

/** Starts a download in the background. The page polls pullState() for progress. */
export function startPull(tag: string): { ok: true } | { ok: false; reason: string } {
  const m = findModel(tag);
  if (!m) return { ok: false, reason: "That model isn't on the list." };
  const cur = pulls().get(tag);
  if (cur && !cur.done) return { ok: false, reason: "That model is already downloading." };
  const why = cannotDownload(m);
  if (why) return { ok: false, reason: why };
  const st: Pull = { tag, status: "starting", completed: 0, total: 0, done: false, error: null, startedAt: new Date().toISOString() };
  pulls().set(tag, st);
  void (async () => {
    try {
      const res = await fetch(`${OLLAMA_URL}/api/pull`, { method: "POST", body: JSON.stringify({ model: tag, stream: true }) });
      if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}.`);
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line) as { status?: string; completed?: number; total?: number; error?: string };
          if (msg.error) throw new Error(msg.error);
          if (msg.status) st.status = msg.status;
          if (msg.total) { st.total = msg.total; st.completed = msg.completed ?? 0; }
        }
      }
      if (st.status !== "success") throw new Error(`The download stopped early (last step: ${st.status}). Try again; Ollama keeps the parts it already has.`);
    } catch (e) {
      st.error = e instanceof Error ? e.message : "The download failed.";
    } finally {
      st.done = true;
    }
  })();
  return { ok: true };
}

/** One draft from the chosen model. Callers must never put patient results, flags or diagnoses in the prompt. */
export async function draft(tag: string, prompt: string): Promise<{ ok: true; text: string; ms: number } | { ok: false; reason: string }> {
  const t0 = Date.now();
  try {
    const res = await call("/api/generate", {
      method: "POST", timeoutMs: 180_000,
      body: JSON.stringify({ model: tag, prompt, stream: false, think: false, options: { num_predict: 200, temperature: 0.3 } }),
    });
    const j = (await res.json()) as { response?: string; error?: string };
    if (!res.ok || j.error) return { ok: false, reason: j.error ?? `Ollama answered ${res.status}.` };
    // Some models (Qwen3) wrap their reasoning in <think> tags; only the answer is a draft.
    const text = (j.response ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return { ok: true, text, ms: Date.now() - t0 };
  } catch {
    return { ok: false, reason: "Ollama didn't answer. Check that it's running, then try again." };
  }
}
