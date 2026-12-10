"use client";
import { useEffect, useRef, useState } from "react";

type Msg = { speaker: "customer" | "gaya" | "staff"; text: string; sources?: string[] };

/**
 * Chat with Gaya. mode "staff": signed-in staff, answers may use the lab's local model. mode "customer": the public
 * chat; Gaya answers from the lab's records and can take a test booking. Nothing is saved until the first message, and
 * a reload starts a new chat (the chat key lives only in this page).
 */
export default function GayaChat({ mode, greeting, initial = [], convId: startConv = null, suggestions = [] }:
  { mode: "staff" | "customer"; greeting: string; initial?: Msg[]; convId?: string | null; suggestions?: string[] }) {
  const [msgs, setMsgs] = useState<Msg[]>(initial.length ? initial : [{ speaker: "gaya", text: greeting }]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<string[]>(mode === "customer" ? ["Book a test", ...suggestions] : suggestions);
  const [step, setStep] = useState<string | null>(null);
  const conv = useRef<string | null>(startConv);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);

  async function send(action: "message" | "book", value = "") {
    const t = value.trim();
    if (busy || (action === "message" && !t)) return;
    setBusy(true); setError(null);
    const me: Msg["speaker"] = mode === "staff" ? "staff" : "customer";
    if (action === "message") setMsgs((m) => [...m, { speaker: me, text: t }]);
    setText("");
    try {
      if (mode === "staff") {
        const res = await fetch("/api/gaya/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ convId: conv.current, text: t }) });
        const j = await res.json();
        if (!j.ok) throw new Error(j.reason ?? "Gaya couldn't answer.");
        conv.current = j.convId;
        setMsgs((m) => [...m, { speaker: "gaya", text: j.reply.text, sources: j.reply.sources }]);
      } else {
        const key = conv.current;
        const res = await fetch("/api/public-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, action, text: t }) });
        const j = await res.json();
        if (!j.ok) {
          if (res.status === 400 && key && /ended|too long/.test(j.reason ?? "")) conv.current = null;
          throw new Error(j.reason ?? "Gaya couldn't answer.");
        }
        conv.current = j.key;
        const fresh = (j.turns as Msg[]);
        // A new chat comes back with Gaya's greeting and the visitor's message, so it replaces the local copy.
        setMsgs((m) => (key ? [...m, ...fresh.filter((x) => x.speaker === "gaya")] : fresh));
        setChoices(j.choices ?? []); setStep(j.step ?? null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  const who = (s: Msg["speaker"]) => (s === "gaya" ? "Gaya" : "You");
  return (
    <div className="chat">
      <div className="chat-log" ref={log} role="log" aria-live="polite" aria-label="Conversation with Gaya">
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.speaker === "gaya" ? "gaya" : "me"}`}>
            <span className="who">{who(m.speaker)}</span>
            <p>{m.text}</p>
            {m.sources?.length ? <small className="src">Source: {m.sources.join(" · ")}</small> : null}
          </div>
        ))}
        {busy && <div className="bubble gaya typing" aria-label="Gaya is typing"><span className="who">Gaya</span><p>…</p></div>}
      </div>
      {error && <div className="notice err" role="alert">{error}</div>}
      {choices.length > 0 && (
        <div className="chips" aria-label="Quick replies">
          {choices.map((c) => (
            <button key={c} type="button" className="btn btn-sm" disabled={busy}
              onClick={() => (c === "Book a test" && !step ? send("book") : send("message", c))}>{c}</button>
          ))}
        </div>
      )}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send("message", text); }}>
        <label className="sr-only" htmlFor="chat-text">{step ? "Your answer" : "Your message"}</label>
        <textarea id="chat-text" ref={input} value={text} rows={2} maxLength={500} placeholder={step ? "Type your answer…" : mode === "staff" ? "Ask Gaya how to do something, or about tests…" : "Ask about hours, prices, preparation…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send("message", text); } }} />
        <button className="btn btn-primary" type="submit" disabled={busy || !text.trim()}>Send</button>
      </form>
    </div>
  );
}
