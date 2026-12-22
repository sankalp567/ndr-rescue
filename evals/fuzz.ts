/**
 * Random customers, random times, a failing TMS. No expected answers, only rules that must never break.
 * Usage: tsx evals/fuzz.ts [conversations] [seed]
 */
import { readFileSync } from 'node:fs';
import { readRules } from '../src/agent/rules.ts';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { startFakeTms } from '../src/testing/fake-tms.ts';
import { slotProblem, type Slot } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';
import { HELD_OUT, ROUND_2, ROUND_3, TUNE } from './hard.ts';

const COUNT = Number(process.argv[2] ?? 1500);
let seed = Number(process.argv[3] ?? Date.now() % 1e9);
console.log(`seed ${seed}`);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;

const samples = readFileSync(new URL('./data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').flatMap((l) => JSON.parse(l).customer_turns as string[]);
const phrases = [...new Set([...samples, ...[...TUNE, ...ROUND_2, ...ROUND_3, ...HELD_OUT].flatMap(([, , t]) => t)])];
const odd = ['', ' ', '?', '...', '👍', '😡😡', '1', '0', '12345678901234567890', 'null', 'undefined', '{{name}}', '<script>alert(1)</script>', "'; drop table messages; --", '\u0000\u0007', 'a'.repeat(3500), 'हाँ no ஆம் yes', '$1', '31st february', '99:99 pm', 'yes no yes no', 'pincode', 'STOP the delivery', 'ok 400021', '2 3 4 5 6', '\n\n\n', 'नहीं', 'இல்லை', '५६००३८'];
const YES = ['yes', 'haan', 'हाँ', 'ஆம்', 'Yes, correct'];
const message = () => { const r = rnd(); return r < 0.25 ? pick(YES) : r < 0.85 ? pick(phrases) : r < 0.93 ? `${pick(phrases)} ${pick(phrases)}` : pick(odd); };

/** Each conversation has its own clock; the fake TMS follows the one that is speaking, so conversations run one after another. */
let clock = new Date();
const now = () => clock;
const [db, tms] = await Promise.all([openDb(), startFakeTms({ now })]);
const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 1e7, timeoutMs: 800, readBackMs: 300 }));
const app = buildApp({ db, engine: new Engine(db, tenants, null, now), tenants, evalHooks: true });
const PROMISE = /% off|(?:will|can) (?:give|offer|refund)|free delivery|cashback|मुफ्त|இலவச/i;
const broken = new Map<string, string[]>();
const started = Date.now();
let done = 0;

for (; done < COUNT && Date.now() - started < 55_000; done++) {
  clock = new Date(Date.UTC(2026, 11, 20 + Math.floor(rnd() * 14), Math.floor(rnd() * 24), Math.floor(rnd() * 60)));
  Object.assign(tms.faults, done % 3 ? { randomLose: 0, randomFail: 0 } : { randomLose: 0.15, randomFail: 0.08 });
  const { awb } = tms.addNdr({ reason_code: pick(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'COD_NOT_READY', 'CUSTOMER_REFUSED']), language: pick(['en', 'hi', 'ta', 'hinglish', null]) });
  const ship = tms.shipments.get(awb)!, log: string[] = [clock.toISOString()];
  const fail = (rule: string) => { const list = broken.get(rule) ?? []; if (list.length < 4) list.push(log.slice(-5).join(' | ').slice(0, 420)); broken.set(rule, list); };
  const post = async (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
  const c = (await post('/api/eval/conversations', { awb, tms_api_key: 'fuzz' })).json();
  let stopped = false, last = '';
  for (let turn = 0, n = 2 + Math.floor(rnd() * 8); turn < n; turn++) {
    if (rnd() < 0.15) clock = new Date(clock.getTime() + Math.floor(rnd() * 20) * 3600_000);
    const text = message(), before = ship.timeline.length;
    log.push(`C: ${text.slice(0, 80)}`);
    const res = await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text });
    if (res.statusCode !== 200) { fail(`answered ${res.statusCode}`); break; }
    const replies: string[] = res.json().messages.map((m: any) => m.text), added = ship.timeline.slice(before), said = replies.join('\n');
    log.push(`A: ${said.slice(0, 110).replaceAll('\n', ' / ')}`);
    const r = readRules(text);
    if (stopped && (replies.length || added.length)) fail('spoke or wrote after STOP');
    if (!stopped && !replies.length) fail('no reply');
    if (/undefined|null|NaN|\[object/.test(said.replace(/"[^"]*"/g, ''))) fail('broken text in reply');
    if (PROMISE.test(said)) fail('promised money');
    const events = added.map((e) => e.event);
    for (const e of new Set(events)) if (events.filter((x) => x === e).length > 1) fail(`${e} written twice in one turn`);
    for (const e of added.filter((e) => e.event !== 'CUSTOMER_OPTED_OUT')) {
      if (!/YES|HAAN|हाँ लिखें|ஆம் என்று/.test(last)) fail('wrote without asking first');
      if (!r.intents.has('confirm') && !r.intents.has('cancel') && !r.intents.has('not_ordered') && !r.intents.has('no_landmark')) fail('wrote without a yes');
      if (e.event === 'REATTEMPT_SCHEDULED') { const [date, slot] = e.detail.split(' '); if (slotProblem(date!, slot as Slot, clock)) fail('booked an impossible slot'); if (!last.includes(String(Number(date!.slice(8))))) fail('booked a date it did not confirm'); }
      if (e.event === 'ADDRESS_UPDATED' && !last.includes(ship.address.pincode)) fail('saved an address it did not confirm');
    }
    if (r.intents.has('opt_out')) { if (!ship.opted_out && !stopped) fail('ignored STOP'); stopped = true; }
    else if (ship.opted_out && !stopped) { fail('opted out by mistake'); stopped = true; }
    if (/Booked\.|Book ho gaya|बुक हो गया|பதிவு செய்யப்பட்டது/.test(said) && ship.status !== 'REATTEMPT_SCHEDULED') fail('said booked, but it is not');
    if (replies.length && said === last && said.length > 60) fail('repeated itself word for word');
    if (said) last = said;
  }
}
console.log(`${done} random conversations in ${((Date.now() - started) / 1000).toFixed(0)}s`);
for (const [rule, examples] of broken) console.log(`\n✕ ${rule}\n${examples.map((e) => `   ${e}`).join('\n')}`);
if (!broken.size) console.log('no rule was broken');
await app.close(); await tms.close(); await db.close();
process.exit([...broken.keys()].some((k) => k !== 'repeated itself word for word') ? 1 : 0);
