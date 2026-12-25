import { emailReady, validWebhook } from "@/lib/email";
import { receiveEmail, type EmailEvent } from "@/lib/frontdesk";

export const dynamic = "force-dynamic";

const MAX_BODY = 1_000_000;

/**
 * Resend posts each received email here (event email.received). The Svix signature is checked on the raw body before
 * anything else; the email itself is then fetched from Resend with the lab's API key. Nothing is sent from this route.
 */
export async function POST(req: Request) {
  const ready = emailReady();
  if (!ready.ok) return Response.json({ ok: false, reason: ready.reason }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ ok: false, reason: "Too large." }, { status: 413 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return Response.json({ ok: false, reason: "Too large." }, { status: 413 });
  const sig = { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") };
  if (!validWebhook(raw, sig)) return Response.json({ ok: false, reason: "Bad or missing signature." }, { status: 401 });
  let ev: EmailEvent;
  try { ev = JSON.parse(raw) as EmailEvent; } catch { return Response.json({ ok: false, reason: "The body isn't valid JSON." }, { status: 400 }); }
  try {
    const r = await receiveEmail(ev);
    return Response.json(r, { status: r.ok ? 200 : 400 });
  } catch (err) {
    // The same email arriving twice at once: the second copy hits the unique id. Nothing to do.
    if (err instanceof Error && /UNIQUE constraint failed: email_messages\.provider_id/.test(err.message)) return Response.json({ ok: true, status: "duplicate" });
    // Fetching from Resend failed: answer 502 so Resend tries again later.
    console.error("Email webhook:", err instanceof Error ? err.message : err);
    return Response.json({ ok: false, reason: "Couldn't fetch the email; will be retried." }, { status: 502 });
  }
}
