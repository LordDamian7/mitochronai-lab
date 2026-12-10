import PublicPage from "@/components/PublicPage";
import { demoInfo } from "@/lib/demo";

export const metadata = { title: "About this demo" };
export const dynamic = "force-dynamic";

export default function DemoNotice() {
  return (
    <PublicPage title="About this demo">
      <p>MitochronAi Lab is laboratory workflow software designed by a medical laboratory scientist. It is a working prototype, not yet used in a live laboratory.</p>
      <p><b>What Gaya does.</b> Gaya checks each saved result against the laboratory&apos;s own rules: the duty roster, reagent expiry, read windows, the cut-offs and formulas the lab has approved, and reference-range and critical flags. It holds anything that fails, with the reason, and drafts the report. Gaya adds no clinical interpretation of its own. A named chief scientist must preview and approve every report before release, and every action is logged.</p>
      <p><b>What it isn&apos;t.</b> It is not a diagnostic tool and not a source of medical advice. The reference ranges are examples drawn from published sources or marked as lab-validated. They are for demonstration only and are not clinical guidance.</p>
      <p><b>The data.</b> Everything is invented. Patient e-mail addresses use the reserved example.com domain. The demo resets every {demoInfo().resetHours} hours.</p>
    </PublicPage>
  );
}
