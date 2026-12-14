import crypto from "node:crypto";
import { answer, customerAnswer, openOn, panelsIn, ruleAnswer, type Reply } from "./assistant";
import { audit, db, nowIso } from "./db";
import { demoContactProblem, isDemo } from "./demo";
import { createRequest, registerPatient } from "./entry";
import { lab } from "./lab";
import { PANELS } from "./catalogue";
import { automatedReason, emailReady, emailSettings, fetchReceived, reSubject, senderFailed, sendEmail, type Fetcher } from "./email";

/**
 * Gaya's front desk: staff chat, customer chat with test booking, phone calls imported from Gaya Voice, and the
 * requests Gaya drafts from them. Every conversation keeps a full transcript for staff. A drafted request is only a
 * draft: it reaches the worklist only when a member of staff accepts it.
 */
export type Channel = "staff_chat" | "web_chat" | "phone" | "email";
export type Outcome = "open" | "answered" | "handed_off" | "request_drafted" | "abandoned";
export type Conversation = {
  id: string; channel: Channel; public_key: string | null; staff_id: string | null; started_at: string; last_at: string; ended_at: string | null;
  duration_s: number | null; customer_name: string | null; customer_phone: string | null; customer_email: string | null; topic: string | null; outcome: Outcome; consent: number;
  source_ref: string | null; state: string | null;
};
export type Message = { id: number; conversation_id: string; at: string; speaker: "customer" | "gaya" | "staff"; text: string; sources: string | null };
export type Draft = {
  id: string; conversation_id: string | null; created_at: string; full_name: string; sex: string; date_of_birth: string; phone: string; email: string;
  panels: string; preferred_day: string | null; notes: string; status: "to_verify" | "accepted" | "rejected"; decided_by: string | null; decided_at: string | null;
  decision_note: string | null; order_id: string | null;
};

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });
const MAX_MESSAGES = 80;

/** Who may open the front desk: everyone except interns and undergraduates (it holds customers' contact details). */
export const canUseFrontDesk = (u: { role: string }) => !["intern", "undergraduate"].includes(u.role);
export const OUTCOME_LABEL: Record<Outcome, [string, string]> = {
  open: ["Open", "info"], answered: ["Answered", "ok"], handed_off: ["Needs staff", "warn"], request_drafted: ["Request drafted", "ok"], abandoned: ["Abandoned", "mute"],
};
export const CHANNEL_LABEL: Record<Channel, string> = { staff_chat: "Staff chat", web_chat: "Web chat", phone: "Phone call", email: "Email" };

function nextId(table: string, prefix: string, width = 4) {
  const row = db().prepare(`SELECT id FROM ${table} WHERE id LIKE ? ORDER BY id DESC LIMIT 1`).get(`${prefix}%`) as { id: string } | undefined;
  return `${prefix}${String((row ? Number(row.id.slice(prefix.length)) : 0) + 1).padStart(width, "0")}`;
}

export const conversation = (id: string) => db().prepare("SELECT * FROM conversations WHERE id = ?").get(id) as Conversation | undefined;
export const messagesOf = (id: string) => db().prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id").all(id) as Message[];
const messageCount = (id: string) => (db().prepare("SELECT COUNT(*) n FROM messages WHERE conversation_id = ?").get(id) as { n: number }).n;

function open(channel: Channel, extra: Partial<Conversation> = {}): Conversation {
  const id = nextId("conversations", "CNV-"), at = extra.started_at ?? nowIso();
  db().prepare("INSERT INTO conversations (id,channel,public_key,staff_id,started_at,last_at,ended_at,duration_s,customer_name,customer_phone,customer_email,topic,outcome,consent,source_ref,state) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, channel, extra.public_key ?? null, extra.staff_id ?? null, at, extra.last_at ?? at, extra.ended_at ?? null, extra.duration_s ?? null,
      extra.customer_name ?? null, extra.customer_phone ?? null, extra.customer_email ?? null, extra.topic ?? null, extra.outcome ?? "open", extra.consent ?? 0, extra.source_ref ?? null, extra.state ?? null);
  return conversation(id)!;
}

function say(convId: string, speaker: Message["speaker"], text: string, sources: string[] = [], at = nowIso()) {
  db().prepare("INSERT INTO messages (conversation_id,at,speaker,text,sources) VALUES (?,?,?,?,?)").run(convId, at, speaker, text, sources.length ? sources.join(" · ") : null);
  db().prepare("UPDATE conversations SET last_at = ? WHERE id = ?").run(at, convId);
}

const setOutcome = (id: string, o: Outcome) => db().prepare("UPDATE conversations SET outcome = ? WHERE id = ? AND outcome NOT IN ('request_drafted')").run(o, id);
const setTopic = (id: string, t: string) => db().prepare("UPDATE conversations SET topic = COALESCE(topic, ?) WHERE id = ?").run(t.slice(0, 80), id);
const outcomeOf = (r: Reply): Outcome => (r.handoff ? "handed_off" : "answered");

// ── Staff chat ────────────────────────────────────────────────────────────────────────────────────────────────────

/** One staff question to Gaya. A new conversation starts when convId is empty or isn't this person's. */
export async function staffAsk(staffId: string, convId: string | null, text: string): Promise<({ ok: true; convId: string; reply: Reply }) | Fail> {
  const q = text.trim();
  if (!q) return fail("Type a question first.");
  if (q.length > 500) return fail("Keep a question to 500 characters.");
  let c = convId ? conversation(convId) : undefined;
  if (!c || c.channel !== "staff_chat" || c.staff_id !== staffId) c = open("staff_chat", { staff_id: staffId, topic: q.slice(0, 80) });
  if (messageCount(c.id) >= MAX_MESSAGES) return fail("This conversation is long. Start a new one.");
  say(c.id, "staff", q);
  const r = await answer(q, "staff");
  say(c.id, "gaya", r.text, r.sources);
  setOutcome(c.id, outcomeOf(r));
  audit(r.model ? { type: "gaya", model: r.model } : { type: "gaya" }, "frontdesk.staff_chat", `Answered a staff question (${r.kind})`, "conversation", c.id);
  return { ok: true, convId: c.id, reply: r };
}

export const staffConversations = (staffId: string) =>
  db().prepare("SELECT * FROM conversations WHERE channel = 'staff_chat' AND staff_id = ? ORDER BY last_at DESC LIMIT 20").all(staffId) as Conversation[];

// ── Customer chat with booking ──────────────────────────────────────────────────────────────────────────────────────

export type BookingStep = "consent" | "name" | "sex" | "dob" | "phone" | "email" | "tests" | "day" | "notes" | "confirm";
type BookingData = { full_name?: string; sex?: string; date_of_birth?: string; phone?: string; email?: string; panels?: string[]; preferred_day?: string; notes?: string };
type State = { step: BookingStep | null; data: BookingData };
const stateOf = (c: Conversation): State => (c.state ? (JSON.parse(c.state) as State) : { step: null, data: {} });
const saveState = (id: string, s: State) => db().prepare("UPDATE conversations SET state = ? WHERE id = ?").run(JSON.stringify(s), id);

export type Turn = { speaker: "customer" | "gaya"; text: string; sources?: string[] };
export type PublicResult = { ok: true; key: string; turns: Turn[]; step: BookingStep | null; choices: string[]; done: boolean };

const PROMPT: Record<BookingStep, [string, string[]]> = {
  consent: ["Before we start: I'll save this conversation and your details so the lab's staff can prepare your request. They're used only for your test. Do you agree?", ["Yes, I agree", "No"]],
  name: ["What's your full name?", []],
  sex: ["Your sex, as it should appear on the request?", ["Female", "Male"]],
  dob: ["Your date of birth? For example 1990-04-23.", []],
  phone: ["A phone number the lab can reach you on?", []],
  email: ["An e-mail address for your report? Type \"skip\" if you'd rather not.", ["Skip"]],
  tests: ["Which test or tests would you like? For example \"full blood count and malaria\".", []],
  day: ["Which day would you like to come in? For example \"Monday\" or \"2026-12-14\".", []],
  notes: ["Anything the lab should know, such as a doctor's request form? Type \"none\" if not.", ["None"]],
  confirm: ["", ["Yes, send it", "Cancel"]],
};

function summary(d: BookingData) {
  const names = PANELS.filter((p) => d.panels?.includes(p.code)).map((p) => p.name).join(", ");
  return `Please check: ${d.full_name}, ${d.sex === "F" ? "female" : "male"}, born ${d.date_of_birth}. Phone ${d.phone}${d.email ? `, e-mail ${d.email}` : ""}. Tests: ${names}. Preferred day: ${d.preferred_day}.${d.notes ? ` Notes: ${d.notes}.` : ""} Shall I send this to the lab to confirm?`;
}

/** Checks one booking answer. Returns the stored value or a message asking again. */
function takeAnswer(step: BookingStep, raw: string, d: BookingData): { next: BookingStep | "done" | "cancel"; ask?: string } {
  const t = raw.trim(), low = t.toLowerCase();
  switch (step) {
    case "consent": return /^(yes|y|ok|okay|i agree|agree|sure)/.test(low) ? { next: "name" } : { next: "cancel" };
    case "name": {
      const n = t.replace(/\s+/g, " ");
      if (n.length < 3 || n.length > 80 || !/^[\p{L}][\p{L} .'-]+$/u.test(n)) return { next: "name", ask: "Please type your full name (letters only, up to 80 characters)." };
      d.full_name = n; return { next: "sex" };
    }
    case "sex":
      if (/^(f|female|woman)$/.test(low)) d.sex = "F"; else if (/^(m|male|man)$/.test(low)) d.sex = "M";
      else return { next: "sex", ask: "Please answer Female or Male." };
      return { next: "dob" };
    case "dob": {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
      const ms = m ? Date.parse(t) : NaN;
      if (!m || Number.isNaN(ms) || ms > Date.now() || Number(m[1]) < 1900) return { next: "dob", ask: "Please give your date of birth as year-month-day, for example 1990-04-23." };
      d.date_of_birth = t; return { next: "phone" };
    }
    case "phone": {
      const p = t.replace(/[^\d+ ]/g, "").replace(/\s+/g, " ").trim();
      if (p.replace(/\D/g, "").length < 7 || p.length > 20) return { next: "phone", ask: "That number doesn't look right. Please type it again, for example 0803 123 4567." };
      const demo = demoContactProblem("", p);
      if (demo) return { next: "phone", ask: `${demo} This is a demo, so please don't use a real number.` };
      d.phone = p; return { next: "email" };
    }
    case "email": {
      if (/^(skip|no|none|-)$/.test(low)) { d.email = ""; return { next: "tests" }; }
      if (t.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)) return { next: "email", ask: "That e-mail address doesn't look right. Type it again, or \"skip\"." };
      const demo = demoContactProblem(t, "");
      if (demo) return { next: "email", ask: `${demo} This is a demo, so please don't use a real address.` };
      d.email = t; return { next: "tests" };
    }
    case "tests": {
      const ps = panelsIn(t);
      if (!ps.length) return { next: "tests", ask: "I couldn't match that to a test on the lab's list. Try the test's name, for example \"fasting blood glucose\", \"lipid profile\" or \"malaria\"." };
      d.panels = ps.map((p) => p.code); return { next: "day" };
    }
    case "day": {
      if (t.length > 40) return { next: "day", ask: "Please keep it short, for example \"Monday\" or \"2026-12-14\"." };
      const wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].find((w) => low.includes(w));
      const date = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(`${t}T12:00:00+01:00`) : null;
      if (date && (Number.isNaN(date.getTime()) || date.getTime() < Date.now() - 864e5)) return { next: "day", ask: "Please choose today or a later day." };
      const day = wd ?? (date ? ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][date.getUTCDay()] : null);
      if (day && openOn(day) === false) return { next: "day", ask: `The lab is closed on ${day[0].toUpperCase()}${day.slice(1)}s (open ${lab().working_days}). Please choose another day.` };
      if (!t) return { next: "day", ask: PROMPT.day[0] };
      d.preferred_day = t; return { next: "notes" };
    }
    case "notes":
      d.notes = /^(none|no|nothing|-)$/.test(low) ? "" : t.slice(0, 300);
      return { next: "confirm" };
    case "confirm":
      return /^(yes|y|send|ok|okay|correct|confirm)/.test(low) ? { next: "done" } : { next: "cancel" };
  }
}

function newKey() { return crypto.randomBytes(18).toString("base64url"); }
export const publicConversation = (key: string) =>
  (/^[\w-]{20,40}$/.test(key) ? db().prepare("SELECT * FROM conversations WHERE public_key = ? AND channel = 'web_chat'").get(key) as Conversation | undefined : undefined);

/**
 * One customer turn. action "start" opens a conversation, "message" asks Gaya something (or answers the booking
 * question in progress), "book" starts the booking questions. Customers never get model answers.
 */
export function publicTurn(key: string | null, action: "start" | "message" | "book", text = ""): PublicResult | Fail {
  let c = key ? publicConversation(key) : undefined;
  if (key && !c) return fail("This chat has ended. Start a new one.");
  const turns: Turn[] = [];
  const gaya = (t: string, sources: string[] = []) => { say(c!.id, "gaya", t, sources); turns.push({ speaker: "gaya", text: t, ...(sources.length ? { sources } : {}) }); };
  if (!c) {
    c = open("web_chat", { public_key: newKey() });
    audit({ type: "system" }, "frontdesk.chat_started", "A customer started a web chat", "conversation", c.id);
    gaya(`Hello, I'm Gaya, the AI assistant at ${lab().name}. I can tell you about opening hours, prices and test preparation, or help you book a test. I can't give medical advice or read results. This chat is saved and read by the lab's staff.`);
  }
  if (c.ended_at) return fail("This chat has ended. Start a new one.");
  if (messageCount(c.id) >= MAX_MESSAGES) return fail("This chat is too long. Please call the lab or start a new chat.");
  const st = stateOf(c);
  const ask = (step: BookingStep) => { st.step = step; saveState(c!.id, st); gaya(step === "confirm" ? summary(st.data) : PROMPT[step][0]); };

  if (action === "book" && !st.step) {
    setTopic(c.id, "Test booking");
    ask("consent");
  } else if (action === "message") {
    const t = text.trim().slice(0, 500);
    if (!t) return fail("Type a message first.");
    say(c.id, "customer", t); turns.push({ speaker: "customer", text: t });
    if (st.step) {
      // An emergency always interrupts the booking.
      const urgent = ruleAnswer(t, "customer");
      if (urgent?.kind === "urgent") { gaya(urgent.text); setOutcome(c.id, "handed_off"); }
      else {
        const r = takeAnswer(st.step, t, st.data);
        if (r.next === "cancel") {
          st.step = null; st.data = {}; saveState(c.id, st);
          gaya("No problem, I haven't saved a request. Ask me anything else, or press \"Book a test\" to start again.");
        } else if (r.next === "done") {
          const id = saveDraft(c.id, st.data);
          st.step = null; saveState(c.id, st);
          db().prepare("UPDATE conversations SET outcome = 'request_drafted', consent = 1, customer_name = ?, customer_phone = ? WHERE id = ?").run(st.data.full_name!, st.data.phone!, c.id);
          gaya(`Thank you. I've sent your request (reference ${id}) to the lab. A member of staff will check it and confirm with you by phone before your visit. Nothing is booked until they confirm.`);
        } else if (r.ask) gaya(r.ask);
        else { if (st.step === "consent") db().prepare("UPDATE conversations SET consent = 1 WHERE id = ?").run(c.id); ask(r.next); }
      }
    } else {
      setTopic(c.id, t);
      const r = customerAnswer(t);
      gaya(r.text, r.sources);
      setOutcome(c.id, outcomeOf(r));
    }
  }
  const now = stateOf(conversation(c.id)!);
  return { ok: true, key: c.public_key!, turns, step: now.step, choices: now.step ? PROMPT[now.step][1] : ["Book a test"], done: false };
}

function saveDraft(convId: string, d: BookingData): string {
  const id = nextId("draft_requests", "DRQ-");
  db().prepare("INSERT INTO draft_requests (id,conversation_id,created_at,full_name,sex,date_of_birth,phone,email,panels,preferred_day,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, convId, nowIso(), d.full_name!, d.sex!, d.date_of_birth!, d.phone!, d.email ?? "", (d.panels ?? []).join(","), d.preferred_day ?? null, d.notes ?? "");
  audit({ type: "gaya" }, "frontdesk.request_drafted", `Drafted ${id} from a customer chat (${(d.panels ?? []).join(", ")}); waiting for staff to verify`, "draft_request", id);
  return id;
}

// ── Requests to verify ──────────────────────────────────────────────────────────────────────────────────────────

export const draft = (id: string) => db().prepare("SELECT * FROM draft_requests WHERE id = ?").get(id) as Draft | undefined;
export const draftsToVerify = () => db().prepare("SELECT * FROM draft_requests WHERE status = 'to_verify' ORDER BY created_at").all() as Draft[];
export const recentDecisions = () => db().prepare("SELECT * FROM draft_requests WHERE status != 'to_verify' ORDER BY decided_at DESC LIMIT 15").all() as Draft[];
export const toVerifyCount = () => (db().prepare("SELECT COUNT(*) n FROM draft_requests WHERE status = 'to_verify'").get() as { n: number }).n;

/** Staff accept a drafted request: the customer is matched or registered, and a normal request is created. */
export function acceptDraft(id: string, input: { collected_at: string; email?: string; phone?: string }, by: { id: string; role: string }): ({ ok: true; orderId: string }) | Fail {
  if (!canUseFrontDesk(by)) return fail("Interns and undergraduates can't accept drafted requests.");
  const r = draft(id);
  if (!r) return fail("That drafted request doesn't exist.");
  if (r.status !== "to_verify") return fail("This request was already dealt with.");
  const existing = db().prepare("SELECT id FROM patients WHERE lower(full_name) = lower(?) AND date_of_birth = ?").get(r.full_name, r.date_of_birth) as { id: string } | undefined;
  let patientId = existing?.id;
  if (!patientId) {
    const p = registerPatient({ full_name: r.full_name, sex: r.sex, date_of_birth: r.date_of_birth, phone: input.phone ?? r.phone, email: input.email ?? r.email, risk_factors: [] }, by.id);
    if (!p.ok) return p;
    patientId = p.id;
  }
  const o = createRequest({ patient_id: patientId, panels: r.panels.split(","), requested_by: "Self (booked with Gaya)", fasting_hours: null, collected_at: input.collected_at }, by.id);
  if (!o.ok) return o;
  db().prepare("UPDATE draft_requests SET status = 'accepted', decided_by = ?, decided_at = ?, order_id = ? WHERE id = ?").run(by.id, nowIso(), o.id, id);
  audit({ type: "human", id: by.id }, "frontdesk.draft_accepted", `${id} checked and accepted as ${o.id}`, "draft_request", id);
  return { ok: true, orderId: o.id };
}

export function rejectDraft(id: string, reason: string, by: { id: string; role: string }): { ok: true } | Fail {
  if (!canUseFrontDesk(by)) return fail("Interns and undergraduates can't reject drafted requests.");
  const r = draft(id);
  if (!r) return fail("That drafted request doesn't exist.");
  if (r.status !== "to_verify") return fail("This request was already dealt with.");
  const why = reason.trim();
  if (why.length < 3) return fail("Give a short reason, so the customer can be told why.");
  db().prepare("UPDATE draft_requests SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(by.id, nowIso(), why.slice(0, 300), id);
  audit({ type: "human", id: by.id }, "frontdesk.draft_rejected", `${id} rejected: ${why.slice(0, 300)}`, "draft_request", id);
  return { ok: true };
}

// ── Phone calls from Gaya Voice ─────────────────────────────────────────────────────────────────────────────────────

export type CallPayload = {
  ref: string; started_at: string; ended_at: string; caller_name?: string; caller_phone?: string; topic?: string; outcome?: Outcome;
  turns: { at?: string; speaker: "caller" | "gaya"; text: string }[];
};

/** Saves a finished call's transcript. Sending the same call twice changes nothing. */
export function importCall(p: CallPayload): ({ ok: true; id: string; duplicate: boolean }) | Fail {
  if (!p || typeof p.ref !== "string" || !/^[\w.:-]{3,80}$/.test(p.ref)) return fail("A call needs a reference of 3-80 letters, digits or - _ . :");
  const s = Date.parse(p.started_at), e = Date.parse(p.ended_at);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s || e - s > 4 * 3600e3) return fail("Start and end times must be valid, in order, and under 4 hours apart.");
  if (!Array.isArray(p.turns) || !p.turns.length || p.turns.length > 400) return fail("A call needs between 1 and 400 transcript turns.");
  for (const t of p.turns) if (!t || (t.speaker !== "caller" && t.speaker !== "gaya") || typeof t.text !== "string" || !t.text.trim() || t.text.length > 2000) return fail("Each turn needs a speaker (caller or gaya) and 1-2000 characters of text.");
  const outcome: Outcome = p.outcome && p.outcome in OUTCOME_LABEL ? p.outcome : "answered";
  const dup = db().prepare("SELECT id FROM conversations WHERE source_ref = ?").get(p.ref) as { id: string } | undefined;
  if (dup) return { ok: true, id: dup.id, duplicate: true };
  const d = db();
  d.exec("BEGIN");
  try {
    const c = open("phone", {
      started_at: new Date(s).toISOString(), last_at: new Date(e).toISOString(), ended_at: new Date(e).toISOString(), duration_s: Math.round((e - s) / 1000),
      customer_name: p.caller_name?.slice(0, 80) || null, customer_phone: p.caller_phone?.slice(0, 20) || null, topic: p.topic?.slice(0, 80) || null, outcome, source_ref: p.ref,
    });
    for (const t of p.turns) say(c.id, t.speaker === "caller" ? "customer" : "gaya", t.text.trim(), [], t.at && !Number.isNaN(Date.parse(t.at)) ? new Date(t.at).toISOString() : new Date(s).toISOString());
    d.prepare("UPDATE conversations SET last_at = ? WHERE id = ?").run(new Date(e).toISOString(), c.id);
    audit({ type: "system" }, "frontdesk.call_imported", `Phone call ${p.ref} saved (${p.turns.length} turns, ${Math.round((e - s) / 1000)} s)`, "conversation", c.id);
    d.exec("COMMIT");
    return { ok: true, id: c.id, duplicate: false };
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}

/** Checks the signature Gaya Voice puts on each call: HMAC-SHA256 of the raw body with MCL_VOICE_SECRET. */
export function validCallSignature(rawBody: string, signature: string | null, secret = process.env.MCL_VOICE_SECRET ?? ""): boolean {
  if (secret.length < 32 || !signature) return false;
  const want = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const got = signature.replace(/^sha256=/, "");
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// ── Email (Resend) ──────────────────────────────────────────────────────────────────────────────────────────────

export type EmailRow = {
  id: number; conversation_id: string | null; direction: "in" | "out"; provider_id: string | null; message_id: string | null; in_reply_to: string | null;
  from_addr: string; to_addr: string; subject: string; body: string; attachments: string | null; sender_check: string | null; at: string;
  status: "received" | "ignored" | "drafted" | "sent" | "failed" | "discarded"; reason: string | null; decided_by: string | null; decided_at: string | null;
};
export const emailsOf = (convId: string) => db().prepare("SELECT * FROM email_messages WHERE conversation_id = ? ORDER BY id").all(convId) as EmailRow[];
const emailRow = (id: number) => db().prepare("SELECT * FROM email_messages WHERE id = ?").get(id) as EmailRow | undefined;
export const emailDraftCount = () => (db().prepare("SELECT COUNT(*) n FROM email_messages WHERE direction = 'out' AND status = 'drafted'").get() as { n: number }).n;
const DAY_MS = 864e5;
const PER_SENDER_PER_DAY = 3;
const sinceDay = () => new Date(Date.now() - DAY_MS).toISOString();

export type EmailEvent = { type?: string; data?: { email_id?: string } };
export type EmailResult = { ok: true; status: "stored" | "duplicate" | "ignored" | "skipped"; convId?: string; reason?: string };

/**
 * The question Gaya answers for an email. Any request about a person's result gets the privacy answer, whatever else
 * the email says; "this address" means the sender's email address, not the lab's.
 */
const RESULT_REQUEST = /\b(my|our|his|her|their|the|patient'?s?|child'?s?|son'?s?|daughter'?s?|wife'?s?|husband'?s?)\s+(\w+\s+){0,3}(results?|reports?)\b|\bresults? (for|of)\b/i;
const emailQuestion = (q: string) => (ruleAnswer(q, "customer")?.kind === "urgent" ? q // an emergency always wins
  : RESULT_REQUEST.test(q) ? "Can I get my results?" : q.replace(/\b(e-?mail|this|my|that|your) address\b/gi, "email"));

/** Gaya's draft reply. Rule answers and public documents only, as in the web chat; never a model. */
function emailReplyText(name: string, r: Reply): string {
  const first = /^[\p{L}][\p{L}'-]{1,30}$/u.test(name.split(" ")[0] ?? "") ? ` ${name.split(" ")[0]}` : "";
  const text = r.text.replace(/\bin chat\b/g, "by email").replace(/\bin this chat\b/g, "by email")
    .replace(/,? or book a test and add your question in the notes/, "").replace(/Press "Book a test"\.?/, `Reply with the test you'd like and a member of staff will help, or call ${lab().phone}.`);
  return [
    `Hello${first},`, "", text, ...(r.sources.length ? ["", `Source: ${r.sources.join(" · ")}`] : []), "",
    "Kind regards,", `Gaya, the AI assistant at ${lab().name}`,
    "A member of staff checked this reply before it was sent. Please don't send results, ID documents or card details by email.",
  ].join("\n");
}

/**
 * One email.received webhook (already signature-checked by the route). Fetches the email, ignores automatic mail, files it
 * under the customer's conversation and drafts Gaya's reply for staff. Nothing is sent from here.
 */
export async function receiveEmail(ev: EmailEvent, fetcher: Fetcher = fetch): Promise<EmailResult | Fail> {
  const ready = emailReady();
  if (!ready.ok) return fail(ready.reason);
  if (ev?.type !== "email.received") return { ok: true, status: "skipped", reason: "Not a received email" };
  const pid = ev.data?.email_id;
  if (typeof pid !== "string" || !/^[\w-]{8,80}$/.test(pid)) return fail("The event has no valid email id.");
  if (db().prepare("SELECT 1 FROM email_messages WHERE provider_id = ?").get(pid)) return { ok: true, status: "duplicate" };
  const e = await fetchReceived(pid, fetcher);
  const own = emailSettings().from, at = nowIso();
  const refs = [e.headers["in-reply-to"], e.headers.references].join(" ").split(/\s+/).filter((x) => /^<[^<>\s]{3,250}>$/.test(x)).slice(-20);
  const why = automatedReason(e, own);
  if (why) {
    db().prepare("INSERT INTO email_messages (direction,provider_id,message_id,from_addr,to_addr,subject,at,status,reason) VALUES ('in',?,?,?,?,?,?,'ignored',?)")
      .run(pid, e.messageId, e.from || "(none)", e.to.join(", ") || own, e.subject, at, why);
    audit({ type: "system" }, "frontdesk.email_ignored", `Ignored an email: ${why}`, "email", pid);
    return { ok: true, status: "ignored", reason: why };
  }
  const d = db();
  d.exec("BEGIN");
  try {
    // Same thread: the customer replied to a message we hold, or wrote again within 30 days.
    const byRef = refs.length ? d.prepare(`SELECT conversation_id FROM email_messages WHERE conversation_id IS NOT NULL AND message_id IN (${refs.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 1`).get(...refs) as { conversation_id: string } | undefined : undefined;
    const bySender = byRef ? undefined : d.prepare("SELECT id FROM conversations WHERE channel = 'email' AND customer_email = ? AND last_at > ? ORDER BY last_at DESC LIMIT 1").get(e.from, new Date(Date.now() - 30 * DAY_MS).toISOString()) as { id: string } | undefined;
    const c = conversation(byRef?.conversation_id ?? bySender?.id ?? "") ?? open("email", { customer_email: e.from, customer_name: e.fromName || null, topic: e.subject || "Email", consent: 0 });
    const question = [e.subject, e.text].filter(Boolean).join("\n").trim() || "(empty email)";
    d.prepare("INSERT INTO email_messages (conversation_id,direction,provider_id,message_id,in_reply_to,from_addr,to_addr,subject,body,attachments,sender_check,at,status) VALUES (?,'in',?,?,?,?,?,?,?,?,?,?,'received')")
      .run(c.id, pid, e.messageId, refs.join(" ") || null, e.from, e.to.join(", ") || own, e.subject, e.text, e.attachments.length ? e.attachments.join(", ") : null, e.senderCheck, at);
    say(c.id, "customer", question.slice(0, 4000), [], at);
    const sentToday = (d.prepare("SELECT COUNT(*) n FROM email_messages WHERE direction = 'out' AND to_addr = ? AND status IN ('drafted','sent') AND at > ?").get(e.from, sinceDay()) as { n: number }).n;
    if (sentToday >= PER_SENDER_PER_DAY) {
      setOutcome(c.id, "handed_off");
      audit({ type: "system" }, "frontdesk.email_received", `Email from a customer; no draft (reply limit of ${PER_SENDER_PER_DAY} a day reached)`, "conversation", c.id);
      d.exec("COMMIT");
      return { ok: true, status: "stored", convId: c.id, reason: "Reply limit reached" };
    }
    const r = customerAnswer(emailQuestion(question));
    const reply = emailReplyText(e.fromName, r);
    d.prepare("INSERT INTO email_messages (conversation_id,direction,in_reply_to,from_addr,to_addr,subject,body,at,status,reason) VALUES (?,'out',?,?,?,?,?,?,'drafted',?)")
      .run(c.id, e.messageId, own, e.from, reSubject(e.subject), reply, at, r.kind);
    setOutcome(c.id, r.handoff ? "handed_off" : "open");
    const flags = [e.attachments.length && `${e.attachments.length} attachment(s) not opened`, senderFailed(e.senderCheck) && "sender failed DMARC"].filter(Boolean);
    audit({ type: "gaya" }, r.kind === "urgent" ? "frontdesk.email_urgent" : "frontdesk.email_received",
      `Email from a customer; Gaya drafted a reply (${r.kind})${flags.length ? `; ${flags.join("; ")}` : ""}. Waiting for staff to send`, "conversation", c.id);
    d.exec("COMMIT");
    return { ok: true, status: "stored", convId: c.id };
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}

/** Staff send Gaya's draft, as written or edited. Only front-desk staff; at most GAYA_EMAIL_DAILY_CAP replies a day. */
export async function sendEmailReply(id: number, text: string, by: { id: string; role: string }, fetcher: Fetcher = fetch): Promise<{ ok: true } | Fail> {
  if (!canUseFrontDesk(by)) return fail("Interns and undergraduates can't send emails to customers.");
  const ready = emailReady();
  if (!ready.ok) return fail(ready.reason);
  const row = emailRow(id);
  if (!row || row.direction !== "out" || !row.conversation_id) return fail("That draft doesn't exist.");
  if (row.status !== "drafted") return fail("This draft was already dealt with.");
  const body = text.replace(/\r\n?/g, "\n").trim();
  if (body.length < 2 || body.length > 5000) return fail("The reply must be between 2 and 5000 characters.");
  const sent = (db().prepare("SELECT COUNT(*) n FROM email_messages WHERE direction = 'out' AND status = 'sent' AND decided_at > ?").get(sinceDay()) as { n: number }).n;
  if (sent >= emailSettings().dailyCap) return fail(`The lab's limit of ${emailSettings().dailyCap} emails a day is reached. Try again tomorrow.`);
  const parent = row.in_reply_to ? db().prepare("SELECT in_reply_to FROM email_messages WHERE direction = 'in' AND message_id = ?").get(row.in_reply_to) as { in_reply_to: string | null } | undefined : undefined;
  const references = [...(parent?.in_reply_to?.split(" ") ?? []), ...(row.in_reply_to ? [row.in_reply_to] : [])].slice(-20);
  let providerId: string;
  try {
    providerId = await sendEmail({ to: row.to_addr, subject: row.subject, text: body, inReplyTo: row.in_reply_to, references, idempotencyKey: `mcl-email-${row.id}` }, fetcher);
  } catch (err) {
    const why = err instanceof Error ? err.message : "Unknown error";
    db().prepare("UPDATE email_messages SET reason = ? WHERE id = ?").run(`Send failed: ${why}`.slice(0, 300), id);
    audit({ type: "human", id: by.id }, "frontdesk.email_send_failed", `Reply to ${row.conversation_id} not sent: ${why}`.slice(0, 300), "conversation", row.conversation_id);
    return fail("The email couldn't be sent. Nothing went out; try again in a few minutes.");
  }
  const edited = body !== row.body.trim();
  db().prepare("UPDATE email_messages SET status = 'sent', provider_id = ?, body = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(providerId, body, by.id, nowIso(), id);
  say(row.conversation_id, edited ? "staff" : "gaya", body, edited ? [] : ["Drafted by Gaya, sent by staff"]);
  setOutcome(row.conversation_id, conversation(row.conversation_id)?.outcome === "handed_off" && !edited ? "handed_off" : "answered");
  audit({ type: "human", id: by.id }, "frontdesk.email_sent", `Sent ${edited ? "an edited" : "Gaya's"} reply to the customer`, "conversation", row.conversation_id);
  return { ok: true };
}

export function discardEmailReply(id: number, by: { id: string; role: string }): { ok: true } | Fail {
  if (!canUseFrontDesk(by)) return fail("Interns and undergraduates can't change customer emails.");
  const row = emailRow(id);
  if (!row || row.direction !== "out" || !row.conversation_id) return fail("That draft doesn't exist.");
  if (row.status !== "drafted") return fail("This draft was already dealt with.");
  db().prepare("UPDATE email_messages SET status = 'discarded', decided_by = ?, decided_at = ? WHERE id = ?").run(by.id, nowIso(), id);
  audit({ type: "human", id: by.id }, "frontdesk.email_discarded", "Discarded Gaya's draft reply; no email sent", "conversation", row.conversation_id);
  return { ok: true };
}

// ── Inbox ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type InboxFilter = { channel?: Channel | ""; outcome?: Outcome | ""; q?: string };
export function inbox(f: InboxFilter = {}): (Conversation & { messages: number })[] {
  ensureDemoFrontdesk();
  const where = ["c.channel IN ('web_chat','phone','email')"], args: string[] = [];
  if (f.channel === "web_chat" || f.channel === "phone" || f.channel === "email") { where.push("c.channel = ?"); args.push(f.channel); }
  if (f.outcome && f.outcome in OUTCOME_LABEL) { where.push("c.outcome = ?"); args.push(f.outcome); }
  if (f.q?.trim()) {
    const like = `%${f.q.trim().toLowerCase().replace(/[\\%_]/g, (x) => `\\${x}`).slice(0, 80)}%`;
    where.push("(lower(COALESCE(c.customer_name,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(c.topic,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(c.customer_email,'')) LIKE ? ESCAPE '\\' OR c.id IN (SELECT conversation_id FROM messages WHERE lower(text) LIKE ? ESCAPE '\\'))");
    args.push(like, like, like, like);
  }
  return db().prepare(`SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) messages FROM conversations c WHERE ${where.join(" AND ")} ORDER BY c.last_at DESC LIMIT 200`).all(...args) as (Conversation & { messages: number })[];
}

export function inboxCounts() {
  ensureDemoFrontdesk();
  const r = db().prepare("SELECT channel, outcome, COUNT(*) n FROM conversations WHERE channel IN ('web_chat','phone','email') AND last_at > ? GROUP BY channel, outcome").all(new Date(Date.now() - 7 * 864e5).toISOString()) as { channel: Channel; outcome: Outcome; n: number }[];
  const sum = (fn: (x: { channel: Channel; outcome: Outcome }) => boolean) => r.filter(fn).reduce((a, x) => a + x.n, 0);
  return { calls: sum((x) => x.channel === "phone"), chats: sum((x) => x.channel === "web_chat"), emails: sum((x) => x.channel === "email"), needStaff: sum((x) => x.outcome === "handed_off"), drafted: sum((x) => x.outcome === "request_drafted") };
}

// ── Public demo: fictional calls and chats so visitors see the whole flow ───────────────────────────────────────────

export function ensureDemoFrontdesk() {
  if (!isDemo()) return;
  // Seeded once per demo database, even if a visitor chatted first.
  if (db().prepare("SELECT 1 FROM conversations WHERE source_ref = 'demo-call-001'").get()) return;
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const call = (ref: string, min: number, secs: number, name: string | null, phone: string, topic: string, outcome: Outcome, turns: [("caller" | "gaya"), string][]) =>
    importCall({ ref, started_at: ago(min), ended_at: new Date(Date.parse(ago(min)) + secs * 1000).toISOString(), caller_name: name ?? undefined, caller_phone: phone, topic, outcome,
      turns: turns.map(([speaker, text], i) => ({ speaker, text, at: new Date(Date.parse(ago(min)) + (i * secs * 1000) / turns.length).toISOString() })) });
  call("demo-call-001", 95, 74, "Chidi Example", "0800 000 1001", "Opening hours on Saturday", "answered", [
    ["gaya", `Good morning, you've reached ${lab().name}. I'm Gaya, the lab's assistant. How can I help?`],
    ["caller", "Are you open on Saturday?"], ["gaya", `Yes, we're open on Saturdays, ${lab().opening_time} to ${lab().closing_time}.`],
    ["caller", "Do I need to fast for a lipid profile?"], ["gaya", "The fasting lipid profile needs you to fast before the sample is taken. A scientist will confirm how long when you book."],
    ["caller", "Thank you."], ["gaya", "You're welcome. Goodbye."],
  ]);
  call("demo-call-002", 40, 52, "Amaka Sample", "0800 000 1002", "Asked what her result means", "handed_off", [
    ["gaya", `Good afternoon, ${lab().name}, Gaya speaking. How can I help?`],
    ["caller", "My sugar result was 7.2, is that bad?"], ["gaya", "I can't interpret results or say what they mean for your health. I'll ask a scientist to call you back today. Is this the best number?"],
    ["caller", "Yes, this number."], ["gaya", "Thank you. A scientist will call you back."],
  ]);
  call("demo-call-003", 12, 31, null, "0800 000 1003", "Chest pain", "handed_off", [
    ["caller", "I have chest pain, can you test me now?"], ["gaya", "This sounds urgent. Please go to the nearest hospital emergency department now, or call 112. I'm a laboratory assistant and can't help in an emergency."],
  ]);
  const chat = publicTurn(null, "book");
  if (chat.ok) for (const t of ["Yes, I agree", "Bola Demo", "Female", "1988-06-02", "0800 000 1004", "bola@example.com", "full blood count and malaria", "Monday", "None", "Yes, send it"]) publicTurn(chat.key, "message", t);
  publicTurn(null, "message", "How much is a lipid profile?");
}
