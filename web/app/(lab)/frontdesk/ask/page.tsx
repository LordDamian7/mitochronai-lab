import Link from "next/link";
import GayaChat from "@/components/GayaChat";
import { requireUser } from "@/lib/auth";
import { shortDateTime } from "@/lib/format";
import { conversation, messagesOf, staffConversations } from "@/lib/frontdesk";
import { lab } from "@/lib/lab";

export const metadata = { title: "Ask Gaya" };

export default async function AskGayaPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const me = await requireUser();
  const { c } = await searchParams;
  const conv = c ? conversation(c) : undefined;
  const mine = conv && conv.channel === "staff_chat" && conv.staff_id === me.id ? conv : undefined;
  const past = staffConversations(me.id);
  const L = lab();
  const initial = mine ? messagesOf(mine.id).map((m) => ({ speaker: m.speaker, text: m.text, sources: m.sources ? m.sources.split(" · ") : undefined })) : [];
  return (
    <>
      <div className="pagehead"><div><div className="eyebrow">Front desk</div><h1>Ask Gaya</h1>
        <p className="sub">How to do something in the app, and the lab&apos;s own tests, prices and hours. Gaya quotes where each answer comes from and never interprets results.</p></div></div>
      <div className="chat-layout">
        <section className="panel" aria-labelledby="h-chat">
          <div className="panel-head"><div><h2 id="h-chat">{mine ? mine.topic ?? "Conversation" : "New conversation"}</h2>
            <p>{L.model_source === "local" && L.local_model ? `Lab answers from the lab's records; general questions from ${L.local_model}` : "Answers from the lab's records and the app guide"}</p></div>
            {mine && <Link className="btn btn-sm" href="/frontdesk/ask">New conversation</Link>}</div>
          <div className="panel-body">
            <GayaChat key={mine?.id ?? "new"} mode="staff" convId={mine?.id ?? null} initial={initial}
              greeting={`Hello ${me.display_name.split(" ")[0]}. Ask me how to do something in the app, or about the lab's tests.`}
              suggestions={mine ? [] : ["How do I approve a report?", "Why would Gaya hold a result?", "How much is a lipid profile?"]} />
          </div>
        </section>
        <aside className="panel" aria-labelledby="h-past">
          <div className="panel-head"><div><h2 id="h-past">Your recent conversations</h2><p>Only you and the lab&apos;s managers can see these</p></div></div>
          <div className="panel-body">
            {past.length ? <ul className="plain-list">{past.map((p) => (
              <li key={p.id}><Link href={`/frontdesk/ask?c=${p.id}`} aria-current={p.id === mine?.id ? "true" : undefined}>{p.topic ?? p.id}</Link><span className="sub"> · {shortDateTime(p.last_at)}</span></li>
            ))}</ul> : <p className="sub">None yet.</p>}
          </div>
        </aside>
      </div>
    </>
  );
}
