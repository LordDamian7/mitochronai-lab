# Plan: Gaya front desk (chat, call log, onboarding, payments)

Date: 2026-12-10. Status: built on this branch; payment platform and live phone calls still to decide.

## 1. What
Four pieces, built in this order. Each one ships on its own.

| # | Piece | Who uses it | What it does |
|---|---|---|---|
| A | **Ask Gaya** (staff chat) | Signed-in staff | Chat with Gaya about the app ("how do I override a hold?") and general lab/medical questions. Gaya answers from the lab's SOPs, catalogue and reference ranges, quotes its source, and never diagnoses. |
| B | **Front desk inbox** (conversations + call log) | Staff (admin, chief scientist) | One list of every customer conversation: web chats and phone calls. Each row: when, channel, caller/customer, topic, outcome, length. Opens to the full transcript. Phone calls come from Gaya Voice (`F:\gaya-voice`, already logs `call.txt` + transcript JSONL). |
| C | **Customer chat + onboarding** | The public (on the lab's site) | Gaya greets, answers hours/prices/prep questions, takes the customer's details with consent, and drafts a **test request** that lands in a "To verify" queue. A scientist checks and accepts it into the normal New request flow, or rejects it with a reason. Nothing reaches the worklist without a person. |
| D | **Payments (read-only)** | Admin | Reads the payment platform's transactions and matches them to requests: paid / part-paid / unpaid. Gaya can tell a customer "payment received" but can never charge, refund or move money: the app holds only a read-only key, and the code has no write calls. |

## 2. Files (planned)
- `web/app/(lab)/gaya/chat/page.tsx`, `web/components/GayaChat.tsx`: chat UI (works at phone width; streaming replies).
- `web/app/api/gaya/chat/route.ts`: chat endpoint (signed-in, rate-limited, logged).
- `web/lib/assistant.ts`: one place that talks to the model (local Ollama, own key, or Connect, as the lab's model picker already chooses). Tools Gaya may call are read-only lookups.
- `web/lib/frontdesk.ts`: conversations, messages, calls, draft requests (new tables: `conversations`, `messages`, `draft_requests`).
- `web/app/(lab)/frontdesk/page.tsx` (inbox + call log), `frontdesk/[id]/page.tsx` (transcript), `frontdesk/drafts/page.tsx` (to verify).
- `web/app/chat/page.tsx` + `web/app/api/public-chat/route.ts`: public customer chat (separate, stricter limits, no staff data).
- `web/lib/payments.ts`: read-only payment adapter + reconciliation.
- Voice side (`F:\gaya-voice\...\voice`): a small exporter that posts finished call transcripts to the lab app (signed with a shared secret).
- New nav section **Front desk**: Ask Gaya · Conversations and calls · Requests to verify · Payments.

## 3. Dependencies
- No new npm packages for A–C (fetch + existing SSE). Payments: the provider's REST API over fetch.
- A model for Gaya. Local Ollama works on the lab PC; **the free Render demo cannot run one** (512 MB RAM).
- Gaya Voice for real calls: still test-room only, phone numbers refused in code (`ALLOW_PSTN = False`).

## 4. How it works (key rules)
- Gaya's answers in chat follow her profile rules: suspicion not diagnosis, hand off anything clinical or urgent, never invent lab facts (open bug GV-008: "Gaya invents a lab fact" must be fixed first: answers about the lab come only from the lab's own data).
- Every conversation is stored with a transcript and shown to staff; customers are told this before they start, and can ask for deletion.
- Drafted test requests are drafts: status `to_verify`; only a signed-in scientist turns one into a real request.
- Payments: read-only key, stored as a server env var, never sent to the browser; amounts shown, card details never stored.
- Demo: the public demo uses fictional conversations and calls and a scripted Gaya, so visitors see the whole flow without a paid model.

## 5. Tests
- Unit: transcript storage, draft → request conversion needs a scientist, chat refuses diagnosis prompts, payment adapter has no write methods (test fails if one is added), rate limits.
- Prompt tests: 20 scripted questions (hours, prices, "what does my result mean", "I have chest pain") with expected behaviour; run against the chosen model before release.
- Phone-width check of every new page with `web/scripts/mobile-audit.mjs`.
- Warwick security review before the public chat goes live (prompt injection, data leaks, abuse).
- Ashworth compliance review (NDPA 2023: health data, consent text, retention).

## 6. Limits
- Gaya on the free demo is scripted, not a real model.
- Real phone calls need Gaya Voice to leave test mode, plus a phone number provider: separate approval and cost.
- Read-only payment access depends on the provider: some only offer full secret keys. If so, the app gets a key on a restricted sub-account or a webhook-only setup instead.

## 7. How the owner verifies
- A: sign in, open Front desk → Ask Gaya, ask three app questions and one medical one; check sources are quoted and no diagnosis given.
- B: open Conversations and calls; open a call transcript; check times match the voice log.
- C: open the public chat on a phone, book a test as a pretend customer; see the draft in Requests to verify; accept it; see it on the worklist.
- D: in Payments, see test transactions matched to requests.
