import PublicPage from "@/components/PublicPage";
import { LOCAL_MODELS } from "@/lib/models";

export const metadata = { title: "Notices" };
export const dynamic = "force-dynamic";

export default function Notices() {
  return (
    <PublicPage title="Notices and licences">
      <p>The demo is built with Next.js and React (MIT licence) and IBM Plex fonts (SIL Open Font License 1.1).</p>
      <h2>Language models a lab can choose for drafting</h2>
      <p>The demo doesn&apos;t run or distribute any model. In a lab&apos;s own installation, the lab downloads the model it chooses from the publisher&apos;s registry and accepts the publisher&apos;s licence itself. Gaya uses the model for drafting administrative text only and never sends it patient results.</p>
      <ul>{LOCAL_MODELS.map((m) => <li key={m.tag}><b>{m.name}</b> ({m.publisher}): <a href={m.licenceUrl}>{m.licence}</a></li>)}</ul>
      <p>MedGemma is provided under and subject to the Health AI Developer Foundations Terms of Use.</p>
    </PublicPage>
  );
}
