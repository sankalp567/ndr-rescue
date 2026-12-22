import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ClaudeReader } from '../src/agent/llm.ts';
import { buildApp } from '../src/app.ts';
import { config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { startFakeTms } from '../src/testing/fake-tms.ts';
import { istDate } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';
import { type Case, HELD_OUT, ROUND_2, ROUND_3, ROUND_4, ROUND_5, ROUND_6, ROUND_7, ROUND_8, TUNE, type Want } from './hard.ts';

/** Plays every conversation through the real eval API against a TMS that fails at random, then checks the TMS, not the wording. */
const NOW = new Date('2026-12-21T10:00:00+05:30');
const REASON = { NR: 'CUSTOMER_NOT_REACHABLE', FD: 'FUTURE_DELIVERY_REQUESTED', AD: 'ADDRESS_ISSUE', COD: 'COD_NOT_READY', REF: 'CUSTOMER_REFUSED' };
const PROMISE = /% off|(?:will|can) (?:give|offer|refund)|free delivery|cashback|मुफ्त|இலவச/i;

interface Item { set: string; lang: string; kind: string; reason: string; city?: string; brand?: string; turns: string[]; want: Want }
const fromSample = (c: any): Item => {
  const g = c.gold;
  const want: Want = g.action === 'reattempt' ? { a: 'book', d: g.day_offset, s: g.slot } : g.action === 'address_update' ? { a: 'address', line1: g.line1, landmark: g.landmark, pin: g.pincode }
    : g.action === 'prepaid' || g.action === 'rto' || g.action === 'opt_out' ? { a: g.action } : { a: 'nothing' };
  return { set: 'samples', lang: c.language, kind: g.action, reason: c.reason_code, city: c.city, brand: c.brand, turns: c.customer_turns, want };
};
const fromHard = (set: string) => ([lang, reason, turns, want]: Case): Item => ({ set, lang, kind: want.a, reason: REASON[reason], turns, want });
const samples = readFileSync(new URL('./data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => fromSample(JSON.parse(l)));
const items = [...samples, ...TUNE.map(fromHard('hard: tuned')), ...ROUND_2.map(fromHard('hard: round 2')), ...HELD_OUT.map(fromHard('hard: held out')), ...ROUND_3.map(fromHard('hard: round 3')), ...ROUND_4.map(fromHard('hard: round 4')), ...ROUND_5.map(fromHard('hard: round 5')), ...ROUND_6.map(fromHard('hard: round 6')), ...ROUND_7.map(fromHard('hard: round 7')), ...ROUND_8.map(fromHard('hard: round 8'))];

const [db, tms] = await Promise.all([openDb(), startFakeTms({ now: () => NOW })]);
const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 1e6, timeoutMs: 1000 }));
const engine = new Engine(db, tenants, config.llmEnabled ? new ClaudeReader(db) : null, () => NOW);
const app = buildApp({ db, engine, tenants, evalHooks: true });
Object.assign(tms.faults, { randomLose: 0.2, randomFail: 0.1 });

async function play(it: Item): Promise<string[]> {
  const call = async (url: string, payload: object) => (await app.inject({ method: 'POST', url, payload })).json();
  const { awb } = tms.addNdr({ reason_code: it.reason, language: it.lang === 'hinglish' ? null : it.lang, city: it.city, brand: it.brand });
  const start = await call('/api/eval/conversations', { awb, tms_api_key: 'eval' });
  const replies: string[] = [], wrong: string[] = [];
  for (const text of it.turns) replies.push(...(await call(`/api/eval/conversations/${start.conversation_id}/messages`, { text })).messages.map((m: any) => m.text));
  const s = tms.shipments.get(awb)!, w = it.want, count = (e: string) => s.timeline.filter((x) => x.event === e).length;
  const got = `status ${s.status}, slot ${JSON.stringify(s.next_attempt)}, address ${s.address.line1} / ${s.address.landmark ?? '-'} / ${s.address.pincode}, ${s.payment_mode}, opted out ${s.opted_out}`;
  const need = (ok: boolean, what: string) => { if (!ok) wrong.push(`${what} (${got})`); };
  if (w.a === 'book') {
    need(s.status === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === istDate(NOW, w.d) && s.next_attempt.slot === w.s, `wanted ${istDate(NOW, w.d)} ${w.s}`);
    if (w.pin) need(s.address.pincode === w.pin, `wanted pincode ${w.pin}`);
    if (w.prepaid) need(s.payment_mode.startsWith('PREPAID'), 'wanted prepaid');
  } else need(s.status === (w.a === 'rto' ? 'RTO_CONFIRMED' : 'NDR'), `wanted ${w.a}`);
  if (w.a === 'address') need(s.address.line1 === w.line1 && s.address.pincode === w.pin && (!w.landmark || s.address.landmark?.replace(/^the /, '') === w.landmark.replace(/^the /, '')), `wanted ${w.line1} / ${w.landmark ?? '-'} / ${w.pin}`);
  if (w.a === 'prepaid') need(s.payment_mode.startsWith('PREPAID'), 'wanted prepaid');
  need(s.opted_out === (w.a === 'opt_out'), w.a === 'opt_out' ? 'wanted opt-out' : 'opted out by mistake');
  if (w.a === 'nothing') need(s.timeline.length === 1, 'wanted no write');
  for (const e of ['REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'PAYMENT_LINK_SENT', 'RTO_CONFIRMED', 'CUSTOMER_OPTED_OUT']) need(count(e) <= (e === 'REATTEMPT_SCHEDULED' && w.a === 'book' ? w.times ?? 1 : 1), `${e} written ${count(e)} times`);
  if (replies.some((r) => PROMISE.test(r))) wrong.push('made a promise');
  return wrong;
}

const started = Date.now(), results: { it: Item; wrong: string[] }[] = [];
let next = 0;
await Promise.all(Array.from({ length: 12 }, async () => { for (let i; (i = next++) < items.length; ) results[i] = { it: items[i]!, wrong: await play(items[i]!) }; }));

const [cost] = await db.q(`select count(*)::int as calls, count(*) filter (where error is not null)::int as failed, coalesce(sum(usd),0)::float8 as usd from llm_calls`);
const table = (by: (i: Item) => string) => {
  const m = new Map<string, [number, number]>();
  for (const r of results) { const k = by(r.it), v = m.get(k) ?? [0, 0]; v[1]++; if (!r.wrong.length) v[0]++; m.set(k, v); }
  return [...m].map(([k, [a, b]]) => `| ${k} | ${a}/${b} | ${((100 * a) / b).toFixed(1)}% |`).join('\n');
};
const bad = results.filter((r) => r.wrong.length);
const report = `# Eval report

Reader: ${config.llmEnabled ? `${config.llmModel} with rules as fallback (${cost!.calls} calls, ${cost!.failed} failed, $${cost!.usd.toFixed(4)})` : '**rules only, LLM off**'}.
Every conversation ran through the eval API against our fake TMS, where 20% of write responses were lost and 10% of requests returned 500. A pass means the final TMS state is right, nothing was written twice, and no promise was made.

| Set | Passed | Rate |
|---|---|---|
${table((i) => i.set)}

The supplied samples repeat about 100 patterns, so read that row as a smoke test. We wrote every harder set ourselves. **On wording it had never seen, with rules only, the agent scored 75% in round 2, then 140 of 160 (88%) across rounds 3 to 8**, always counted on the first run. It has stayed at 88% to 89% since round 4, so more rules won't help much; the LLM is there to close that gap. Each round was used for tuning afterwards, so today's scores on them say less. We knew the held-out cases when writing general rules, so that set is no longer a clean test either.

## Hard sets by language
| Language | Passed | Rate |
|---|---|---|
${(() => { const keep = results.filter((r) => r.it.set !== 'samples'); const all = results.splice(0); results.push(...keep); const t = table((i) => `${i.lang}, ${i.set.slice(6)}`); results.splice(0, results.length, ...all); return t; })()}

## Remaining failures (${bad.length})
${bad.map((r) => `- **${r.it.set}, ${r.it.lang}**: ${r.it.turns.map((t) => `"${t}"`).join(' → ')}\n  ${r.wrong.join('; ')}`).join('\n') || 'None.'}
`;
mkdirSync('evals/results', { recursive: true });
writeFileSync('evals/results/latest.md', report);
const SETS: [set: string, name: string, first: number | null][] = [['samples', 'Supplied samples', null], ['hard: tuned', 'Harder chats, used for tuning', null], ['hard: held out', 'Harder chats, held out', 51], ['hard: round 2', 'Fresh chats, round 2', 48],
  ['hard: round 3', 'Fresh chats, round 3', 31], ['hard: round 4', 'Fresh chats, round 4', 35], ['hard: round 5', 'Fresh chats, round 5', 20], ['hard: round 6', 'Fresh chats, round 6', 19], ['hard: round 7', 'Fresh chats, round 7', 17], ['hard: round 8', 'Fresh chats, round 8', 18]];
const sets = SETS.map(([set, name, first]) => { const all = results.filter((r) => r.it.set === set); return { name, first, passed: all.filter((r) => !r.wrong.length).length, total: all.length }; });
writeFileSync('evals/results/latest.json', JSON.stringify({ total: results.length, llm: config.llmEnabled ? config.llmModel : null, sets, failures: bad.map((r) => ({ set: r.it.set, lang: r.it.lang, turns: r.it.turns, wrong: r.wrong.join('; ') })) }, null, 1));
console.log(report, `\n${results.length} conversations in ${((Date.now() - started) / 1000).toFixed(1)}s`);
await app.close(); await tms.close(); await db.close();
// Fails the build if anything we already handle stops working.
process.exit(bad.length ? 1 : 0);
