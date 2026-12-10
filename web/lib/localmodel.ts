import { audit, db } from "./db";
import { DEMO_DISABLED, isDemo } from "./demo";
import { lab } from "./lab";
import { findModel, TEST_PROMPT } from "./models";
import { draft, isInstalled, ollamaStatus, startPull } from "./ollama";
import { isManager } from "./staff";

type Actor = { id: string; role: string };
type R<T = object> = ({ ok: true } & T) | { ok: false; reason: string };
const fail = (reason: string) => ({ ok: false as const, reason });

/** Chief scientist or administrator: download a model, after accepting its publisher's licence. Audited. */
export function requestDownload(tag: string, accepted: boolean, by: Actor): R {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can download models.");
  const m = findModel(tag);
  if (!m) return fail("That model isn't on the list.");
  if (!accepted) return fail(`Read and accept the ${m.licence} first.`);
  const r = startPull(tag);
  if (!r.ok) return r;
  audit({ type: "human", id: by.id }, "model.download", `Download of ${m.name} (${tag}, ${m.sizeGb} GB) started; ${m.licence} accepted for the lab`);
  return { ok: true };
}

/** Chief scientist or administrator: the model Gaya drafts with. It must already be on this computer. Audited. */
export async function chooseModel(tag: string, by: Actor): Promise<R> {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can choose Gaya's model.");
  const m = findModel(tag);
  if (!m) return fail("That model isn't on the list.");
  const st = await ollamaStatus();
  if (!st.running) return fail("Ollama isn't running on this computer, so the model can't be checked.");
  if (!isInstalled(st.installed, tag)) return fail(`${m.name} isn't downloaded yet. Download it first.`);
  const L = lab();
  db().prepare("UPDATE labs SET local_model = ? WHERE id = ?").run(tag, L.id);
  audit({ type: "human", id: by.id }, "settings.local_model", `Gaya's local model changed from ${L.local_model ?? "none"} to ${tag}`);
  return { ok: true };
}

/**
 * A test draft from the chosen model, using a fixed administrative prompt with no patient data. Every call is
 * audited with the model's name (guardrail M5), and the text comes back marked as an unapproved AI draft.
 */
export async function testDraft(by: Actor): Promise<R<{ text: string; ms: number; model: string }>> {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can test the model.");
  const tag = lab().local_model;
  if (!tag) return fail("Choose a model first.");
  const r = await draft(tag, TEST_PROMPT);
  audit({ type: "gaya", model: tag }, "model.test", r.ok ? `Test draft (staff reminder, no patient data) in ${(r.ms / 1000).toFixed(1)} s; not sent anywhere` : `Test draft failed: ${r.reason}`);
  return r.ok ? { ok: true, text: r.text, ms: r.ms, model: tag } : r;
}
