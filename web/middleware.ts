import { NextResponse, type NextRequest } from "next/server";
import { ipFrom, isDemo } from "@/lib/demo";
import { allow } from "@/lib/ratelimit";

/**
 * Public demo only: per-visitor request limits, so one script can't take the demo down for everyone. A real lab
 * install (no MCL_DEMO) is untouched: there every request comes from the lab's own network.
 */
export function middleware(req: NextRequest) {
  if (!isDemo()) return NextResponse.next();
  const ip = ipFrom(req.headers);
  if (process.env.MCL_LOG_IP_HEADERS === "1") logIpHeaders(req.headers);
  const ok = allow("any", ip, 600, 60_000) && (req.method !== "POST" || allow("post", ip, 60, 60_000));
  if (ok) {
    // Keep the demo out of search results, and tell browsers to use HTTPS only (the host serves it over HTTPS).
    const res = NextResponse.next();
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    if (req.headers.get("x-forwarded-proto") === "https") res.headers.set("Strict-Transport-Security", "max-age=31536000");
    return res;
  }
  return new NextResponse("Too many requests from your address. Wait a minute, then try again.", { status: 429, headers: { "Retry-After": "60", "Content-Type": "text/plain; charset=utf-8" } });
}

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon|icon\.svg|brand/).*)"],
};

/**
 * Setup aid, off unless MCL_LOG_IP_HEADERS=1: logs which address headers the host sends, with each address masked to
 * its first half, so the right MCL_IP_HEADER can be chosen. Turn it off once that's done.
 */
function logIpHeaders(h: Headers) {
  const mask = (v: string) => v.split(",").map((a) => a.trim().replace(/^(\d+\.\d+)\.\d+\.\d+$/, "$1.x.x").replace(/^([0-9a-f]+:[0-9a-f]+):.*$/i, "$1:…")).join(", ");
  const seen: string[] = [];
  h.forEach((v, k) => { if (/forwarded|client-ip|real-ip|connecting-ip/i.test(k)) seen.push(`${k}=[${mask(v)}]`); });
  console.log(`ip-headers ${seen.join(" ") || "(none)"}`);
}
