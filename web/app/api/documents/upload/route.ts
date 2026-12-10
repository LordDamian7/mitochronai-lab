import { currentUser } from "@/lib/auth";
import { DEMO_DISABLED, isDemo } from "@/lib/demo";
import { LIMITS, saveDocument, textFromFile } from "@/lib/knowledge";
import { isManager } from "@/lib/staff";

export const dynamic = "force-dynamic";

/**
 * Upload of a document for Gaya. A dedicated endpoint (like the update upload) so that who is calling is checked before a
 * byte is read, the request must come from this site, and reading stops at 3 MB. The file is the raw body; title, kind,
 * audience and the document being replaced come in headers (URI-encoded).
 */
export async function POST(req: Request) {
  if (isDemo()) return Response.json({ ok: false, reason: DEMO_DISABLED }, { status: 403 });
  const me = await currentUser();
  if (!me || me.must_change_password) return Response.json({ ok: false, reason: "Sign in first." }, { status: 401 });
  if (!isManager(me)) return Response.json({ ok: false, reason: "Only a chief scientist or administrator can add documents for Gaya." }, { status: 403 });
  const origin = req.headers.get("origin"), host = req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return Response.json({ ok: false, reason: "Refused: the request didn't come from this app." }, { status: 403 });
  if (Number(req.headers.get("content-length") ?? "0") > LIMITS.fileBytes || !req.body) {
    return Response.json({ ok: false, reason: req.body ? "That file is larger than 3 MB." : "No file received." }, { status: req.body ? 413 : 400 });
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > LIMITS.fileBytes) { await reader.cancel(); return Response.json({ ok: false, reason: "That file is larger than 3 MB." }, { status: 413 }); }
    chunks.push(value);
  }
  const h = (k: string) => { try { return decodeURIComponent(req.headers.get(k) ?? ""); } catch { return ""; } };
  const filename = h("x-doc-filename").slice(0, 160);
  const t = textFromFile(filename, Buffer.concat(chunks));
  if (!t.ok) return Response.json(t, { status: 422 });
  const r = saveDocument({ title: h("x-doc-title"), kind: h("x-doc-kind"), audience: h("x-doc-audience"), filename, text: t.text, replaces: h("x-doc-replaces") || undefined }, me);
  return Response.json(r, { status: r.ok ? 200 : 422 });
}
