"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { removeApiKey, saveApiConfig, testApi } from "@/lib/brain";

export type ActionState = { ok?: boolean; message?: string } | null;
const done = (r: { ok: boolean; reason?: string }, msg: string): ActionState => {
  revalidatePath("/settings");
  return r.ok ? { ok: true, message: msg } : { ok: false, message: (r as { reason: string }).reason };
};

export async function saveApiAction(_: ActionState, f: FormData): Promise<ActionState> {
  const me = await requireUser();
  const r = saveApiConfig({ provider: String(f.get("provider") ?? ""), base_url: String(f.get("base_url") ?? ""), model: String(f.get("model") ?? ""),
    key_name: String(f.get("key_name") ?? ""), key_value: String(f.get("key_value") ?? "") }, me);
  return done(r, "Saved. The key is stored encrypted; press Test to check it works.");
}

export async function testApiAction(): Promise<ActionState> {
  const me = await requireUser();
  const r = await testApi(me);
  revalidatePath("/settings");
  return r.ok ? { ok: true, message: `It works: the model answered in ${(r.ms / 1000).toFixed(1)} s ("${r.text.slice(0, 80)}").` } : { ok: false, message: r.reason };
}

export async function removeKeyAction(): Promise<ActionState> {
  const me = await requireUser();
  return done(removeApiKey(me), "Key removed. Gaya can't use the API until a key is saved again.");
}
