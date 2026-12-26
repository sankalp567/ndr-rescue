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
| 15 chats at once on one TMS key: none booked in time | A load test on the real sandbox | Skip calls we don't need, remember pincodes, and wait for writes to finish: now 15 of 15 |
| A "yes" meant for something else could confirm an older booking or return | Random customers with an LLM that answers wrongly | A yes counts only if our last message asked for it ([`policy.ts`](../src/agent/policy.ts)) |
| Replies took 5 to 9 seconds on the live site | Timing the first deployment | The database was in the US and the app in Singapore, and one reply needs many queries. The app now runs beside the database: 1 to 2 seconds |
| Gemini sometimes answers "busy" | The live site's logs | One quick retry, then the rules take over |
| 16 of 51 ways of saying STOP were missed, then 16 of 30 new ones | A test only for STOP | It looks for meaning instead of phrases ([`optout.ts`](../src/agent/optout.ts)): 29 of 30 on the next new set. If someone only sounds fed up, the reply also tells them how to stop |
| On the last day the sandbox refused every change, so our own demo couldn't start | Checking the live site before submitting | Demos move to our own copy of the TMS and say so ([`practice.ts`](../src/tms/practice.ts)). Real chats keep trying in the background |
| In that outage, a customer waited 83 seconds to hear "not confirmed yet" | Same check | Eight failures in a row count as an outage: the customer now hears it in 23 seconds ([`writes.ts`](../src/tms/writes.ts)) |
| Nobody could see the agent, or the ops console, without a password | Same check, then the contest page: the link "must work without you" | An open demo of the whole console, limited to demo chats by the server ([`ops.ts`](../src/routes/ops.ts)) |
| Listing demo chats exposed their ids, and an id was enough to type as that customer | Reading the code while writing [the architecture document](../ARCHITECTURE.md) | Only the visitor who started a demo chat can write in it ([`chat.ts`](../src/routes/chat.ts)) |

**How good is it on wording it has never seen?** With rules only, 75% on the first new set, then 140 of 160 (88%) across six more, always counted on the first run. It has stayed there for three rounds, so more rules won't help much. The LLM is there to close that gap. On 32 more conversations, written after the agent was finished ([`live.ts`](../evals/live.ts)), rules alone got 25 right and booked 2 wrong things. The live site with Gemini got 32 right and nothing wrong, on the real sandbox. When the same 32 were sent all at once, Gemini's free limit (about 15 calls a minute) sent 14 messages back to the rules and the score was 29, still with nothing wrong. We wrote these conversations ourselves, so real customers will score lower. On 40 new ways of asking a question it recognised 25 at first; an unrecognised question is now admitted ("I don't have an answer to that") rather than guessed at. A misread message still can't book anything on its own, because the customer sees the details and has to say yes.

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
- 300 supplied chats and 335 harder ones, scored on the final TMS record rather than the wording
- tests that lose TMS responses, crash mid-write and send two "yes" messages at once
- thousands of random conversations, including with an LLM that answers wrongly on purpose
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
