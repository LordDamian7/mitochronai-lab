import Link from "next/link";
import { notFound } from "next/navigation";
import DemoBanner from "@/components/DemoBanner";
import { demoInfo, isDemo } from "@/lib/demo";

/** Frame for the public demo's notice pages. A real lab install doesn't serve them. */
export default function PublicPage({ title, children }: { title: string; children: React.ReactNode }) {
  if (!isDemo()) notFound();
  return (
    <>
      <DemoBanner />
      <main className="content" style={{ maxWidth: "75ch", margin: "0 auto", padding: "28px 20px 60px" }}>
        <p className="sub" style={{ margin: 0 }}><Link href="/login">MitochronAi Lab demo</Link> · last updated 2026-12-09</p>
        <h1>{title}</h1>
        {children}
      </main>
    </>
  );
}

/** How to reach the person who runs the demo. */
export function Contact() {
  const i = demoInfo();
  return i.contact ? <a href={`mailto:${i.contact}`}>{i.contact}</a> : <a href={i.contactFallback}>the project&apos;s issue page on GitHub</a>;
}
