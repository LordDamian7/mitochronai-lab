import Link from "next/link";
import DemoBanner from "@/components/DemoBanner";
import GayaChat from "@/components/GayaChat";
import { isDemo } from "@/lib/demo";
import { lab } from "@/lib/lab";

export const metadata = { title: "Chat with Gaya" };
export const dynamic = "force-dynamic";

/** The lab's public chat: no sign-in. Gaya answers from the lab's records and can take a test booking for staff to confirm. */
export default function PublicChatPage() {
  const L = lab();
  return (
    <>
      <DemoBanner />
      <main className="public-chat">
        <header className="public-chat-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo.png" alt="" />
          <div><h1>Chat with Gaya</h1><p>{L.name} · open {L.working_days}, {L.opening_time}–{L.closing_time} · {L.phone}</p></div>
        </header>
        <section className="panel">
          <div className="panel-body">
            <GayaChat mode="customer"
              greeting={`Hello, I'm Gaya, the AI assistant at ${L.name}. Ask me about opening hours, prices and test preparation, or book a test. I can't give medical advice or read results.`}
              suggestions={["Are you open on Saturday?", "How much is a full blood count?"]} />
          </div>
        </section>
        <p className="sub fine">
          Gaya is an AI assistant, not a doctor. In an emergency go to the nearest hospital or call 112. This chat is saved so the lab&apos;s staff can read it and prepare your request.
          {isDemo() ? " This is a demo with a fictional laboratory: don't enter real details." : ""} <Link href="/privacy">Privacy</Link>
        </p>
      </main>
    </>
  );
}
