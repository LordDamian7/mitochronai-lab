import { clientIp, currentUser } from "@/lib/auth";
import { isDemo } from "@/lib/demo";
import { bus, type LabEvent } from "@/lib/events";

export const dynamic = "force-dynamic";

// Public demo: at most a few open live feeds per visitor address, so one script can't hold thousands open.
const MAX_FEEDS_PER_VISITOR = 4;
declare global {
  // eslint-disable-next-line no-var
  var __mclFeeds: Map<string, number> | undefined;
}
const feeds = (globalThis.__mclFeeds ??= new Map<string, number>());

/** Server-sent events: each signed-in browser hears about changes made by anyone in the lab. */
export async function GET(req: Request) {
  const me = await currentUser();
  if (!me) return new Response("Sign in first", { status: 401 });
  if (me.must_change_password) return new Response("Choose your own password first", { status: 403 });
  const ip = isDemo() ? await clientIp() : "";
  if (ip && (feeds.get(ip) ?? 0) >= MAX_FEEDS_PER_VISITOR) return new Response("Too many open live feeds from your address", { status: 429 });
  if (ip) feeds.set(ip, (feeds.get(ip) ?? 0) + 1);
  let released = false;
  const release = () => { if (!ip || released) return; released = true; const n = (feeds.get(ip) ?? 1) - 1; if (n > 0) feeds.set(ip, n); else feeds.delete(ip); };
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: LabEvent) => controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => controller.enqueue(enc.encode(": ping\n\n")), 25000);
      bus.on("change", send);
      controller.enqueue(enc.encode("retry: 3000\n\n"));
      cleanup = () => { clearInterval(ping); bus.off("change", send); release(); };
      req.signal.addEventListener("abort", () => { cleanup(); try { controller.close(); } catch {} });
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
