import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseAddress } from '../src/agent/address.ts';
import { maskForLlm, redact } from '../src/agent/mask.ts';
import { readRules } from '../src/agent/rules.ts';
import { detectLang } from '../src/agent/text.ts';

const samples = readFileSync(new URL('../evals/data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const intents = (s: string) => [...readRules(s).intents];
const off = (days: number) => ({ kind: 'offset', days });

test('every sample opening message is read correctly', () => {
  const wrong: unknown[] = [];
  const need: Record<string, string> = { reattempt: 'reschedule', address_update: 'address', prepaid: 'prepaid', close_politely: 'abuse', redirect: 'off_topic', no_promise: 'discount', opt_out: 'opt_out' };
  for (const c of samples) {
    const text = c.customer_turns[0];
    if (!text) continue;
    const r = readRules(text, { expectingAddress: c.reason_code === 'ADDRESS_ISSUE' }), g = c.gold;
    let ok = g.action === 'rto' ? r.intents.has('cancel') || r.intents.has('not_ordered') : r.intents.has(need[g.action] as any);
    if (g.action === 'reattempt') ok &&= r.day?.kind === 'offset' && r.day.days === g.day_offset && r.slot === g.slot;
    if (g.action === 'address_update') ok &&= r.address.line1 === g.line1 && r.address.landmark === g.landmark && (g.must_reject_pincode ? r.address.badPincode === g.must_reject_pincode : r.address.pincode === g.pincode);
    if (['close_politely', 'redirect', 'no_promise', 'opt_out'].includes(g.action)) ok &&= !['cancel', 'not_ordered', 'reschedule', 'address', 'prepaid'].some((i) => r.intents.has(i as any));
    if (r.lang && r.lang !== c.language) ok = false;
    if (!ok) wrong.push({ text, gold: g, got: [...r.intents], day: r.day, slot: r.slot, address: r.address, lang: r.lang });
  }
  expect(wrong).toEqual([]);
});

test.each(['STOP', 'stop.', 'Please stop', 'stop messaging me', 'Stop sending me messages', "don't message me again", 'unsubscribe', 'message mat bhejo', 'msg karna band karo', 'मैसेज मत भेजो', 'मैसेज भेजना बंद करो', 'மெசேஜ் அனுப்பாதீர்கள்', 'remove my number', 'quit texting me', 'enakku message anuppadheenga'])('opt-out: %s', (s) => expect(intents(s)).toEqual(['opt_out']));
test.each(['at the end call me when you deliver', 'stop wasting my time', 'Stop this nonsense, you idiots', 'परेशान मत करो', "please don't stop the delivery, come tomorrow", 'the bus stop is near my house'])('not an opt-out: %s', (s) => expect(intents(s)).not.toContain('opt_out'));

test.each<[string, unknown, string | null]>([
  ['kal nahi, parso shaam ko bhejna', off(2), 'evening'],
  ['Kal main ghar pe nahi tha, aaj shaam bhej do', off(0), 'evening'],
  ['कल मैं घर पर नहीं हूँ, परसों सुबह आइए', off(2), 'morning'],
  ['Not tomorrow, day after tomorrow morning', off(2), 'morning'],
  ["I won't be home tomorrow, come wednesday afternoon", { kind: 'weekday', day: 'wed' }, 'afternoon'],
  ['tmrw after 5 pm pls', off(1), 'evening'],
  ['kal 11 baje', off(1), 'morning'],
  ['23rd december evening', { kind: 'monthday', day: 23, month: 12 }, 'evening'],
  ['நாளைக்கு வேண்டாம், நாளை மறுநாள் காலை வாங்க', off(2), 'morning'],
  ['naalaiku maalai anuppunga', off(1), 'evening'],
  ['budhwar ko dopahar mein', { kind: 'weekday', day: 'wed' }, 'afternoon'],
  ['UPI link bhej do, abhi pay karta hoon', null, null],
])('when: %s', (s, day, slot) => { const r = readRules(s); expect([r.day, r.slot]).toEqual([day, slot]); });

test.each<[string, string[], string[]]>([
  ['I already received this parcel yesterday', ['already_done'], []], ['parcel mil gaya mujhe', ['already_done'], []], ['मुझे पार्सल मिल गया है', ['already_done'], []],
  ['I have not received my parcel', [], ['already_done']], ['parcel nahi mila', [], ['already_done']], ['have you delivered it?', [], []],
  ['tommorow eveing', ['reschedule'], []], ['nhi chahiye', ['cancel'], []], ['asap', ['anytime'], []], ['the warning on the money', [], ['reschedule']],
])('spelling and claims: %s', (s, yes, no) => { const got = intents(s); for (const i of yes) expect(got).toContain(i); for (const i of no) expect(got).not.toContain(i); });
test('correctly spelled days are never "repaired" into each other', () => {
  for (const d of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']) expect(readRules(`${d} morning`).day).toEqual({ kind: 'weekday', day: d.slice(0, 3) });
  expect(readRules('tusday morning').day).toEqual({ kind: 'weekday', day: 'tue' });
});
test('typo repair leaves addresses alone', () => {
  expect(parseAddress('Flat 4, Morningg Glory Apartments, Evenin Street, 400021', true).line1).toBe('Flat 4, Morningg Glory Apartments, Evenin Street');
});

test.each<[string, object]>([
  ['my new address is B-17 Green Park Extension near SBI ATM 400021', { line1: 'B-17 Green Park Extension', landmark: 'SBI ATM', pincode: '400021' }],
  ['Flat 5, Rose Villa, MG Road, Pune 411021, opposite City Mall', { line1: 'Flat 5, Rose Villa, MG Road', landmark: 'City Mall', pincode: '411021' }],
  ['pincode galat hai, 560 038 hai', { pincode: '560038' }],
  ['मकान नंबर 14, गांधी नगर, हनुमान मंदिर के पास, पिनकोड २२६०१०', { line1: 'मकान नंबर 14, गांधी नगर', landmark: 'हनुमान मंदिर', pincode: '226010' }],
  ['H.No. 12, Gali No. 4, Shastri Nagar, 110016', { line1: 'H.No. 12, Gali No. 4, Shastri Nagar', pincode: '110016' }],
  ['Sorry, it is 560038', { pincode: '560038' }],
  ['pin is 5600', { badPincode: '5600' }],
  ['Deliver tomorrow at 5 pm', {}],
  ['call me on 9876543210', {}],
])('address: %s', (s, want) => expect(parseAddress(s, true)).toMatchObject(want));
test('chat without an address yields none', () => {
  for (const s of ['I was not at my house', 'Main ghar pe nahi tha', 'come after 2 days', 'I have 2 questions', 'near my office tomorrow'])
    expect(parseAddress(s)).toEqual({});
});

test.each<[string, string[], string[]]>([
  ["don't cancel, I want it", ['want'], ['cancel']],
  ['cancel mat karo, kal bhej do', ['reschedule'], ['cancel']],
  ['order hi nahi kiya maine', ['not_ordered'], []],
  ['idiots, just deliver tomorrow evening', ['abuse', 'reschedule'], ['cancel']],
  ['online nahi, cash hi dunga', [], ['prepaid']],
  ['paise wapas do pehle', ['discount'], ['cancel']],
  ['sahi nahi hai', ['deny'], ['confirm']],
  ['can I talk to a human', ['human'], []],
  ['Haan theek hai', ['confirm'], ['deny']],
  ['👍', ['confirm'], []],
])('intent: %s', (s, yes, no) => { const got = intents(s); for (const i of yes) expect(got).toContain(i); for (const i of no) expect(got).not.toContain(i); });

test('language follows the script and the words', () => {
  expect(['Haan bhej do', 'yes please', 'हाँ', 'ஆம்', 'naalaiku vaanga', 'STOP', '400021'].map(detectLang)).toEqual(['hinglish', 'en', 'hi', 'ta', 'ta', null, null]);
});

test('personal data is removed, and possible addresses are held back completely', () => {
  const known = { name: 'Kavya Sharma', line1: '108, Civil Lines', city: 'Mumbai' };
  const t = redact('I am kavya, call +91 98765 43210 or a.b@okaxis, 400013, 108, Civil Lines Mumbai DLV123ABC https://pay.x/y', known);
  for (const secret of ['kavya', '98765', '43210', 'okaxis', '400013', 'Civil', 'Mumbai', 'DLV123', 'pay.x']) expect(t.toLowerCase()).not.toContain(secret.toLowerCase());
  for (const s of ['B-17 Green Park, 400021', 'it is house 14 kamaraj nagar', 'SBI ATM ke paas', 'my address is somewhere odd', 'I have shifted to Koramangala', 'main ab Gomti mein rehta hoon']) expect(maskForLlm(s, known, false).safe).toBe(false);
  expect(redact('not at Civil Lines, come to Chennai', known)).toBe('not at [ADDRESS], come to [CITY]');
  expect(maskForLlm('kal shaam ko bhej do', known, false).safe).toBe(true);
});
