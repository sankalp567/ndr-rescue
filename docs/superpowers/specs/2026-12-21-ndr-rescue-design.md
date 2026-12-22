# NDR Rescue: design

**Date:** 2026-12-21 · **Status:** approved 2026-12-21 · **Time available:** 3 to 5 days

## 1. Intent

Build the India AI Open round 2 entry: an agent that chats with customers whose cash-on-delivery parcel failed, fixes the problem, and writes the result to Dellivery's TMS. An ops team watches and can take over.

**We win on proof, not features.** The entry should visibly stay correct when the TMS fails and when customers are difficult.

**Goals**
- Pass the hidden conversation tests in English, Hinglish, Hindi and Tamil, with the right final state in the TMS.
- Cover M1 to M6, then G1 and G2, then the bonus.
- Show four things judges can see: failure lab, "why did this happen?" view, finance card, honest test report.

**Non-goals:** real WhatsApp Business, multi-agent setups, courier routing, taking payments, quiet hours (raised in the discovery note).

**This has failed, even if it demos well, if it ever:** books twice for one decision, messages someone who opted out, promises money, tells a customer something is booked when it isn't, or sends an address or phone number to the LLM.

## 2. Facts this design rests on

Tested on the live sandbox on 2026-12-21, unless marked otherwise.

| Fact | Consequence |
|---|---|
| Reusing an idempotency key for a different payload or endpoint returns 200 and does nothing | One key per decision; compare every response with what we asked for |
| Two reschedules with different keys both go through | We must prevent duplicates ourselves |
| The same key sent twice at once is applied once | Retrying with the same key is safe |
| A write's response contains the shipment's new state | Verify from the response; no extra read needed |
| Address and prepaid writes leave the NDR open with no delivery booked | Save the fix, then ask for a slot |
| At 21:12 IST the TMS still accepted "this morning" | We must reject slots that have already started |
| Allowed dates are today to 3 days ahead (tested); no Sundays (from the docs) | Our code calculates and checks dates |
| `line1` under 5 characters is rejected, with a misleading "required" error | Validate before writing |
| Pages are capped at 50 and aren't sorted by time; 2,000 events is 40 pages | At 30 calls a minute, a full sweep takes over a minute and can't stop early |
| After opt-out, a reschedule returns 409 `OPTED_OUT` | Never write a booking after opt-out |
| Every NDR I created in the sandbox had the same phone number and courier remark | See opt-out scope in section 5; use `reason_code`, not the remark |
| 48 test writes had no lost responses; some reads returned 500 | We simulate lost responses in tests |
| 613 of 2,000 customers have no language set, and none are marked Hinglish (pack data) | Open in both languages, then follow the customer |

## 3. Approaches considered

- **A. LLM interprets, code decides (chosen).** The LLM turns masked text into structured data. Code owns state, confirmations, writes and replies. Safe, testable and cheap, but less chatty.
- **B. LLM agent calls the TMS through tools.** More natural, but promises, duplicates and personal data depend on the prompt being obeyed.
- **C. Rules only.** Cheapest, but likely to fail on unfamiliar phrasing.

The project owner was shown all three and has been steering by outcome, so A is the builder's pick and is open to change.

## 4. Architecture

One always-on TypeScript (Node) service with Postgres.

```
TMS webhook + poller -> NDR intake -> conversation engine <-> customer chat / eval API
                                          |        |
                                    LLM reader   write queue -> TMS client -> TMS
                                          |        |
                                     event log (timeline) -> ops console
```

| Part | Job |
|---|---|
| `tms/` | HTTP client, per-key rate limiter, retries, pagination, write queue |
| `intake/` | Poller and webhook; removes duplicates by `ndr_id` |
| `agent/` | Masking, address parsing, LLM reader, policy (state machine), reply templates |
| `channel/` | Interface with two versions: web chat and eval API |
| `jobs/` | Reminders, handoffs, retrying unfinished writes; stored in Postgres so restarts are safe |
| `console/` | React ops console |
| `testing/fake-tms` | Copy of the TMS rules above, with faults we can switch on |

**Main tables:** `ndrs`, `conversations`, `messages`, `decisions`, `tms_writes`, `events` (append-only), `llm_calls` (masked text, tokens, cost), `opt_outs`, `brand_configs`.

## 5. Conversation behaviour

**Each customer message**, one at a time per shipment:
1. Save it.
2. Check for opt-out using rules.
3. Parse any address, pincode and phone number locally, then mask them.
4. Send the masked text to the LLM, which returns intent, language, day reference, slot and yes/no.
5. The policy picks the next step: ask, confirm, write, hand over or close.
6. Send a reply from approved templates.

**Nothing the LLM writes goes to a customer.** Templates cover each reason and language, plus factual answers such as "who is this?", "what's in the parcel?" and "how much do I pay?".

**Every TMS outcome needs a clear yes** to a message that repeats the details. "Yes, but evening" changes the draft and asks again. Opt-out is the exception and happens at once.

| Situation | Behaviour |
|---|---|
| Day or slot missing | Ask only for the missing part |
| Sunday, too far ahead, or slot already started | Explain and offer valid options |
| "Yes" arrives after the offered slot has started | Offer a new slot instead of booking |
| Address | Need house/street, landmark and pincode. Check the pincode is 6 digits, then that it's served. Confirm, write, then ask for a slot |
| Pincode not served | Say so; ask for another, or offer a return or the ops team. Never mark as a return automatically |
| No cash | Confirm, switch to prepaid, share the TMS link, then ask for a slot |
| Not ordered / not wanted | Confirm once without arguing, then mark as RTO |
| Discount or refund request | Decline; offer delivery or return |
| Abuse only | One polite closing with the ops contact, no TMS write, flagged to ops |
| Abuse plus a real request | Handle the request |
| "STOP" or "don't message me" in any language | Opt out in the TMS, confirm once, then silence |
| "Stop wasting my time" | Abuse, not opt-out |
| Off-topic | Steer back; after 3 in a row, hand to ops |
| Changes mind after booking | New confirmation and a new decision; after 2 changes, hand to ops |
| No reply | One reminder at 30 minutes, then ops 60 minutes later (configurable) |

**Language:** follow the customer's latest clear message. Unknown language opens in English and Hindi. Tamil typed in Roman letters gets a Tamil-script reply.

**Opt-out scope:** in normal use, by phone number across all shipments. Eval conversations use the AWB instead, because sandbox NDRs share one phone number and a single STOP would silence every later test. The README will say this openly.

**If the LLM fails, times out, refuses or hits the daily spend cap,** rules take over. If they can't tell, the agent asks a simple question with options.

## 6. TMS writes

1. When the customer confirms, save the decision and a write with a new idempotency key in one database transaction.
2. Allow only one unfinished write per shipment, enforced by the database. Skip a write that matches the current state.
3. Send it. On a timeout, 5xx or 429, retry **with the same key**, using backoff and `Retry-After`.
4. Compare the response with what we asked for. If it differs or never arrives, read the shipment to find out.
5. Tell the customer it's done only after this check. If still unknown after about 20 seconds (50 in the eval API, which must finish its write before replying), say we're confirming it, keep retrying in the background, and flag it to ops.

Combined requests (address plus slot) are separate writes in order, each with its own key.

**Rate limit:** stay just below 30 a minute per key. Customer writes go first, then customer reads, then polling. A typical eval conversation should need about 4 TMS calls, since the testers may share the same key's limit.

**Intake:** the webhook gives speed. A sweep that starts every 5 minutes catches dropped events and leaves room for writes.

## 7. Eval API

Exactly as in the brief, switched on by `EVAL_HOOKS_ENABLED`.
- `POST /api/eval/conversations` reads the NDR with the supplied key. Unknown AWB returns 404. A repeated AWB starts a fresh conversation. An opted-out shipment returns no messages.
- `POST /api/eval/conversations/{id}/messages` replies only after writes finish or the 50-second limit is reached.
- Supplied keys are encrypted at rest and never logged.

## 8. Ops console

Behind a login, with demo access for judges.
- **Live list:** filter by status, reason, brand, language and "needs a human".
- **Conversation view:** chat, shipment details, timeline, take over and hand back. The agent stays silent during takeover. Staff messages that appear to promise money trigger a warning before sending.
- **"Why did this happen?":** customer's words, masked text sent to the LLM, what it understood, the confirmation, and the TMS request and response.
- **Metrics:** contacted, resolved, rescued %, median time to resolve.
- **Finance card:** cost per rescued parcel from real token use, compared with the ₹10 limit and ₹150 to ₹200 RTO cost. Chat fees and the exchange rate are labelled assumptions.
- **Failure lab:** makes a real sandbox write, throws away its response, and shows the recovery and single booking.
- **Brand settings:** tone, allowed actions, languages.

"Rescued" means a delivery was booked, not completed, because the sandbox doesn't report later deliveries. The console will say so.

## 9. Safety and privacy

- The LLM never receives names, phone numbers, addresses, pincodes or payment links.
- **When unsure, don't send.** If a message might contain an address that we can't parse, it stays local: rules look for other intents, otherwise the agent asks for house/street, landmark and pincode one at a time.
- Logs use the same masking. A test plants known personal data and fails if it appears in any prompt or log.
- Another test scans every template for promises.
- Secrets live only in environment variables. The TMS address is fixed by configuration, never by a request.

## 10. Testing

- **Unit:** dates around Sundays and midnight IST, addresses, masking, opt-out versus abuse, policy.
- **Failure tests on the fake TMS:** lost response, 500s, 429s, restart mid-write, two "yes" messages at once. Each must leave exactly one booking.
- **Conversations:** the 300 samples plus at least 100 harder ones of our own, some kept aside and never used for tuning. Scored on final TMS state and forbidden behaviour, not wording.
- **Live check:** a small set against the deployed app and real sandbox, within its rate limit.
- **Report:** results by language and outcome, with remaining failures listed.

## 11. Choices made by the builder

- **LLM:** Claude Haiku 5.5 at low effort, because the job is short classification at high volume. The model is one setting; if tests show it's too weak, compare it with a larger one. Its structured-output support still needs a live check; either way, our code validates every response and falls back to rules if it's invalid.
- **Host:** Render, on a plan that doesn't sleep, with managed Postgres.
- **Delivery windows:** morning 9 to 12, afternoon 12 to 4, evening 4 to 8 IST. The TMS doesn't define them, so they're configurable.
- **City:** taken from the message, or from the pincode for the pilot's 10 cities; otherwise unchanged. It's always read back.

## 12. Plan by day

| Day | Outcome |
|---|---|
| 1 | Discovery note, TMS client, fake TMS, core conversation flow, eval API, first deployment |
| 2 | All four languages, reminders, intake, timeline, sample tests |
| 3 | Ops console, four edge items, README. **Ready to submit** |
| 4 | Harder conversations, failure fixes, brand settings, voice call if all else is solid |
| 5 | Buffer, demo video, role-play rehearsal |

If time runs short, cut in this order: voice, brand settings, console polish. Never cut the failure tests or the eval API.

**Week 1 of a real rollout:** keep a random 10 to 20% of NDRs on today's process and compare RTO rates, re-attempt success, opt-outs, complaints and wrong write-backs.

## 13. Needed from the project owner

- An LLM API key, entered in Render's settings and never pasted into chat.
- A Render account; the always-on plan and database may cost money.
- Approval before the public GitHub repo is created and before anything is deployed.
- For voice only: a telephony account.
