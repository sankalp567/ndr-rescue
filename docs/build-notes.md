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
| Fresh, messier chats scored only 48 of 64 on their first run | Writing new tests to break the agent | General rules for typos, SMS spelling, self-correction, time ranges and "as soon as possible" ([`text.ts`](../src/agent/text.ts), [`rules.ts`](../src/agent/rules.ts)) |
| The new typo repair changed "Tuesday" to "Thursday" | The held-out set | Correct words are never touched, and near-ties are left alone |
| "Quit texting me" wasn't treated as STOP | A third set of new chats | Added, with tests for look-alikes |
| The voice call was silent at first | Using it in a browser | Browsers load voices late, so the first sentence now waits for them |
| "Will I be charged if I return it?" started a return, and "nobody came" got no apology | Reading whole conversations instead of only checking the TMS | 19 common questions have approved answers ([`topics.ts`](../src/agent/topics.ts)), and new tests check the replies themselves |
| "Is this a scam?" was treated as abuse and closed the chat | Same reading | A question gets an answer; only plain abuse closes a chat |

**How good is it on wording it has never seen?** With rules only, 75% on the first new set and 86% on the second, after fixes. On 40 new ways of asking a question, it recognised 25 on the first run (63%), before we widened the rules. An unrecognised question is now admitted ("I don't have an answer to that") rather than guessed at. The scores near 100% are on chats we have already worked on. The LLM is there to close that gap.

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
- 300 supplied chats and 211 harder ones, scored on the final TMS record rather than the wording
- tests that lose TMS responses, crash mid-write and send two "yes" messages at once
- the full suite on GitHub for every push, on the built-in database and a real Postgres server
- real runs on the TMS sandbox, and using each screen in a browser

## Code tour
1. [`routes/eval.ts`](../src/routes/eval.ts): a message arrives.
2. [`engine.ts`](../src/engine.ts): runs one message at a time per chat.
3. [`agent/rules.ts`](../src/agent/rules.ts) and [`agent/llm.ts`](../src/agent/llm.ts): what did they mean?
4. [`agent/policy.ts`](../src/agent/policy.ts): what happens next?
5. [`tms/writes.ts`](../src/tms/writes.ts): save, send, retry, check.
6. [`call.ts`](../src/call.ts): the keypad call, using the same steps.
7. [`agent/templates.ts`](../src/agent/templates.ts): every sentence a customer can receive.
