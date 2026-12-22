# NDR Rescue

[![Tests](https://github.com/sankalp567/ndr-rescue/actions/workflows/test.yml/badge.svg)](https://github.com/sankalp567/ndr-rescue/actions/workflows/test.yml)

An agent that messages customers whose cash-on-delivery parcel couldn't be delivered, fixes the problem in English, Hinglish, Hindi or Tamil, and writes the result to Dellivery's TMS **exactly once**, even when the TMS loses its response.

Built for India AI Open, Round 2 (Forward Deployed Engineer).

![A customer fixes a wrong address in Hinglish while the TMS loses an answer. The console shows what was said, what the agent understood and what the TMS recorded.](docs/images/try-it.jpg)

*A customer corrects their address in Hinglish. We throw away the TMS's answer on purpose, and it is still saved only once.*

- [Discovery note](docs/discovery.md): users, metrics, scope, risks
- [Design](docs/superpowers/specs/2026-12-21-ndr-rescue-design.md): decisions and why
- [Build notes](docs/build-notes.md): what broke, where AI was used, code tour
- [Eval report](evals/results/latest.md): results and remaining failures

## Status
| Requirement | State |
|---|---|
| M1 Discovery note | Done |
| M2 TMS client: retries, rate limit, pagination, idempotent writes | Done |
| M3 Conversation agent in four languages | Done, including honest answers to 19 common questions. The LLM path is tested with a stand-in only, not yet with a real key |
| M4 Write-back and timeline | Done |
| M5 Ops console | Done: live list, filters, chat view, takeover, metrics |
| M6 Masking, no promises, STOP | Done |
| G1 Eval harness and cost per rescue | Done. LLM cost reads ₹0 until a real key is used |
| G2 Settings per brand | Done: tone, allowed actions, languages |
| Bonus: voice call | Done as a browser call with a keypad menu, off by default. A real phone line needs a telephony account |
| Bonus: pincode check, Hindi and Tamil script | Done |
| Deployment | Setup file ready (`render.yaml`); **not deployed yet** |

## Run it
Needs Node 22 or later. No database to install: without `DATABASE_URL` it uses a built-in Postgres (PGlite) in `.data/`.

```bash
npm install
cp .env.example .env    # add TMS_API_KEY, APP_SECRET and OPS_PASSWORD
npm run build           # builds the ops console
node --env-file=.env --import tsx src/server.ts
```

The ops console is at `/`. Customer chat is at `/c/<conversation id>`.

### A five-minute tour
1. **Try it** opens first. Press *Start a chat*, then type as the customer or pick a suggestion.
2. Press **Break the TMS**, then confirm something. The TMS makes the change but we throw its answer away. The pink sheet shows it was sent twice with one key, and done once.
3. **Open this chat as staff**, then *Take over*: the agent goes silent. Type "10% off" and the console warns before sending.
4. **Voice call:** in a test chat, press *Send the reminder*, then *Call the customer*, and open *Write as the customer*. It rings, speaks and takes key presses.
5. **Proof, Failure lab:** the same failure against a simple retry, which books twice.
6. **Proof, Play sample customers:** then see Numbers, under Test chats.

```bash
npm test            # unit, failure and API tests
npm run eval        # 300 samples and our harder set, against a TMS that fails at random
npx tsx evals/fuzz.ts 1500          # random customers; add a seed and "bad-llm" for an LLM that answers wrongly
npx tsx evals/race.ts               # customers, staff, calls and reminders colliding
TMS_KEYS=<sandbox key> npx tsx scripts/live-check.ts   # against the real sandbox
TMS_KEYS=<sandbox key> npx tsx scripts/load-check.ts   # 15 chats at once on one key
```

## Deploy to Render
[`render.yaml`](render.yaml) creates the app and its Postgres database together, in Singapore.

1. Open [render.com/deploy](https://render.com/deploy?repo=https://github.com/sankalp567/ndr-rescue) and sign in.
2. Enter three values when asked:
   - `TMS_API_KEY`: from `POST /v1/sandbox/tenants`
   - `ANTHROPIC_API_KEY`: from the Claude Console
   - `OPS_PASSWORD`: a long password of your choice for the console
3. Create it, then check that `/healthz` answers `{"ok":true,"llm":true}`.

At start-up the app creates its tables, registers its webhook with the TMS and contacts every open NDR. Both plans are paid, because free services sleep and that breaks reminders.

## How it works
```
TMS webhook + sweep → intake → engine → reply
                                 │
             rules + LLM reader ─┤  what did they mean?  (LLM sees masked text only)
                         policy ─┤  what happens next?   (plain code, no AI)
                    write queue ─┘  save, send, check    → TMS
```

**It answers before it asks.** Questions about charges, safety, pickup, a broken payment link and more each have one approved answer in every language ([`topics.ts`](src/agent/topics.ts)). If only a person can answer, the customer is told so and the chat goes to the staff queue.

**The LLM reads; code decides.** It returns structured data and never writes to customers or calls the TMS. Every sentence a customer can receive is in [`templates.ts`](src/agent/templates.ts), so it can't promise a refund. Without an LLM key, or if the call fails, rules take over.

**How a write happens once** ([`writes.ts`](src/tms/writes.ts))
1. When the customer says yes, the decision and its idempotency key are saved before anything is sent.
2. The database refuses a second open decision for the same shipment.
3. Any unclear result (timeout, dropped connection, 5xx) is retried with the same key.
4. A 200 isn't trusted. The TMS answers 200 and does nothing if a key is reused for something else, so we check that the returned shipment shows the change.
5. The customer hears "booked" only after that check.

Staff bookings made during a takeover go through the same queue.

## Test hooks
On when `EVAL_HOOKS_ENABLED=true`.

```
POST /api/eval/conversations                {"awb", "tms_api_key"} → {"conversation_id", "messages": [{"text"}]}
POST /api/eval/conversations/{id}/messages  {"text"}               → {"messages": [{"text"}]}
```

- Replies wait for the TMS write to finish, for up to 85 seconds. That is only needed when many chats share one key: the TMS allows 30 calls a minute, and a chat needs about 3 or 4. In our test, 15 chats started together on one key were all booked within about a minute.
- **Opt-out differs here on purpose.** For real customers, STOP blocks the phone number across all shipments. Sandbox NDRs all share one phone number, so in test chats STOP blocks only that shipment.

## Voice call
For a customer who ignores the one reminder. Their chat page rings, speaks in their language and offers a keypad menu. Every key goes through the same confirmation and write queue as a chat message.

- **Off by default.** The client asked for one reminder, then staff. A brand can switch on one automatic call, or staff can start one.
- **Private.** There is no speech recognition, only voices stored on the device are used, and it never says a name, phone number or address. If the device has no voice for the language, the text is on screen.
- **One call per chat**, never after STOP. An unanswered or abandoned call goes to staff.

## Privacy
- Names, phone numbers, pincodes, links and the address on file are masked before any LLM call or log.
- A message that may contain an address never goes to the LLM; it is read by our own parser.
- **Known limit:** a person or place we don't recognise ("give it to Ramesh") could still pass through the mask.
- TMS keys are encrypted at rest.

## Assumptions
Delivery windows are 9 to 12, 12 to 4 and 4 to 8 IST. The cost card assumes ₹90 per US dollar and ₹0.15 per message; both can be edited on the page. "Rescued" means a delivery was booked, because the sandbox doesn't report whether it succeeded.
