import Link from "next/link";
import PublicPage, { Contact } from "@/components/PublicPage";
import { demoInfo } from "@/lib/demo";

export const metadata = { title: "Demo terms" };
export const dynamic = "force-dynamic";

export default function Terms() {
  const i = demoInfo();
  return (
    <PublicPage title="Demo terms of use">
      <p>These terms apply to the public demo of MitochronAi Lab, a portfolio project by {i.owner} (&ldquo;I&rdquo;, &ldquo;me&rdquo;). By signing in you agree to them.</p>
      <ol>
        <li><b>It&apos;s a demo.</b> The laboratory, staff, patients, prices and results are fictional. Nothing here is a laboratory service, medical advice, or an offer to sell anything.</li>
        <li><b>No real data.</b> Don&apos;t enter real people&apos;s names, contact details, health information or results. Other visitors can see what you type.</li>
        <li><b>No real-world use of anything it produces.</b> Reports, invoices, receipts and letters made in the demo are specimens. Don&apos;t present them as genuine, alter them to remove the demo marks, or use them for any medical, legal, travel, employment or financial purpose. Doing so may be a crime.</li>
        <li><b>Fair use.</b> Don&apos;t try to break in, overload the service, lock other visitors out, or post offensive or unlawful content. I may reset the demo, remove content or block access at any time.</li>
        <li><b>Not clinical guidance.</b> Reference ranges, cut-offs and checks are examples for demonstration and are not clinical guidance.</li>
        <li><b>No promises.</b> The demo may change, be unavailable or lose data at any time. It&apos;s provided as it is, free of charge. Nothing in these terms limits a liability that the law doesn&apos;t allow to be limited.</li>
        <li><b>Ownership.</b> The software is © 2026 {i.owner}. All rights reserved. Third-party components keep their own licences (see <Link href="/notices">notices</Link>).</li>
        <li><b>Law.</b> These terms are governed by the laws of the Federal Republic of Nigeria.</li>
        <li><b>Contact and problems.</b> <Contact />.</li>
      </ol>
    </PublicPage>
  );
}
