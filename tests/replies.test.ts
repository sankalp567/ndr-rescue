import { afterAll, beforeAll, expect, test } from 'vitest';
import { FOR_STAFF, ONLY_ASKING, TOPICS } from '../src/agent/topics.ts';
import { newState } from '../src/agent/policy.ts';
import { quickReplies } from '../src/agent/quick.ts';
import { readRules } from '../src/agent/rules.ts';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { TmsClient } from '../src/tms/client.ts';
import { testDb } from './db.ts';

/** These check what customers read, not only what the TMS records. */
let db: Db, tms: FakeTms, app: ReturnType<typeof buildApp>;
const now = () => new Date('2026-12-21T10:00:00+05:30');
beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms({ now })]);
  const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 10_000 }));
  app = buildApp({ db, engine: new Engine(db, tenants, null, now), tenants, evalHooks: true });
});
afterAll(async () => { await app.close(); await tms.close(); await db.close(); });
async function talk(reason_code: string, language: string, turns: string[]) {
  const { awb } = tms.addNdr({ reason_code, language });
  const post = async (url: string, payload: object) => (await app.inject({ method: 'POST', url, payload })).json();
  const c = await post('/api/eval/conversations', { awb, tms_api_key: 'k' }), replies: string[] = [];
  for (const text of turns) replies.push((await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text })).messages.map((m: any) => m.text).join('\n'));
  const [row] = await db.q(`select needs_ops, ops_reason, status from conversations where id = $1`, [c.conversation_id]);
  return { replies, ship: tms.shipments.get(awb)!, row: row!, events: await db.q(`select kind, detail from events where conversation_id = $1`, [c.conversation_id]) };
}

const ASKED: Record<(typeof TOPICS)[number], string[]> = {
  complaint: ['nobody came, I was home all day', 'ghar pe hi tha, koi nahi aaya', 'कोई नहीं आया', 'யாரும் வரவில்லை'],
  charge: ['will I be charged if I return it?', 'wapas karne par charge lagega?', 'क्या पैसे कटेंगे', 'கட்டணம் வருமா'],
  safe: ['is it safe to pay online?', 'how do I know this is real', 'क्या यह सुरक्षित है', 'இது பாதுகாப்பானதா'],
  price: ['the price was wrong', 'it showed 299 on the website', 'कीमत गलत है', 'விலை தவறு'],
  forgot: ["I don't remember ordering this", 'mujhe yaad nahi hai', 'मुझे याद नहीं है', 'எனக்கு ஞாபகம் இல்லை'],
  pickup: ['can I collect it from your office', 'office se le lu kya', 'मैं ऑफिस से ले लूं', 'ஆபீஸ்ல வாங்கிக்கலாமா'],
  neighbour: ['give it to my neighbour', 'padosi ko de do', 'पड़ोसी को दे दो', 'பக்கத்து வீட்டுல கொடுங்க'],
  open_box: ['is it open box delivery', 'khol kar dekh sakta hu?', 'खोलकर देख सकता हूं', 'திறந்து பார்க்கலாமா'],
  call_first: ['please call before coming', 'aane se pehle call karna', 'आने से पहले कॉल करना', 'வரும் முன் கால் பண்ணுங்க'],
  link_problem: ['the link is not working', 'link kaam nahi kar raha', 'लिंक काम नहीं कर रहा', 'லிங்க் வேலை செய்யவில்லை'],
  pay_at_door: ['can I pay by card at the door?', 'delivery ke time upi chalega?', 'डिलीवरी के समय यूपीआई', 'டெலிவரி நேரத்தில் UPI'],
  part_pay: ['can I pay half now', 'aadha abhi de du?', 'आधा अभी दे दूं', 'பாதி இப்போ தரலாமா'],
  address_on_file: ['what address do you have?', 'kaunsa address hai', 'कौन सा पता है', 'எந்த முகவரி இருக்கு'],
  order_number: ['what is my order number', 'order number kya hai', 'ऑर्डर नंबर क्या है', 'ஆர்டர் எண் என்ன'],
  late_hours: ['can you come at 9 pm', 'raat 10 aa sakte ho', 'रात 9 बजे', 'இரவு 9 மணிக்கு'],
  hold: ['can you hold it?', 'agle hafte lena hai', 'अगले हफ्ते', 'அடுத்த வாரம்'],
  same_address: ['same address', 'address sahi hai', 'पता सही है', 'முகவரி சரிதான்'],
  new_address: ['my address has changed', 'address badal gaya hai', 'पता बदल गया है', 'முகவரி மாறிவிட்டது'],
  no_cash: ["I don't have cash", 'cash nahi hai', 'नकद नहीं है', 'பணம் இல்லை'],
};
test('every question is recognised in all four languages', () => {
  const wrong = Object.entries(ASKED).flatMap(([topic, list]) => list.map((s) => [topic, s, readRules(s).topic]).filter(([t, , got]) => t !== got));
  expect(wrong).toEqual([]);
});
test('asking about something never starts a write or a confirmation', async () => {
  for (const topic of ONLY_ASKING) for (const [i, text] of ASKED[topic].entries()) {
    const t = await talk('CUSTOMER_REFUSED', ['en', 'en', 'hi', 'ta'][i]!, [text, i > 1 ? (i === 2 ? 'हाँ' : 'ஆம்') : 'yes']);
    expect(t.ship.timeline.map((e) => e.event), `${topic}: ${text}`).toEqual(['DELIVERY_FAILED']);
  }
});
test('if we say our team has been told, the chat really is in their queue', async () => {
  for (const topic of FOR_STAFF.filter((t) => t !== 'hold')) {
    const t = await talk('CUSTOMER_NOT_REACHABLE', 'en', [ASKED[topic][0]!]);
    expect(t.replies[0], topic).toMatch(/team/);
    expect(t.row, topic).toMatchObject({ needs_ops: true, ops_reason: `asked_${topic}`, status: 'active' });
  }
});
test('a complaint gets an apology, a real record, and a different answer the second time', async () => {
  const t = await talk('CUSTOMER_NOT_REACHABLE', 'en', ['your guy never came', 'I was home all day', 'tomorrow evening', 'yes']);
  expect(t.replies[0]).toMatch(/sorry.*record/s);
  expect(t.replies[1]).toMatch(/sorry/);
  expect(t.replies[1]).not.toContain('record');
  expect(t.events.filter((e) => e.kind === 'customer_said').map((e) => e.detail.topic)).toEqual(['complaint', 'complaint']);
  expect(t.ship.next_attempt).toEqual({ date: '2026-12-22', slot: 'evening' });
});
test('the list of dates is shown once, not every turn, and no reply is repeated word for word', async () => {
  const t = await talk('CUSTOMER_NOT_REACHABLE', 'en', ['hello', 'who are you?', 'what is in it', 'is it safe', 'asdf qwer', 'zxcv bnm']);
  expect(t.replies.filter((r) => r.includes('•'))).toHaveLength(1);
  expect(new Set(t.replies).size).toBe(t.replies.length);
});
test('the address on file is only partly shown', async () => {
  const t = await talk('ADDRESS_ISSUE', 'en', ['what address do you have?', 'its correct', 'tomorrow morning', 'yes']);
  expect(t.replies[0]).toContain('400013');
  expect(t.replies.join()).not.toContain('Civil Lines');
  expect(t.ship.next_attempt).toEqual({ date: '2026-12-22', slot: 'morning' });
});
test('a question we cannot answer is admitted, not called unclear, and changes nothing', async () => {
  for (const [lang, q] of [['en', 'does the box have a warranty card?'], ['hi', 'क्या इसमें वारंटी है?'], ['ta', 'இதுக்கு வாரண்டி எப்படி?']] as const) {
    const t = await talk('CUSTOMER_NOT_REACHABLE', lang, [q]);
    expect(t.replies[0]).toMatch(/don't have an answer|जवाब मेरे पास नहीं|பதில் என்னிடம் இல்லை/);
    expect(t.ship.timeline).toHaveLength(1);
  }
});
test('"is this a scam?" is answered, while plain abuse still closes the chat', async () => {
  const asked = await talk('CUSTOMER_NOT_REACHABLE', 'en', ['is this a scam?']);
  expect(asked.replies[0]).toMatch(/tracking number.*never ask for an OTP/s);
  expect(asked.row.status).toBe('active');
  expect((await talk('CUSTOMER_NOT_REACHABLE', 'en', ['you useless idiots'])).row.status).toBe('closed');
});
test('a customer who needs longer is offered a way out, not the same reply again', async () => {
  const t = await talk('FUTURE_DELIVERY_REQUESTED', 'en', ['can you hold it?', 'keep it till next month', 'ok return it', 'yes']);
  expect(t.replies[0]).toContain('latest day');
  expect(t.replies[1]).toMatch(/told our team/);
  expect(t.row.needs_ops).toBe(true);
  expect(t.ship.status).toBe('RTO_CONFIRMED');
});
test('someone who sounds fed up is always told how to stop, even if we are not sure', async () => {
  for (const [lang, text] of [['en', 'so annoying, you people keep sending things'], ['en', 'stop wasting my time'], ['hinglish', 'Pagal ho kya, baar baar message kyun'], ['hi', 'तुम लोग बेकार हो, परेशान मत करो।'], ['ta', 'நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்.']] as const) {
    const t = await talk('CUSTOMER_NOT_REACHABLE', lang === 'hinglish' ? 'hi' : lang, [text]);
    expect(t.replies[0], text).toContain('STOP');
    expect(t.ship.opted_out).toBe(false);
    expect((await talk('CUSTOMER_NOT_REACHABLE', 'en', [text, 'STOP'])).ship.opted_out).toBe(true);
  }
});
test('small replies are understood in context', async () => {
  const city = await talk('ADDRESS_ISSUE', 'en', ['12 MG Road', 'Pune', '411021', 'yes']);
  expect(city.replies[1]).not.toMatch(/didn't understand/);
  expect(city.ship.address).toMatchObject({ line1: '12 MG Road', city: 'Pune', pincode: '411021' });
  expect((await talk('COD_NOT_READY', 'ta', ['பணம் இல்லை'])).replies[0]).not.toContain('புரியவில்லை');
  const where = await talk('CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening', 'yes', 'where is my parcel now?']);
  expect(where.replies[2]).toMatch(/^Your delivery is booked/);
});
test('every quick-reply button is understood as what it says', () => {
  const at = new Date('2026-12-21T10:00:00+05:30');
  for (const lang of ['en', 'hinglish', 'hi', 'ta'] as const) {
    const s = (x: object) => ({ ...newState('CUSTOMER_NOT_REACHABLE'), ...x });
    const has = (text: string) => readRules(text).intents;
    const [yes, change] = quickReplies(s({ pending: { kind: 'rto', reason: 'not_wanted' }, asked: true }), lang, at);
    expect(has(yes!), yes).toContain('confirm'); expect(has(change!), change).toContain('deny'); expect(has(change!), change).not.toContain('confirm');
    const [morning, evening, person] = quickReplies(s({ asking: 'when' }), lang, at);
    expect([readRules(morning!).day, readRules(morning!).slot, readRules(evening!).slot]).toEqual([{ kind: 'offset', days: 1 }, 'morning', 'evening']);
    expect(has(person!), person).toContain('human');
    const [again, back] = quickReplies(s({ asking: 'choice' }), lang, at);
    expect(has(again!), again).toContain('want'); expect(has(back!), back).toContain('cancel');
    expect(has(quickReplies(s({ asking: 'payment' }), lang, at)[0]!)).toContain('prepaid');
  }
});
test('a bare "yes" does not switch the chat to English, but a real English sentence does', async () => {
  const { replies } = await talk('CUSTOMER_NOT_REACHABLE', 'hi', ['kal shaam ko bhej do', 'yes']);
  expect(replies[0]).toContain('Toh delivery kal');
  expect(replies[1]).toContain('Book ho gaya');
  expect((await talk('CUSTOMER_NOT_REACHABLE', 'hi', ['please deliver it tomorrow evening', 'yes'])).replies[1]).toContain('Booked');
  expect((await talk('CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening', 'haan'])).replies[1]).toContain('Book ho gaya');
});
