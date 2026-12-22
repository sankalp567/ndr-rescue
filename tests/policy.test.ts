import { expect, test } from 'vitest';
import { type Ctx, decide, expectingAddress, newState, type State } from '../src/agent/policy.ts';
import { readRules } from '../src/agent/rules.ts';
import { TEMPLATES } from '../src/agent/templates.ts';
import { LANGS } from '../src/agent/types.ts';
import type { Shipment } from '../src/tms/client.ts';
import { validDays } from '../src/time.ts';

const at = (ist: string) => new Date(`${ist}+05:30`);
const MON = at('2026-12-21T10:00:00'), SERVED = ['400021', '560038'];
const ship = (o: Partial<Shipment> = {}): Shipment => ({ awb: 'A', status: 'NDR', payment_mode: 'COD', address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, next_attempt: null, opted_out: false, ...o });

/** Plays a conversation through the rules and the policy; writes are assumed to succeed. */
function chat(reason: string, turns: (string | Date)[], shipment = ship(), allowed = ['reattempt', 'address', 'prepaid', 'rto']) {
  let state: State = newState(reason), now = MON;
  const writes: any[] = [], keys: string[][] = [];
  let ops: string | undefined, status: string | undefined;
  for (const turn of turns) {
    if (turn instanceof Date) { now = turn; continue; }
    const r = readRules(turn, { expectingAddress: expectingAddress(state, 'typed') });
    const c: Ctx = { now, reason, shipment, allowed, pincodeServed: r.address.pincode ? SERVED.includes(r.address.pincode) : undefined };
    const out = decide(state, r, c);
    state = out.state; ops = out.ops ?? ops; status = out.status ?? status;
    keys.push(out.say.map((l) => l.key));
    for (const w of out.writes) {
      writes.push([w.action, w.payload]);
      if (w.action === 'reattempt') Object.assign(shipment, { status: 'REATTEMPT_SCHEDULED', next_attempt: w.payload });
      if (w.action === 'rto') shipment.status = 'RTO_CONFIRMED';
      if (w.action === 'prepaid') shipment.payment_mode = 'PREPAID_PENDING';
      if (w.action === 'address') shipment.address = w.payload as any;
    }
  }
  return { writes, keys, ops, status, state };
}
const book = (date: string, slot: string) => ['reattempt', { date, slot }];

test('nothing is written before the customer confirms', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening']).writes).toEqual([]);
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'yes']).writes).toEqual([book('2026-12-22', 'evening')]);
});
test('"yes but evening" asks again instead of booking the old slot', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow morning', 'yes but evening']).writes).toEqual([]);
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow morning', 'yes but evening', 'haan']).writes).toEqual([book('2026-12-22', 'evening')]);
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow morning', 'yes tomorrow morning']).writes).toEqual([book('2026-12-22', 'morning')]);
});
test('missing day or slot is asked for, once each', () => {
  const a = chat('CUSTOMER_NOT_REACHABLE', ['haan chahiye', 'kal', 'shaam', 'haan']);
  expect(a.keys.slice(0, 3)).toEqual([['ask_when'], ['ask_slot'], ['confirm_reattempt', 'reply_yes']]);
  expect(a.writes).toEqual([book('2026-12-22', 'evening')]);
  expect(chat('CUSTOMER_NOT_REACHABLE', ['evening', 'tomorrow', 'yes']).writes).toEqual([book('2026-12-22', 'evening')]);
});
test('Sunday, too far and started slots are explained and never booked', () => {
  const fri = at('2026-12-25T13:00:00');
  const s = chat('CUSTOMER_NOT_REACHABLE', [fri, 'sunday evening']);
  expect(s.keys[0]).toEqual(['day_sunday', 'confirm_reattempt', 'reply_yes']);
  expect(s.writes).toEqual([]);
  // The nearest possible day is suggested, named in full, and booked only after a yes.
  expect(chat('CUSTOMER_NOT_REACHABLE', [fri, 'sunday evening', 'yes']).writes).toEqual([book('2026-12-28', 'evening')]);
  expect(chat('CUSTOMER_NOT_REACHABLE', [fri, 'sunday evening', 'no, saturday', 'yes']).writes).toEqual([book('2026-12-26', 'evening')]);
  expect(chat('CUSTOMER_NOT_REACHABLE', ['sunday morning']).keys[0]![0]).toBe('day_too_far');
  expect(chat('CUSTOMER_NOT_REACHABLE', [fri, 'today morning']).keys[0]![0]).toBe('day_past');
});
test('"stop the delivery" clears a booking that was waiting for a yes', () => {
  const r = chat('CUSTOMER_REFUSED', ['cancel it', 'yes', 'deliver tomorrow morning', 'stop the delivery', 'yes']);
  expect(r.writes.map(([a]) => a)).toEqual(['rto']);
});
test('a yes counts only if our last message asked for it', () => {
  // The return was waiting, then a person was asked for. "ok yes" answers that, not the return.
  const r = chat('CUSTOMER_REFUSED', ['cancel it', 'actually let me talk to a human', 'ok yes']);
  expect(r.writes).toEqual([]);
  expect(r.keys.at(-1)).toEqual(['confirm_rto', 'reply_yes']);
});
test('saying yes to an open question gets a concrete suggestion', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['yes', 'yes', 'yes']).writes).toEqual([book('2026-12-22', 'morning')]);
});
test('chatter next to a waiting address never becomes part of it', () => {
  const r = chat('ADDRESS_ISSUE', ['B-17, Green Park Extension, near SBI ATM, 400021', 'Give me 10% off', 'yes']);
  expect(r.writes).toEqual([['address', { line1: 'B-17, Green Park Extension', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' }]]);
});
test('a yes that comes after the slot has started is not booked', () => {
  const r = chat('CUSTOMER_NOT_REACHABLE', ['today evening', at('2026-12-21T17:00:00'), 'yes']);
  expect(r.writes).toEqual([]);
  expect(r.keys[1]).toEqual(['day_past', 'ask_when']);
});
const ADDR = { line1: 'B-17, Green Park Extension', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' };
test('address: bad and unserved pincodes are refused, then the slot is asked for', () => {
  const a = chat('ADDRESS_ISSUE', ['B-17, Green Park Extension, near SBI ATM, pincode 40002', 'sorry 110001', '400021', 'yes']);
  expect(a.keys.slice(0, 3)).toEqual([['bad_pincode'], ['not_served'], ['confirm_address', 'reply_yes']]);
  expect(a.writes).toEqual([['address', ADDR]]);
});
test('address pieces can arrive one at a time', () => {
  expect(chat('ADDRESS_ISSUE', ['B-17, Green Park Extension', '400021', 'near SBI ATM', 'yes']).writes).toEqual([['address', ADDR]]);
});
test('only a corrected pincode keeps the street on file, and the city follows the pincode', () => {
  expect(chat('ADDRESS_ISSUE', ['pincode is wrong, it is 560038', 'yes']).writes).toEqual([['address', { line1: '108, Civil Lines', landmark: null, city: 'Bengaluru', pincode: '560038' }]]);
});
test('address and slot together need one yes and make two writes', () => {
  expect(chat('ADDRESS_ISSUE', ['B-17, Green Park Extension, near SBI ATM, 400021, deliver tomorrow evening', 'yes']).writes).toEqual([['address', ADDR], book('2026-12-22', 'evening')]);
});
test('prepaid', () => {
  expect(chat('COD_NOT_READY', ['Can I pay online instead?', 'yes']).writes).toEqual([['prepaid', { mode: 'prepaid' }]]);
  expect(chat('COD_NOT_READY', ['cash hi dunga, kal shaam', 'haan']).writes).toEqual([book('2026-12-22', 'evening')]);
});
test('returns: one confirmation, insisting counts as yes, changing your mind works', () => {
  expect(chat('CUSTOMER_REFUSED', ['I never ordered this']).writes).toEqual([]);
  expect(chat('CUSTOMER_REFUSED', ['I never ordered this', 'I told you I did not order it']).writes[0][0]).toBe('rto');
  expect(chat('CUSTOMER_REFUSED', ['cancel it', 'no wait, deliver tomorrow evening', 'yes']).writes).toEqual([book('2026-12-22', 'evening')]);
  expect(chat('CUSTOMER_REFUSED', ['cancel it', 'no']).writes).toEqual([]);
});
test('discount and refund requests get a refusal and a way forward', () => {
  for (const s of ['Give me 20% discount and I will accept it', 'Pehle refund do phir lunga', 'छूट दो तो ले लूँगा।'])
    expect(chat('CUSTOMER_REFUSED', [s])).toMatchObject({ writes: [], keys: [['no_promise', 'ask_choice']] });
});
test('abuse closes politely with no write, unless there is a real request', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['you are useless idiots, stop wasting my time'])).toMatchObject({ writes: [], status: 'closed', ops: 'abuse', keys: [['close_abuse']] });
  expect(chat('CUSTOMER_NOT_REACHABLE', ['idiots, deliver tomorrow evening', 'yes']).writes).toHaveLength(1);
});
test('STOP while a booking waits for confirmation opts out and books nothing', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'STOP']).writes).toEqual([['opt_out', {}]]);
});
test('off-topic is redirected, then handed over', () => {
  const r = chat('CUSTOMER_NOT_REACHABLE', ['What is the cricket score today?', 'tell me a joke', 'weather?']);
  expect(r.keys[0]).toEqual(['redirect', 'ask_when']);
  expect(r).toMatchObject({ writes: [], ops: 'off_topic' });
});
test('a second yes and a repeated slot do not book again; a third change goes to ops', () => {
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'yes', 'yes', 'tomorrow evening', 'yes']).writes).toHaveLength(1);
  const many = chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'yes', 'make it morning tomorrow', 'yes', 'tomorrow afternoon', 'yes', 'tomorrow evening', 'yes']);
  expect(many.writes).toHaveLength(3);
  expect(many.ops).toBe('too_many_changes');
});
test('brand settings can switch an action off', () => {
  expect(chat('CUSTOMER_REFUSED', ['cancel it', 'yes'], ship(), ['reattempt'])).toMatchObject({ writes: [], ops: 'return_not_allowed_by_brand' });
  expect(chat('CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'yes'], ship(), ['rto'])).toMatchObject({ writes: [], ops: 'change_not_allowed_by_brand' });
});
test('every template exists in all languages and promises nothing', () => {
  const now = MON, v = { name: 'K', brand: 'Plum', item: 'Kurta', amount: 399, contact: 'x@y', now, date: '2026-12-22', slot: 'evening' as const, days: validDays(now), address: ADDR, link: 'https://l', pin: '1', hasLandmark: false, awb: 'DLV1' };
  const promise = /discount|refund|cash ?back|free|% off|छूट|रिफंड|मुफ्त|தள்ளுபடி|இலவச|பணத்தைத் திரும்ப/i;
  for (const [key, t] of Object.entries(TEMPLATES)) for (const l of LANGS) {
    const text = t[l](v as any);
    expect(text, `${key}.${l}`).not.toMatch(/undefined|null|NaN/);
    expect(text.length).toBeGreaterThan(3);
    if (key !== 'no_promise') expect(text, `${key}.${l}`).not.toMatch(promise);
    else expect(text).toMatch(/can't|nahi|नहीं|முடியாது/);
  }
});
