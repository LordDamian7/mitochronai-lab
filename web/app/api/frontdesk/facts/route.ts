import { labFacts } from "@/lib/facts";

export const dynamic = "force-dynamic";

/** Public: hours, address, phone and the test price list. Nothing here is private; /chat already shows it. */
export async function GET() {
  return Response.json(labFacts(), { headers: { "Cache-Control": "public, max-age=300" } });
}
