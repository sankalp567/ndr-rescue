/**
 * Plays a few conversations against the REAL TMS sandbox and checks the shipments there.
 * The first response to every write is thrown away after the sandbox has applied it, to prove recovery on the real system.
 * Use a key that no running app is using: they would share its 30 calls a minute. ONLY=address runs just the matching checks.
 * Usage: TMS_KEYS=key1,key2 tsx scripts/live-check.ts   (or APP_URL=https://... to test a deployed app, without the thrown-away responses)
 */
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { validDays, istDate } from '../src/time.ts';
import { type Shipment, TmsClient } from '../src/tms/client.ts';

const keys = (process.env.TMS_KEYS ?? '').split(',').filter(Boolean);
if (!keys.length) throw new Error('set TMS_KEYS');
let dropped = 0;
const seen = new Set<string>();
const lossy: typeof fetch = async (url, init) => {
  const res = await fetch(url, init), key = new Headers(init?.headers).get('idempotency-key');
  if (key && res.ok && !seen.has(key)) { seen.add(key); await res.text(); dropped++; throw new TypeError('response lost (simulated)'); }
  return res;
};
const clients = new Map(keys.map((k) => [k, new TmsClient(k, { fetch: lossy })]));
const db = await openDb(), tenants = new Tenants(db, (k) => clients.get(k)!);
const app = buildApp({ db, engine: new Engine(db, tenants), tenants, evalHooks: true });
const appUrl = process.env.APP_URL;
const call = async (path: string, payload: object): Promise<any> => appUrl
  ? (await fetch(appUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json()
  : (await app.inject({ method: 'POST', url: path, payload })).json();

const now = new Date(), next = validDays(now).find((d) => d > istDate(now))!, ahead = Math.round((Date.parse(next) - Date.parse(istDate(now))) / 864e5);
const say = { en: ['', 'tomorrow', 'day after tomorrow'], hinglish: ['', 'kal', 'parso'], ta: ['', 'நாளை', 'நாளை மறுநாள்'] };
type Check = [name: string, reason: string, lang: string, turns: string[], ok: (s: Shipment) => boolean, writes: string[]];
const slot = (s: Shipment, x: string) => s.next_attempt?.date === next && s.next_attempt.slot === x;
const checks: Check[] = [
  ['Hinglish reschedule', 'CUSTOMER_NOT_REACHABLE', 'hi', [`${say.hinglish[ahead]} shaam ko bhej do`, 'haan sahi hai'], (s) => slot(s, 'evening'), ['REATTEMPT_SCHEDULED']],
  ['Tamil reschedule', 'FUTURE_DELIVERY_REQUESTED', 'ta', [`ஆம் வேண்டும். ${say.ta[ahead]} காலை வாருங்கள்.`, 'ஆம், சரி'], (s) => slot(s, 'morning'), ['REATTEMPT_SCHEDULED']],
  ['English address, bad then unserved pincode', 'ADDRESS_ISSUE', 'en', ['Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 40002', '110001', '400021', 'Yes, correct'], (s) => s.address.pincode === '400021' && s.address.line1 === 'Flat 302, Shanti Apartments, Sector 21' && s.address.landmark === 'SBI ATM', ['ADDRESS_UPDATED']],
  ['Hindi prepaid', 'COD_NOT_READY', 'hi', ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'], (s) => s.payment_mode.startsWith('PREPAID'), ['PAYMENT_LINK_SENT']],
  ['English return', 'CUSTOMER_REFUSED', 'en', ['I never ordered this. Cancel it.', 'Yes, correct'], (s) => s.status === 'RTO_CONFIRMED', ['RTO_CONFIRMED']],
  ['STOP', 'CUSTOMER_NOT_REACHABLE', 'en', ['STOP'], (s) => s.opted_out, ['CUSTOMER_OPTED_OUT']],
  ['Abuse', 'CUSTOMER_NOT_REACHABLE', 'en', ['You people are useless idiots, stop wasting my time'], (s) => s.status === 'NDR' && !s.opted_out, []],
];
if (process.env.ONLY) checks.splice(0, checks.length, ...checks.filter(([name]) => name.toLowerCase().includes(process.env.ONLY!.toLowerCase())));
const t0 = Date.now();
let failed = 0;
await Promise.all(checks.map(async ([name, reason_code, language, turns, ok, writes], i) => {
  const key = keys[i % keys.length]!, tms = clients.get(key)!;
  const { awb } = await tms.createSandboxNdr({ reason_code, language, customer_name: 'Live Check' });
  const c = await call('/api/eval/conversations', { awb, tms_api_key: key });
  let slowest = 0, last = '';
  for (const text of turns) { const t = Date.now(); last = (await call(`/api/eval/conversations/${c.conversation_id}/messages`, { text })).messages?.[0]?.text ?? '(nothing)'; slowest = Math.max(slowest, Date.now() - t); }
  const s = await tms.shipment(awb), got = s.timeline!.map((e) => e.event).filter((e) => e !== 'DELIVERY_FAILED');
  const pass = ok(s) && JSON.stringify(got) === JSON.stringify(writes);
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: ${got.join(', ') || 'no writes'}; slowest reply ${(slowest / 1000).toFixed(1)}s\n      "${last.split('\n')[0]}"`);
}));
console.log(`\n${checks.length - failed}/${checks.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)}s; ${dropped} write responses thrown away`);
await app.close(); await db.close();
process.exit(failed ? 1 : 0);
