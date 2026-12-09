import Link from "next/link";
import { demoInfo, isDemo } from "@/lib/demo";

/** Shown on every page of the public demo only. */
export default function DemoBanner() {
  if (!isDemo()) return null;
  return (
    <div className="demo-banner" role="note">
      <b>Demo with fictional data.</b> Not a real laboratory. Don&apos;t enter real people&apos;s details. Everything here is wiped every {demoInfo().resetHours} hours.{" "}
      <Link href="/demo-notice">About this demo</Link> · <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
    </div>
  );
}
