import { currentUser } from "@/lib/auth";
import { staffAsk } from "@/lib/frontdesk";
import { allow } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

/** Staff ask Gaya. { convId?, text } → { convId, reply }. Signed-in staff only; same-site requests only. */
export async function POST(req: Request) {
  const me = await currentUser();
  if (!me || me.must_change_password) return Response.json({ ok: false, reason: "Sign in first." }, { status: 401 });
  const origin = req.headers.get("origin"), host = req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return Response.json({ ok: false, reason: "Refused: the request didn't come from this app." }, { status: 403 });
  if (!allow("staff-chat", me.id, 30, 60_000)) return Response.json({ ok: false, reason: "That's a lot of questions in a minute. Wait a moment, then ask again." }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { convId?: unknown; text?: unknown };
  const r = await staffAsk(me.id, typeof body.convId === "string" ? body.convId : null, typeof body.text === "string" ? body.text : "");
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}
