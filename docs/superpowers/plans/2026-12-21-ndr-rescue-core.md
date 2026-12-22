# NDR Rescue core (day 1 and 2) implementation plan

> **For agentic workers:** execute inline with superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** a tested backend that runs NDR conversations in four languages and writes outcomes to the TMS exactly once.

**Architecture:** one Node service. A reader (rules, plus an LLM on masked text) produces a `Reading`; a pure policy turns it into replies and writes; a durable queue performs the writes.

**Tech stack:** TypeScript, Fastify, Postgres (`pg`; PGlite for local work and tests), Zod, `@anthropic-ai/sdk`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-ndr-rescue-design.md`. The ops console and the four edge items get their own plan.

## Global constraints

- Dates: today to 3 days ahead in IST, no Sundays, slot not started. Slots `morning` 9-12, `afternoon` 12-16, `evening` 16-20.
- One idempotency key per write; retries reuse it. Under 30 TMS calls a minute per key.
- No name, phone, address, pincode or payment link in LLM prompts or logs.
- Only template text reaches customers. No refund, discount or free-delivery promises.
- Every outcome except opt-out needs a confirmation first.
- Nothing is committed, pushed or deployed without the project owner's say-so.

## Review focus

1. "Yes" sent twice at once: one booking. (Task 2, Task 5)
2. "kal nahi, parso" and "kal ghar pe nahi tha": the rejected or past day is not booked. (Task 3)
3. "Yes but evening": reconfirm, don't write the old slot. (Task 4)
4. A yes that arrives after the slot started: offer a new slot. (Task 4)
5. STOP while a confirmation is pending: opt out, book nothing. (Task 4)

## Tasks

### Task 1: database, time rules, fake TMS
**Files:** `src/config.ts`, `src/db.ts`, `src/time.ts`, `src/testing/fake-tms.ts`, `tests/time.test.ts`
**Produces:** `openDb(url?): Promise<Db>`, `Db.q(sql, params)`, `Db.tx(fn)`; `resolveDay(ref, now)`, `slotProblem(date, slot, now)`, `nextOptions(now)`; `startFakeTms(): {url, faults, state}`
- [ ] Tests: IST midnight rollover, Sunday, slot already started, 4 days ahead
- [ ] Fake TMS copies every rule in spec section 2, with `lose`, `hang`, `fail` and `limit` faults

### Task 2: TMS client and write queue
**Files:** `src/tms/client.ts`, `src/tms/writes.ts`, `tests/writes.test.ts`
**Consumes:** Task 1. **Produces:** `TmsClient.{listNdrs, findNdr, shipment, pincode, write}`; `openDecision(db, {...writes})`, `runDecision(id, deadline)`
- [ ] Tests: lost response, hang, 500 burst, 429, silent replay, restart mid-write, two runners at once. Each ends with exactly one timeline entry

### Task 3: reading a message
**Files:** `src/agent/{types,lang,address,mask,rules,llm}.ts`, `tests/reading.test.ts`
**Produces:** `readRules(text, ctx): Reading`, `parseAddress(text, expecting): AddressParts`, `maskText(text, known): {text, unsafe}`, `readLlm(masked, ctx): Promise<Reading | null>`
- [ ] Tests: all sample phrasings; stop versus abuse; negated and past days; addresses; planted personal data never reaches a prompt

### Task 4: policy and templates
**Files:** `src/agent/{policy,templates}.ts`, `tests/policy.test.ts`
**Produces:** `decide(state, reading, ctx): {state, replies, writes, flag}`, `say(key, lang, vars)`
- [ ] Tests: each row of the table in spec section 5; template scan for promises; every key exists in all four languages

### Task 5: engine, eval API, chat, intake, reminders
**Files:** `src/{engine,intake,jobs,server}.ts`, `src/routes/{eval,chat}.ts`, `tests/api.test.ts`
- [ ] Tests: eval API contract, lost response end to end, STOP then silence, one reminder then ops, dropped webhook found by the sweep

### Task 6: proof and docs
**Files:** `evals/{run,hard}.ts`, `docs/discovery.md`, `README.md`
- [ ] 300 samples and 100+ harder cases against the fake TMS with faults on; small run on the real sandbox
