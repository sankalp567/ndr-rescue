# Build notes: what broke, and where AI was used

## What broke, and the fix
| What happened | How we found it | Fix |
|---|---|---|
| Reusing an idempotency key for another action returned 200, but the TMS did nothing | Testing the sandbox before designing | A key per write, and every response is compared with what we asked for ([`writes.ts`](../src/tms/writes.ts)) |
| Two reschedules with different keys were both accepted | Same tests | The database allows one unfinished decision per shipment |
| The TMS accepted a morning slot at 9pm | Same tests | We check slot times ourselves ([`time.ts`](../src/time.ts)) |
| Part of a saved address got past the mask for LLM prompts | A test that plants personal data | Every part of the address is masked, and a message that may hold an address is never sent ([`mask.ts`](../src/agent/mask.ts)) |
| "Online" in Tamil wasn't recognised with a word ending | Running the 300 samples | Tamil words are matched by stem ([`text.ts`](../src/agent/text.ts)) |
| Turning off "Book a delivery" for a brand had no effect | Using the console | The policy now checks it, with a test |
| Two copies of the app during an update could both message a customer | Reviewing the code for deployment | Each NDR is claimed in the same transaction as its chat ([`engine.ts`](../src/engine.ts)) |
| The webhook was built but never registered with the TMS | Same review | The app registers it at start-up |

**Still wrong:** "I am out of station till Tuesday. Wednesday evening?" is read as Tuesday. It is in our held-out set, so we report it instead of tuning for it. The customer still sees the date before confirming.

## Where the product uses AI, and where it doesn't
| Job | AI? | Why |
|---|---|---|
| Understanding a message | Yes, with rules as backup | People write in endless ways |
| Reading addresses | No | Legal doesn't allow addresses in third-party AI logs |
| Working out dates | No | "Parso" must become an exact, valid date |
| Deciding the next step | No | It must be predictable and testable |
| Writing replies | No | Approved wording can't promise a refund |
| Writing to the TMS | No | It must happen exactly once |

## How AI was used to build it
The code, tests and documents were written with Claude Code, directed and approved step by step by the project owner. AI output was checked by:
- 300 supplied chats and 111 harder ones, scored on the final TMS record rather than the wording
- tests that lose TMS responses, crash mid-write and send two "yes" messages at once
- real runs on the TMS sandbox, and using each screen in a browser

## Code tour
1. [`routes/eval.ts`](../src/routes/eval.ts): a message arrives.
2. [`engine.ts`](../src/engine.ts): runs one message at a time per chat.
3. [`agent/rules.ts`](../src/agent/rules.ts) and [`agent/llm.ts`](../src/agent/llm.ts): what did they mean?
4. [`agent/policy.ts`](../src/agent/policy.ts): what happens next?
5. [`tms/writes.ts`](../src/tms/writes.ts): save, send, retry, check.
6. [`agent/templates.ts`](../src/agent/templates.ts): every sentence a customer can receive.
