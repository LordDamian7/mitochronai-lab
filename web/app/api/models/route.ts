import { currentUser } from "@/lib/auth";
import { isDemo } from "@/lib/demo";
import { lab } from "@/lib/lab";
import { chooseModel, requestDownload, testDraft } from "@/lib/localmodel";
import { LOCAL_MODELS } from "@/lib/models";
import { activePulls, cannotDownload, freeSpace, isInstalled, ollamaStatus } from "@/lib/ollama";
import { isManager } from "@/lib/staff";

export const dynamic = "force-dynamic";

async function manager() {
  const me = await currentUser();
  if (!me || me.must_change_password) return { me: null, res: Response.json({ ok: false, reason: "Sign in first." }, { status: 401 }) };
  if (!isManager(me)) return { me: null, res: Response.json({ ok: false, reason: "Only a chief scientist or administrator can manage Gaya's model." }, { status: 403 }) };
  return { me, res: null };
}

/** The model list with what this computer can run, what's installed, and download progress. */
export async function GET() {
  const { me, res } = await manager();
  if (!me) return res;
  const st = isDemo() ? { running: false, version: null, installed: [] as string[] } : await ollamaStatus();
  const pulls = activePulls();
  return Response.json({
    demo: isDemo(), ollama: { running: st.running, version: st.version }, chosen: lab().local_model, disk: isDemo() ? null : freeSpace(),
    models: LOCAL_MODELS.map((m) => ({ ...m, installed: isInstalled(st.installed, m.tag), blocked: isDemo() ? null : cannotDownload(m), pull: pulls.find((p) => p.tag === m.tag) ?? null })),
  }, { headers: { "Cache-Control": "no-store" } });
}

/** { action: "download", tag, accepted } · { action: "choose", tag } · { action: "test" } */
export async function POST(req: Request) {
  const { me, res } = await manager();
  if (!me) return res;
  const origin = req.headers.get("origin"), host = req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return Response.json({ ok: false, reason: "Refused: the request didn't come from this app." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; tag?: string; accepted?: boolean };
  const tag = String(body.tag ?? "");
  const r = body.action === "download" ? requestDownload(tag, body.accepted === true, me)
    : body.action === "choose" ? await chooseModel(tag, me)
    : body.action === "test" ? await testDraft(me)
    : { ok: false as const, reason: "Unknown action." };
  return Response.json(r, { status: r.ok ? 200 : 400 });
}
