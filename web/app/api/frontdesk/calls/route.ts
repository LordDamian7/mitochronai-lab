import { importCall, validCallSignature, type CallPayload } from "@/lib/frontdesk";

export const dynamic = "force-dynamic";

/**
 * Gaya Voice sends each finished call here. The body must be signed: header X-Gaya-Signature = "sha256=" + HMAC-SHA256
 * of the raw body with MCL_VOICE_SECRET (at least 32 characters). Without a secret on the server, imports are off.
 */
export async function POST(req: Request) {
  if ((process.env.MCL_VOICE_SECRET ?? "").length < 32) return Response.json({ ok: false, reason: "Call import is switched off on this server." }, { status: 503 });
  const raw = await req.text();
  if (raw.length > 512_000) return Response.json({ ok: false, reason: "That call is too large." }, { status: 413 });
  if (!validCallSignature(raw, req.headers.get("x-gaya-signature"))) return Response.json({ ok: false, reason: "Bad or missing signature." }, { status: 401 });
  let payload: CallPayload;
  try { payload = JSON.parse(raw) as CallPayload; } catch { return Response.json({ ok: false, reason: "The body isn't valid JSON." }, { status: 400 }); }
  const r = importCall(payload);
  return Response.json(r, { status: r.ok ? (r.duplicate ? 200 : 201) : 400 });
}
