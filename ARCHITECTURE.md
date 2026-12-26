# Architecture

NDR Rescue is one TypeScript service with one Postgres database. It messages a customer whose delivery failed, agrees a fix, and writes it to Dellivery's TMS exactly once.

Three rules shape everything:

1. **The LLM reads; code decides.** The LLM turns a masked message into structured data. It never writes to a customer and never calls the TMS.
2. **Save before you send.** Every change to a parcel is a row in our database before it is a request to the TMS.
3. **Never say "booked" on trust.** The customer hears it only after the TMS shows the change.

## The parts

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  TMS -- "webhook: fast, can miss some" --> Intake
  TMS -- "sweep: slow, finds all" --> Intake
  Intake --> Engine
  Customer([Customer chat or call]) <--> Engine
  Hooks([Contest test hooks]) <--> Engine
  Console([Ops console]) <--> Engine
  Engine --> Readers["Readers: rules + LLM"]
  Readers --> Policy["Policy: what happens next"]
  Policy --> Queue["Write queue"]
  Queue -- "same key on every retry" --> TMS
  Engine <--> DB[(Postgres)]
  Queue <--> DB
```

| Part | Job | Code |
|---|---|---|
| Intake | Learns about failed deliveries. Contacts each customer once, however often the event arrives | [`intake.ts`](src/intake.ts) |
| Engine | Handles one message at a time per chat, and connects the other parts | [`engine.ts`](src/engine.ts) |
| Readers | What did they mean? Rules always run. The LLM adds understanding when the text is safe to send | [`rules.ts`](src/agent/rules.ts), [`llm.ts`](src/agent/llm.ts), [`mask.ts`](src/agent/mask.ts) |
| Policy | What happens next? A plain function with no database, network or clock, so every rule can be tested directly | [`policy.ts`](src/agent/policy.ts) |
| Templates | Every sentence a customer can receive, in four languages | [`templates.ts`](src/agent/templates.ts), [`topics.ts`](src/agent/topics.ts) |
| Write queue | Saves, sends, retries and checks each change | [`writes.ts`](src/tms/writes.ts) |
| TMS client | Rate limit, timeouts, pagination. Sorts every answer into *ok*, *rejected*, *unknown* or *limited* | [`client.ts`](src/tms/client.ts) |
| Jobs | The reminder, the handover to staff, unfinished writes | [`jobs.ts`](src/jobs.ts), [`tick.ts`](src/tick.ts) |
| Ops console | List, filters, chat, takeover, numbers, brand settings | [`routes/ops.ts`](src/routes/ops.ts), [`console/`](console/src) |

## One message, start to finish

A customer writes *"kal shaam ko bhejna"* (send it tomorrow evening).

1. The engine takes the lock for this chat and saves the message.
2. Rules read it. STOP is decided here and never waits for the LLM.
3. If the text can't contain an address, names and numbers are masked and the LLM reads it too. If the LLM is slow, wrong or over budget, the rules' reading is used.
4. The policy works out the exact date, checks it, and asks in the same language whether tomorrow, 4 to 8pm, is correct. Nothing is written yet.
5. The customer says *"haan"*. A yes counts only because our last message asked for one.
6. The decision and its writes are saved in one transaction, each with its own idempotency key.
7. The queue sends the write, checks the answer, and only then does the customer hear that it is booked.

Each step adds a row to the timeline, which is what the console's **Why** panel shows.

## How a write happens exactly once

The TMS sometimes makes a change and loses its response. It also accepts two bookings if they use different keys. So:

| Danger | Protection |
|---|---|
| Response lost, so we send again | Same saved key on every retry; the TMS applies it once |
| App crashes after sending | The row and its key are already saved; a job continues with the same key |
| Two "yes" messages at once | One message at a time per chat, and a unique index allows one open decision per parcel |
| Two copies of the app pick up the same write | A 90-second lease on the decision |
| TMS answers 200 but did nothing (it does this if a key is reused) | We compare the returned parcel with what we asked for |
| Still no clear answer | We read the parcel itself, then tell the customer it isn't confirmed and keep trying in the background |

## When something fails

| Failure | What the customer sees | What the system does |
|---|---|---|
| TMS loses a response | Nothing unusual | Retries with the same key |
| TMS is down | "Not confirmed yet", after about 20 seconds | Flags the chat for staff, keeps retrying, tells the customer once it is done |
| TMS rate limit | A slower reply | Queues calls: writes first, then customers, then background work |
| LLM is down, slow or over its daily budget | A reply from the rules | Logs the reason, never the message |
| Webhook is missed | A later first message | The sweep finds it |
| Our app restarts | Nothing | All state is in Postgres |

## Data

| Table | Holds |
|---|---|
| `ndrs` | Failed deliveries received, one row per NDR |
| `conversations`, `messages` | Chats, with the agent's state as JSON |
| `decisions`, `tms_writes` | What was agreed, and each request to the TMS with its key, attempts and response |
| `events` | The timeline: received, understood, confirmed, retried, taken over |
| `opt_outs` | Phone numbers we must never message, stored as a hash |
| `llm_calls` | Masked prompt, output, tokens and cost of each call |
| `calls`, `brand_configs`, `tenants`, `locks` | Voice calls, brand settings, encrypted TMS keys, locks |

Locks are rows with an expiry, not database session locks, because Vercel runs several copies of the app behind a connection pooler.

## Safety

- **Personal data:** a message that may hold an address never goes to the LLM; our own parser reads it. Names, phone numbers and pincodes are masked in the rest. Known limit: an unfamiliar name could still pass the mask.
- **Promises:** customers only receive approved sentences, so the agent can't offer a refund. Staff get a warning if they type one.
- **STOP:** works in any state, including during a takeover or an unfinished write. We block the number on our side first, then tell the TMS.

**Who can do what**

| | Customers' chats | Demo chats | Brand settings |
|---|---|---|---|
| Staff, with the password | Everything | Everything | Change |
| Visitor, no password | Nothing | Read all, act only on their own | Read |

The server enforces this from a list of allowed requests. Anything not on the list is refused.

## Deployment

| | Vercel (live) | Render or any server |
|---|---|---|
| Entry point | [`vercel.ts`](src/vercel.ts) | [`server.ts`](src/server.ts) |
| Background jobs | After any request, and every 15 minutes | Every 5 seconds |
| Database | Neon Postgres, same region as the app | Postgres, or the built-in one |

Each push runs the types, tests and evals on GitHub, and a push to `main` deploys.

## Tracing a wrong booking

If a customer says "I never asked for Tuesday", open the chat and read **Why** and **Timeline** in this order:

1. **What they wrote**, and whether rules or the LLM read it.
2. **What we asked back.** The date was in our question, and they said yes to it.
3. **What we sent**: the action, key and number of attempts.
4. **What the TMS recorded.** If it differs from what we sent, the fault is after us.

That separates a misread message, a customer's change of mind and a TMS fault. Staff can take over and rebook at once, and the misread message becomes a new eval case.

## Choices and their cost

| Choice | Why | What we gave up |
|---|---|---|
| Fixed templates, not LLM-written replies | Legal forbids promises, and every sentence can be reviewed | Replies are less chatty |
| Always confirm before writing | A wrong booking costs more than one extra message | One more message per rescue |
| Postgres as the queue | The decision and its write are saved together; one system to run | Not built for thousands of writes a second. The TMS allows 30 calls a minute, so that is the real limit |
| Checking every write | A 200 from this TMS isn't proof | Slightly more code |
| Polling as well as webhooks | Webhooks drop events | Uses part of the rate limit |
| A call with a keypad, no speech recognition | No voice data leaves the device, and it can't mishear an address | Less natural than talking |

## What comes next

1. A real WhatsApp Business account behind the same engine.
2. Courier delivery results, so we can measure successful re-attempts and RTO, not just bookings.
3. A higher TMS rate limit, or a bulk endpoint: a chat needs 3 or 4 calls, so 30 a minute covers roughly 8 to 10 chats.
4. Personal logins for staff instead of one shared password.
