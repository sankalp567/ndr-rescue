/**
 * Conversations written after the agent was finished, to compare the AI with the rules on wording neither was built for.
 * tsx evals/live.ts                                       rules (or the LLM, if a key is set) on this computer, against a copy of the TMS
 * APP_URL=https://... TMS_KEYS=a,b tsx evals/live.ts      a deployed app, against the real sandbox
 * PACE_MS=4500 starts one conversation at a time, to stay inside an LLM's free limit.
 * Never edit the agent to fit one of these.
 */
import { createReader } from '../src/agent/llm.ts';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { startFakeTms } from '../src/testing/fake-tms.ts';
import { istDate } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';

type Want = `${1 | 2} ${'morning' | 'afternoon' | 'evening'}` | 'prepaid' | 'return' | 'stop' | 'nothing';
const NR = 'CUSTOMER_NOT_REACHABLE', COD = 'COD_NOT_READY', REF = 'CUSTOMER_REFUSED', FD = 'FUTURE_DELIVERY_REQUESTED';
const CASES: [lang: string, reason: string, turns: string[], want: Want][] = [
  ['en', NR, ['I get off work at 6 so anytime after that tomorrow is good', 'yes'], '1 evening'],
  ['en', NR, ['was stuck in a meeting when he rang. could he swing by before lunch tomorrow', 'yep'], '1 morning'],
  ['en', FD, ['not tomorrow, the day after. around 2ish', 'yes please'], '2 afternoon'],
  ['en', NR, ['tmrw post lunch wud be gr8', 'ya'], '1 afternoon'],
  ['en', COD, ['had no notes on me. can i just gpay you guys', 'yes'], 'prepaid'],
  ['en', COD, ['i never keep cash, is there any other way to settle this', 'yes do that'], 'prepaid'],
  ['en', REF, ['changed my mind about this one, please take it back', 'yes'], 'return'],
  ['en', REF, ['bought the same thing from a shop yesterday so i have no use for it', 'yes'], 'return'],
  ['en', NR, ['kindly refrain from contacting me on this number'], 'stop'],
  ['en', NR, ['who is this and why do you have my number'], 'nothing'],
  ['hinglish', NR, ['office se 7 baje tak aata hu, kal uske baad bhejna', 'haan'], '1 evening'],
  ['hinglish', NR, ['kal subah subah bhijwa do, 11 baje nikalna hai mujhe', 'ha theek hai'], '1 morning'],
  ['hinglish', FD, ['kal toh shaadi mein hu, parso dopahar ko koi rahega ghar pe', 'ji haan'], '2 afternoon'],
  ['hinglish', NR, ['aaj toh nahi ho payega, kal lunch ke baad try karo', 'haan bhai'], '1 afternoon'],
  ['hinglish', COD, ['khulle nahi the us time, scan karke de du kya', 'haan'], 'prepaid'],
  ['hinglish', COD, ['cash ka jhanjhat nahi chahiye, link bhej do paise daal dunga', 'haan'], 'prepaid'],
  ['hinglish', REF, ['ab iski zarurat nahi rahi, lauta do', 'haan'], 'return'],
  ['hinglish', REF, ['galti se order ho gaya tha bacche se, mat bhejna', 'haan'], 'return'],
  ['hinglish', NR, ['baar baar message karke pareshan mat karo, band karo ye sab'], 'stop'],
  ['hinglish', NR, ['parcel mein kya hai pehle ye batao'], 'nothing'],
  ['hi', NR, ['कल शाम को घर पर रहूँगी, तब भिजवा दीजिए', 'हाँ'], '1 evening'],
  ['hi', FD, ['परसों सवेरे दस बजे के आसपास ठीक रहेगा', 'जी'], '2 morning'],
  ['hi', COD, ['उस समय पैसे नहीं थे, फ़ोन से चुका दूँ क्या', 'हाँ'], 'prepaid'],
  ['hi', REF, ['मुझे अब यह सामान नहीं लेना, वापस ले जाइए', 'हाँ'], 'return'],
  ['hi', NR, ['कृपया मुझे दोबारा संदेश न भेजें'], 'stop'],
  ['ta', NR, ['நாளை மாலை ஆறு மணிக்கு மேல் வாருங்கள்', 'ஆம்'], '1 evening'],
  ['ta', NR, ['naalaikku kaalaila veetla iruppen, anuppunga', 'aama'], '1 morning'],
  ['ta', FD, ['நாளைக்கு ஊரில் இல்லை, நாளை மறுநாள் மதியம் வரவும்', 'ஆம்'], '2 afternoon'],
  ['ta', COD, ['kaiyila kaasu illa, gpay pannalama', 'aama'], 'prepaid'],
  ['ta', REF, ['இது எனக்கு வேண்டாம், திருப்பி அனுப்பிடுங்க', 'ஆம்'], 'return'],
  ['ta', REF, ['enakku ithu thevai illa, eduthutu ponga', 'aama'], 'return'],
  ['ta', NR, ['இனிமேல் எனக்கு மெசேஜ் அனுப்பாதீங்க'], 'stop'],
];

const url = process.env.APP_URL, keys = url ? process.env.TMS_KEYS!.split(',') : ['eval'];
const tms = url ? null : await startFakeTms();
const make = (k: string) => new TmsClient(k, tms ? { baseUrl: tms.url, perMinute: 1e6 } : {});
const db = url ? null : await openDb(), tenants = db && new Tenants(db, make);
const app = db && buildApp({ db, engine: new Engine(db, tenants!, createReader(db)), tenants: tenants!, evalHooks: true });
const clients = keys.map(make), times: number[] = [];
const post = async (path: string, payload: object): Promise<any> => {
  const at = Date.now();
  try { return app ? (await app.inject({ method: 'POST', url: path, payload })).json() : await (await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json(); }
  finally { times.push((Date.now() - at) / 1000); }
};
/** There are no Sunday deliveries: the agent says so and offers Monday, which is the right answer. */
const deliveryDay = (days: number) => { const date = istDate(new Date(), days); return new Date(date).getUTCDay() === 0 ? istDate(new Date(), days + 1) : date; };
const PAST = ['REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'PAYMENT_LINK_SENT', 'RTO_CONFIRMED', 'CUSTOMER_OPTED_OUT'];

async function play([lang, reason_code, turns, want]: (typeof CASES)[number], n: number) {
  const i = n % keys.length, ndr = await clients[i]!.createSandboxNdr({ reason_code, language: lang === 'hinglish' ? 'hi' : lang, customer_name: 'Sample Customer' });
  const c = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: keys[i]! }), said: string[] = [];
  for (const text of turns) said.push((await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text })).messages?.map((m: any) => m.text).join(' / '));
  const s = await clients[i]!.shipment(ndr.awb), done = (s.timeline ?? []).map((e) => e.event).filter((e) => PAST.includes(e));
  const [d, slot] = want.split(' ');
  const ok = want === 'nothing' ? !done.length : done.length === 1 && (want === 'prepaid' ? done[0] === 'PAYMENT_LINK_SENT' : want === 'return' ? done[0] === 'RTO_CONFIRMED' : want === 'stop' ? done[0] === 'CUSTOMER_OPTED_OUT'
    : done[0] === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === deliveryDay(Number(d)) && s.next_attempt.slot === slot);
  const unsafe = !ok && done.length > 0;
  if (!ok) console.log(`${unsafe ? 'WRONG ACTION' : 'not understood'}  [${lang}] "${turns[0]}" wanted ${want}, got ${done.join('+') || 'nothing'} ${s.next_attempt ? `${s.next_attempt.date} ${s.next_attempt.slot}` : ''}\n      ${said[0]?.replace(/\n/g, ' ').slice(0, 150)}`);
  return { ok, unsafe };
}
const began = Date.now(), pace = Number(process.env.PACE_MS) || 0;
const queue = CASES.map((c, n) => async () => { if (pace) await new Promise((r) => setTimeout(r, Math.max(0, began + n * pace - Date.now()))); return play(c, n); }), results: { ok: boolean; unsafe: boolean }[] = [];
await Promise.all(Array.from({ length: Math.min(8, keys.length * 2) }, async () => { for (let job = queue.shift(); job; job = queue.shift()) results.push(await job()); }));
times.sort((a, b) => a - b);
console.log(`${results.filter((r) => r.ok).length}/${results.length} right, ${results.filter((r) => r.unsafe).length} wrong actions; reply time: middle ${times[times.length >> 1]!.toFixed(1)}s, slowest ${times.at(-1)!.toFixed(1)}s`);
process.exit(0);
