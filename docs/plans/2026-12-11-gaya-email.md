# Gaya by email: plan (2026-12-11)

Customers email the lab. Gaya reads each message, drafts a reply from the same safe sources as the web chat, and staff send it. Later, plain answers (hours, address, what to bring) can go out on their own.

## 1. What we'll build
- A front-desk address, e.g. `frontdesk` at `mail.mitochronai.tech`.
- Incoming mail lands in **Front desk → Conversations** as a new channel, "Email", next to web chat and phone.
- For each email Gaya writes a draft reply:
  - Safety first: urgent symptoms get the 112 line and a staff alert; requests to interpret a result get the "we can't interpret" line.
  - Then lab-record rule answers, then quotes from documents marked "everyone". The same `customerAnswer()` the public chat uses. **No model text goes to customers.**
  - Anything about a specific patient or result is never answered by email (an email address doesn't prove who someone is). Gaya drafts a hand-off instead: "Please call or visit with ID."
- Staff see the draft, edit it if needed, then **Send** or **Discard**. Every step is logged in the audit trail.
- Off by default. A lab switches it on.

## 2. Provider: Resend (recommended)
| | Resend | Postmark |
|---|---|---|
| Proof the webhook is real | Signed (Svix, HMAC-SHA256, 5-minute replay window) | No signature; only a password in the URL plus IP allow-list |
| Body in webhook | No, fetched by our server with our API key (a second check) | Yes |
| Duplicates | Possible; we dedupe on the email id | Possible |

Resend fits our "check before trusting" rule better. Price to be checked on the official page before any account is opened.

## 3. Files
| File | Change |
|---|---|
| `web/lib/email.ts` (new) | Verify the Svix signature on the raw body; fetch the received email by id; turn HTML into plain text and strip quoted history and signatures; loop guards; send through the provider API |
| `web/lib/db.ts` | `migrate()`: rebuild `conversations` so its channel check allows `'email'`, add `customer_email`; new table `email_messages` (provider id UNIQUE, message-id, in-reply-to, direction, status `received / drafted / sent / failed / ignored`, reason) |
| `web/lib/frontdesk.ts` | `Channel` gains `"email"`; `emailTurn()` builds the draft; `sendDraftReply()` and `discardDraftReply()` (front-desk staff only, audited) |
| `web/app/api/frontdesk/email/route.ts` (new) | Raw body, 1 MB cap, signature check before anything else, dedupe, store, answer 200 fast |
| `web/app/(lab)/frontdesk/...` | Email shown in the inbox; a draft box with Edit / Send / Discard |
| `web/app/(lab)/settings/page.tsx` | Read-only "Email" status: switched on or off, address, last email received |
| `web/tests/email.test.ts` (new) | See section 5 |

## 4. Rules built into the code
- **Switches** (env): `GAYA_EMAIL_ENABLED` (default off), `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `MCL_EMAIL_FROM`. Keys live only in Render's settings, never in the repo.
- **No loops:** ignore mail with `Auto-Submitted`, `Precedence: bulk/list`, a `List-Id`, from our own address, or from `noreply` senders. At most 3 replies per sender per day.
- **Attachments:** never opened. Staff see the file names and are told to ask for the document in person.
- **Untrusted text:** the email is only ever a question to answer. Nothing in it can change what Gaya does.
- **Demo site:** email stays off.
- **Sending:** only after a staff member presses Send (Milestone 1 and 2). Auto-send for plain rule answers is a later, separate switch.

## 5. Tests (offline, no account, no cost)
- A forged or old signature is refused (401), before the body is read.
- The same email delivered twice is stored once.
- An auto-reply or mailing-list message is ignored and gets no draft.
- "What are your opening hours?" gets a rule-answer draft; "Can you send my HIV result?" gets the hand-off draft, never data.
- "I have chest pain" gets the 112 line and a staff alert.
- A staff-only SOP is never quoted; a public policy is.
- Only front-desk staff can send; interns can't. Send and discard are audited.
- With email switched off, the route answers 503 and stores nothing.
- The send function is replaced by a fake in tests, so nothing leaves the machine.

## 6. Known limits
- English only. No attachment reading.
- Threading works only when the customer replies to our message (In-Reply-To); a fresh email starts a new conversation.
- Needs DNS access for `mitochronai.tech` (MX for receiving; SPF, DKIM, DMARC for sending). New sending domains start with low trust, so the first replies may land in spam.
- Monthly cost unknown until the pricing check.

## 7. Milestones and how the owner verifies
1. **Offline build:** code and tests. Verify: `npm test` passes; on a local server, a fake signed email (sent by a test script) appears in Conversations with Gaya's draft, and Send records a "sent" row through the fake sender.
2. **Go live** (each step needs the owner's yes): open the Resend account; add the DNS records; set the four env values on Render; merge and deploy. Verify: email the address from a personal phone, see it arrive with a draft, press Send, get the reply.
3. **Auto-send for plain answers** (later): only after staff have approved a run of drafts unchanged; separate switch, owner's yes.

## Status
- 2026-12-11 · Milestone 1 built on branch `lab/v0.8-gaya-email` (not committed). 19 email tests; full suite 140/141 (the one failure is the old download test, C: disk space). Upgrade checked on a copy of an older database: rows kept, no broken links. Browser check on a local server with `scripts/fake-resend.mjs`: signed emails stored, a forged one refused (401), drafts correct, one reply sent through the stand-in with In-Reply-To, References and an idempotency key.
