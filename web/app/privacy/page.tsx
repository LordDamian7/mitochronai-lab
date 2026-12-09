import PublicPage, { Contact } from "@/components/PublicPage";
import { demoInfo } from "@/lib/demo";

export const metadata = { title: "Privacy" };
export const dynamic = "force-dynamic";

export default function Privacy() {
  const i = demoInfo();
  return (
    <PublicPage title="Privacy notice">
      <p>This notice covers the public demo of MitochronAi Lab. The demo is run by {i.owner}, Lagos, Nigeria (&ldquo;I&rdquo;, &ldquo;me&rdquo;). Contact: <Contact />. I&apos;m the data controller for the little personal data described here.</p>
      <h2>What the demo is</h2>
      <p>A demonstration of laboratory software with invented data. It is not a laboratory and it doesn&apos;t hold anyone&apos;s real medical information. Please don&apos;t type in real people&apos;s names, contact details or results.</p>
      <h2>What personal data is collected, and why</h2>
      <ul>
        <li><b>Server logs.</b> The web server records each request: IP address, date and time, browser type and the page requested. This keeps the demo running and protects it from abuse. Legal basis: legitimate interest in running a secure service (Nigeria Data Protection Act 2023, section 25(1)(b)(v)).</li>
        <li><b>What you type.</b> Anything you enter (for example a made-up patient name) is stored in the demo database and <b>can be seen by other visitors</b> until the next reset. If you enter real personal data despite the warning, it is deleted at the next reset. Contact me and I&apos;ll delete it sooner.</li>
        <li><b>Sign-in cookie.</b> One cookie keeps you signed in. It holds a random token, and it ends when you sign out, after 30 minutes without activity, or after 12 hours. No analytics, advertising or tracking.</li>
      </ul>
      <p>I don&apos;t sell data, build profiles, or make automated decisions about you.</p>
      <h2>How long it&apos;s kept</h2>
      <ul>
        <li>Demo database, including its activity log: wiped and rebuilt from fictional data every {i.resetHours} hours.</li>
        <li>Server logs: 7 days.</li>
      </ul>
      <h2>Where it&apos;s stored</h2>
      {i.host
        ? <p>The demo runs on {i.host}. That is a transfer outside Nigeria. I rely on the provider&apos;s data processing terms (section 41(1)(a)) and keep a record of this basis.</p>
        : <p><b>Not configured:</b> the server&apos;s provider and country must be filled in before this demo goes public.</p>}
      <h2>Your rights</h2>
      <p>You can ask for a copy of your data, or ask me to correct or delete it, restrict or object to its use, or send it to you in a common format. Contact me through <Contact />. I&apos;ll reply within 30 days. You can complain to the Nigeria Data Protection Commission (<a href="https://ndpc.gov.ng">ndpc.gov.ng</a>).</p>
    </PublicPage>
  );
}
