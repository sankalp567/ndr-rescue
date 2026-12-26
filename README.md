# NDR Rescue

[![Tests](https://github.com/sankalp567/ndr-rescue/actions/workflows/test.yml/badge.svg)](https://github.com/sankalp567/ndr-rescue/actions/workflows/test.yml)

An agent that messages customers whose cash-on-delivery parcel couldn't be delivered, fixes the problem in English, Hinglish, Hindi or Tamil, and writes the result to Dellivery's TMS **exactly once**, even when the TMS loses its response.

**Live: [ndr-rescue-zeta.vercel.app](https://ndr-rescue-zeta.vercel.app)** Press **Try the demo**: no password needed. You can be the customer, then open the ops console, take over the chat you started, and see the numbers. Without a password the console shows demo chats only; customers' chats and changes to brand settings stay with staff.

Built for India AI Open, Round 2 (Forward Deployed Engineer).

![A customer fixes a wrong address in Hinglish while the TMS loses an answer. The console shows what was said, what the agent understood and what the TMS recorded.](docs/images/try-it.jpg)

*A customer corrects their address in Hinglish. We throw away the TMS's answer on purpose, and it is still saved only once.*

- [Architecture](ARCHITECTURE.md): the parts, how a write happens once, failures, trade-offs
- [Discovery note](docs/discovery.md): users, metrics, scope, risks
- [Design](docs/design.md): decisions and why
- [Build notes](docs/build-notes.md): what broke, what the AI does and doesn't do, code tour
- [Eval report](evals/results/latest.md): results and remaining failures

**On this page:** [How to use it](#how-to-use-it), [How to test it](#how-to-test-it), [Run it on your computer](#run-it-on-your-computer), [Deploy it](#deploy-to-vercel), [How it works](#how-it-works)

## How to use it
There is nothing to install. Open [the live site](https://ndr-rescue-zeta.vercel.app) and press **Try the demo**. Other visitors can read demo chats, so please don't type real names, numbers or addresses.

**As the customer**, on *Try it*
1. Pick why the delivery failed and the customer's language, then press *Start*. The agent's first message appears on the phone.
2. Reply in your own words in English, Hinglish, Hindi or Tamil, or press one of the suggestions.
3. The agent repeats what it understood and asks you to confirm. Nothing changes in the TMS until you say yes, except STOP, which works at once.
4. Beside the phone you can see the parcel in the TMS, what the agent understood, and every attempt to save.

**As the delivery desk**
1. Press *Open this chat as staff*, or open *Chats* and pick one. The list can be searched and filtered.
2. Press *Take over* and the agent goes silent, so you can write to the customer yourself. Press *Hand back to agent* when you are done.
3. *Numbers* shows the rescue rate, the time to resolve and the cost per rescued parcel.
4. *Brands* shows each brand's tone, allowed actions and languages.

Visitors can act only on chats they started. Staff who sign in with the password also see customers' chats and can change brand settings.

## How to test it

### In the browser, about five minutes
Press *Start again* for each chat. There are no Sunday deliveries, so if tomorrow is a Sunday the agent offers Monday.

| What to check | Do this | What you should see |
|---|---|---|
| Books a delivery | *Not reachable*, Hinglish. Send `kal shaam ko bhejna`, then `haan` | It asks first. After "haan" the parcel shows *Delivery booked* |
| Fixes an address | *Address problem*, Hindi. Send `Address galat hai. B-17, Green Park, SBI ATM ke paas, pin 40002`, then `sorry 400021, kal shaam ko bhejna`, then `haan` | It rejects the five-digit pincode, then saves the new address and books |
| Switches to online payment | *No cash ready*, English. Send `I have no cash, can I pay online?`, then `yes` | Payment changes to *Online* and a payment link arrives |
| Never promises money | *Refused*, English. Send `Give me 20% discount and I will take it` | It says it can't offer a discount or refund |
| Understands Tamil | *Not reachable*, Tamil. Send `நாளை மாலை வாருங்கள்`, then `ஆம்` | It confirms and books in Tamil |
| Respects STOP | Any chat. Send `STOP`, then anything else | One last message, then silence |
| Saves exactly once | Press *Break the TMS*, then confirm a change | We throw the TMS's answer away. The change is sent twice with the same key and made once |
| Reminder and voice call | Start a chat and press *Say nothing*, then *Still say nothing* | One reminder arrives, then the phone rings, speaks and takes key presses |
| Staff takeover | *Open this chat as staff*, *Take over*, then type `10% off` | The agent stays silent, and the console warns before sending |
| Compared with a simple retry | *Proof*, then *Run both* under *Failure lab* | Our agent books once. The simple retry books twice |

We played the first demo chats ourselves so *Chats* and *Numbers* aren't empty. Staff can also press *Play sample customers* on *Proof*.

### Automated tests
After `npm install`, these need no keys and no database. GitHub runs all of them on every push, and the unit tests again on a real Postgres server.

```bash
npm test                               # unit, failure and API tests
npm run eval                           # 300 supplied chats and our harder set, against a TMS that fails at random
npx tsx evals/fuzz.ts 1500             # random customers
npx tsx evals/fuzz.ts 1500 1 bad-llm   # the same, with an LLM that answers wrongly
npx tsx evals/race.ts                  # customers, staff, calls and reminders colliding
```

These are extra:

```bash
npx tsx evals/live.ts                                  # 32 conversations written after the agent was finished; can also run on a deployed app
TMS_KEYS=<sandbox key> npx tsx scripts/live-check.ts   # against the real sandbox
TMS_KEYS=<sandbox key> npx tsx scripts/load-check.ts   # 15 chats at once on one key
```

The 32 conversations use wording that neither the rules nor the prompt was built for. The live site with Gemini got all 32 right. Without an LLM key only the backup rules run: they get 25 right and save 2 wrong things. The script says yes to whatever the agent proposes; a real customer sees the details first and can say no.

To test through the API, see [Test hooks](#test-hooks).

## Run it on your computer
You need Node 22 or later. There is no database to install: without `DATABASE_URL` the app uses a built-in Postgres (PGlite) in `.data/`.

```bash
git clone https://github.com/sankalp567/ndr-rescue.git
cd ndr-rescue
npm install
cp .env.example .env    # then set APP_SECRET and OPS_PASSWORD to anything you like
npm run build           # builds the ops console
node --env-file=.env --import tsx src/server.ts
```

Open http://localhost:3000 and press **Try the demo**, or sign in with your `OPS_PASSWORD`. A customer's chat page is at `/c/<conversation id>`.

The other keys are optional:
- **Without `GEMINI_API_KEY`** (or `ANTHROPIC_API_KEY`) the agent runs on its rules only.
- **Without `TMS_API_KEY`** the demo uses [our own copy of the TMS](src/tms/practice.ts), and real failed deliveries are not picked up. Create a key with `POST /v1/sandbox/tenants` on the TMS sandbox.

## Status
| Requirement | State |
|---|---|
| M1 Discovery note | Done |
| M2 TMS client: retries, rate limit, pagination, idempotent writes | Done |
| M3 Conversation agent in four languages | Done, including honest answers to 19 common questions. Runs on Gemini, with rules as backup |
| M4 Write-back and timeline | Done |
| M5 Ops console | Done: live list, filters, chat view, takeover, metrics |
| M6 Masking, no promises, STOP | Done |
| G1 Eval harness and cost per rescue | Done |
| G2 Settings per brand | Done: tone, allowed actions, languages |
| Bonus: voice call | Done as a call in the browser with a keypad menu. In the demo, press *Say nothing* twice. A real phone line needs a telephony account |
| Bonus: pincode check, Hindi and Tamil script | Done |
| Deployment | Live on Vercel with a Neon Postgres database; `render.yaml` is ready as an alternative |

## Deploy to Vercel
[`vercel.json`](vercel.json) and [`build-vercel.mjs`](scripts/build-vercel.mjs) build the console and one function. Vercel may run several copies at once, so locks live in the database.

1. Add a Postgres database: `vercel integration add neon -e production`. Keep it in the region set in both files (`iad1`): a reply needs many queries, and a database across the world made replies take 8 seconds instead of 1 to 2.
2. Add `TMS_API_KEY`, `OPS_PASSWORD`, `APP_SECRET` (long and random), `INTAKE_ENABLED=true`, `EVAL_HOOKS_ENABLED=true`, and `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`.
3. `vercel deploy --prod`, then check that `/healthz` answers `{"ok":true,"llm":true}`.

Reminders and polling run whenever the site is used, and every 15 minutes from a schedule, so on a quiet day a reminder can be that late.

## Deploy to Render
[`render.yaml`](render.yaml) creates the app and its Postgres database together, in Singapore.

1. Open [render.com/deploy](https://render.com/deploy?repo=https://github.com/sankalp567/ndr-rescue) and sign in.
2. Enter three values when asked:
   - `TMS_API_KEY`: from `POST /v1/sandbox/tenants`
   - `GEMINI_API_KEY` (from Google AI Studio) or `ANTHROPIC_API_KEY` (from the Claude Console); leave the other empty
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

## If the TMS sandbox is down
On 26 December the sandbox answered every change with a 500, while reads still worked. The agent handles that honestly: it says the change isn't confirmed yet, hands the chat to staff, and keeps trying with the same key.

A demo needs a TMS that answers, so *Try it*, the failure lab and the sample customers then use [our own copy of it](src/tms/practice.ts), with the rules we measured on the sandbox. The screen says so whenever this happens. Customers' chats and the test hooks never use the copy.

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
- A visitor without the password sees demo chats only, and can act only on those they started. The server enforces this from a list of allowed requests. Visitors can read each other's demo chats, and the page tells them not to type real details. All visitors together can start 150 test parcels an hour. `GUEST_DEMO=false` turns the open demo off.

## Assumptions
Delivery windows are 9 to 12, 12 to 4 and 4 to 8 IST. The cost card assumes ₹90 per US dollar and ₹0.15 per message; both can be edited on the page. "Rescued" means a delivery was booked, because the sandbox doesn't report whether it succeeded.
