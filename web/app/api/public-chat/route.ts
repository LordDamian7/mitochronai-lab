import { headers } from "next/headers";
import { ipFrom } from "@/lib/demo";
import { publicTurn } from "@/lib/frontdesk";
import { allow } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

/**
 * The public chat with Gaya. { key?, action: "start" | "message" | "book", text? }. No sign-in, so it is limited per
 * visitor: 20 messages a minute, 300 a day, 10 new chats an hour. Gaya answers only from the lab's records here.
 */
export async function POST(req: Request) {
  const origin = req.headers.get("origin"), host = req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return Response.json({ ok: false, reason: "Refused: the request didn't come from this site." }, { status: 403 });
  const ip = ipFrom(await headers());
  const body = (await req.json().catch(() => ({}))) as { key?: unknown; action?: unknown; text?: unknown };
  const key = typeof body.key === "string" && body.key ? body.key : null;
  const action = body.action === "book" || body.action === "message" || body.action === "start" ? body.action : null;
  if (!action) return Response.json({ ok: false, reason: "Unknown action." }, { status: 400 });
  const slow = { ok: false, reason: "Too many messages from your connection. Wait a few minutes, or call the lab." };
  if (!allow("chat-min", ip, 20, 60_000) || !allow("chat-day", ip, 300, 864e5)) return Response.json(slow, { status: 429 });
  if (!key && !allow("chat-new", ip, 10, 3600e3)) return Response.json(slow, { status: 429 });
  const r = publicTurn(key, action, typeof body.text === "string" ? body.text : "");
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}
