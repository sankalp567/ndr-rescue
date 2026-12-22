import { dayProblem, istDate, resolveDay, type Slot, slotProblem, validDays } from '../time.ts';
import type { Address, Shipment } from '../tms/client.ts';
import type { PlannedWrite } from '../tms/writes.ts';
import { cityForPincode } from './address.ts';
import type { Key, Vars } from './templates.ts';
import { FOR_STAFF } from './topics.ts';
import type { Reading } from './types.ts';

export type Pending =
  | { kind: 'rto'; reason: 'not_ordered' | 'not_wanted' }
  | { kind: 'change'; address?: Address; prepaid?: boolean; reattempt?: { date: string; slot: Slot } };

/** Everything the agent remembers about a conversation, stored as JSON. */
export interface State {
  pending: Pending | null;
  /** Half-finished answers, kept until the missing part arrives. */
  draft: { line1?: string; landmark?: string; city?: string; pincode?: string; date?: string; slot?: Slot; prepaid?: boolean };
  asking: 'when' | 'address' | 'line1' | 'pincode' | 'choice' | 'payment' | 'confirm' | null;
  offTopic: number; unclear: number; changes: number;
  /** The dates have been listed once; after that a short question is enough. */
  listed?: boolean;
  apologised?: boolean;
  toldLatestDay?: boolean;
  handedOff?: boolean;
  /** Our last message ended with "is this correct?". Only then can a yes cause a write. */
  asked?: boolean;
}
export const newState = (reason: string): State => ({
  pending: null, draft: {}, offTopic: 0, unclear: 0, changes: 0,
  asking: reason === 'ADDRESS_ISSUE' ? 'address' : reason === 'COD_NOT_READY' ? 'payment' : reason === 'CUSTOMER_REFUSED' ? 'choice' : 'when',
});
const askedForAddress = (s: State) => ['address', 'line1', 'pincode'].includes(s.asking ?? '');
/**
 * Might the next message hold an address? For privacy we assume so whenever one is under discussion. For reading it ("typed"),
 * loose text only counts right after we asked; while an address waits for a yes, only a landmark or a proper address does.
 */
export function expectingAddress(s: State): boolean;
export function expectingAddress(s: State, use: 'typed'): boolean | 'landmark';
export function expectingAddress(s: State, use?: 'typed'): boolean | 'landmark' {
  if (askedForAddress(s)) return true;
  const waiting = Boolean(s.pending?.kind === 'change' && s.pending.address);
  return waiting && use ? 'landmark' : waiting;
}

export interface Ctx {
  now: Date; reason: string; shipment: Shipment;
  /** Result of checking the pincode in this message, if there was one. Null means the check itself failed. */
  pincodeServed?: boolean | null;
  allowed: string[];
}
export interface Line { key: Key; vars?: Partial<Vars> }
export interface Step {
  state: State; say: Line[]; writes: PlannedWrite[];
  status?: 'active' | 'closed' | 'opted_out' | 'resolved';
  ops?: string;
  /** Something to keep on the timeline, such as a complaint about the courier. */
  note?: string;
}
/** Text for the TMS's own records: no personal data. */
const RTO_REASON = { not_ordered: 'Customer says not ordered', not_wanted: 'Customer no longer wants the order' };

/** Decides the next step. No I/O and no clock of its own, so every rule can be tested directly. */
export function decide(prev: State, r: Reading, c: Ctx): Step {
  const s: State = structuredClone(prev);
  const has = (...i: Parameters<Reading['intents']['has']>[0][]) => i.some((x) => r.intents.has(x));
  const say: Line[] = [];
  const topic = r.topic ?? null;
  const said = (key: Key) => say.some((l) => l.key === key);
  const staff = topic && FOR_STAFF.includes(topic) ? { ops: `asked_${topic}` } : {};
  const step = (extra: Partial<Step> = {}): Step => ({ state: { ...s, toldLatestDay: s.toldLatestDay || said('day_too_far'), handedOff: s.handedOff || said('handoff'), asked: said('reply_yes') }, say: prev.handedOff ? say.map((l) => (l.key === 'handoff' ? { ...l, key: 'handoff_again' as Key } : l)) : say, writes: [], ...staff, ...(topic === 'complaint' ? { note: topic } : {}), ...extra });

  if (has('opt_out')) {
    s.pending = null; s.asking = null; s.draft = {};
    return step({ writes: [{ action: 'opt_out', payload: {} }], status: 'opted_out' });
  }
  const real = has('cancel', 'not_ordered', 'reschedule', 'address', 'prepaid', 'want', 'human', 'anytime', 'already_done');
  // "Is this a scam?" is a fair question, and an angry complaint is still a complaint: both get an answer.
  if (has('abuse') && !real && !topic) {
    s.pending = null; s.asking = null;
    say.push({ key: 'close_abuse' });
    return step({ status: 'closed', ops: 'abuse' });
  }
  if (has('already_done')) {
    s.pending = null;
    say.push({ key: 'handoff' });
    return step({ ops: 'says_already_done' });
  }
  if (has('human')) {
    say.push({ key: 'handoff' });
    return step({ ops: 'asked_for_human' });
  }

  const booked = c.shipment.status === 'REATTEMPT_SCHEDULED' ? c.shipment.next_attempt : null;
  const returned = c.shipment.status === 'RTO_CONFIRMED';
  const allow = (a: string) => c.allowed.includes(a);
  answer();
  const change = has('reschedule', 'address', 'prepaid', 'anytime', 'cancel', 'not_ordered');

  // --- an answer to "is this correct?"
  if (s.pending && !has('discount') && !has('off_topic')) {
    const agreed = !onlyAsked() && (has('confirm') || has('no_landmark')) && !has('deny') || (has('no_landmark') && s.pending.kind === 'change');
    if (agreed && !prev.asked) return confirm(); // the yes answered something else, so ask properly first
    if (s.pending.kind === 'rto') {
      if ((has('cancel', 'not_ordered') && prev.asked && !r.unsure) || (agreed && !has('reschedule', 'want', 'address', 'prepaid'))) {
        // Saying it again is insisting: "If they insist, we mark RTO. Don't fight."
        const reason = s.pending.reason;
        s.pending = null; s.asking = null; s.draft = {};
        return step({ writes: [{ action: 'rto', payload: { reason: RTO_REASON[reason] } }] });
      }
      s.pending = null;
      if (!change && has('deny', 'want') && !topic) return ask(true);
      if (topic && !change) { s.pending = prev.pending; return confirm(); }
    } else if (agreed && !newDetails(s.pending)) {
      const p = s.pending;
      if (p.reattempt && slotProblem(p.reattempt.date, p.reattempt.slot, c.now)) {
        s.pending = p.address || p.prepaid ? { ...p, reattempt: undefined } : null;
        say.push({ key: 'day_past' });
        if (!s.pending) return ask();
        return confirm();
      }
      s.pending = null; s.asking = null; s.draft = {};
      if (p.reattempt && booked) s.changes++;
      if (s.changes > 2) { say.push({ key: 'handoff' }); return step({ ops: 'too_many_changes' }); }
      const writes: PlannedWrite[] = [];
      if (p.address) writes.push({ action: 'address', payload: { ...p.address } });
      if (p.prepaid) writes.push({ action: 'prepaid', payload: { mode: 'prepaid' } });
      if (p.reattempt) writes.push({ action: 'reattempt', payload: { ...p.reattempt } });
      return step({ writes });
    } else if (has('deny') && !change && !topic) {
      s.pending = null; s.draft = {}; s.asking = c.reason === 'ADDRESS_ISSUE' && !booked ? 'address' : 'when';
      say.push({ key: 'ask_change' });
      return step();
    }
  }

  if (has('discount')) {
    s.offTopic = 0;
    say.push({ key: 'no_promise' });
    if (!change) {
      if (s.pending) return confirm();
      if (booked) return note();
      if (returned) return note();
      s.asking = 'choice';
      say.push({ key: 'ask_choice' });
      return step();
    }
  }

  // --- returns
  if (has('cancel', 'not_ordered') && !has('reschedule', 'address')) {
    if (returned) return note();
    if (!allow('rto')) { say.push({ key: 'handoff' }); return step({ ops: 'return_not_allowed_by_brand' }); }
    s.pending = { kind: 'rto', reason: has('not_ordered') ? 'not_ordered' : 'not_wanted' };
    s.draft = {};
    return confirm();
  }

  // --- collect whatever details this message holds
  if ((has('reschedule', 'anytime') && !allow('reattempt')) || (has('address') && !allow('address')) || (has('prepaid') && !allow('prepaid'))) { say.push({ key: 'handoff' }); return step({ ops: 'change_not_allowed_by_brand' }); }
  if (has('address')) {
    const a = r.address, d = s.draft, current = c.shipment.address;
    const before = s.pending?.kind === 'change' ? s.pending.address : undefined;
    if (before) Object.assign(d, { line1: d.line1 ?? before.line1, landmark: d.landmark ?? before.landmark ?? undefined, pincode: d.pincode ?? before.pincode, city: d.city ?? before.city });
    if (a.line1) d.line1 = a.line1;
    if (a.landmark) d.landmark = a.landmark;
    if (a.city) d.city = a.city;
    if (a.badPincode) {
      delete d.pincode; keepRest(); s.asking = 'pincode';
      say.push({ key: 'bad_pincode', vars: { pin: a.badPincode } });
      return step();
    }
    if (a.pincode) {
      if (c.pincodeServed === false) {
        delete d.pincode; keepRest(); s.asking = 'pincode';
        say.push({ key: 'not_served', vars: { pin: a.pincode } });
        return step();
      }
      d.pincode = a.pincode;
      if (!a.city) d.city = cityForPincode(a.pincode) ?? d.city;
    }
    // Only the pincode or only a landmark: the rest of the address on file still stands.
    if (!d.line1 && (d.pincode || d.landmark) && current.line1) d.line1 = current.line1;
    if (!d.pincode && d.landmark && !a.line1 && d.line1 === current.line1) d.pincode = current.pincode;
    if (!d.line1 || d.line1.length < 5) { keepRest(); s.asking = 'line1'; say.push({ key: 'ask_line1' }); return step(); }
    if (!d.pincode) { keepRest(); s.asking = 'pincode'; say.push({ key: 'ask_pincode' }); return step(); }
    merge({ address: { line1: d.line1, landmark: d.landmark ?? null, city: d.city ?? current.city, pincode: d.pincode } });
  }
  if (has('prepaid') && !c.shipment.payment_mode.startsWith('PREPAID')) merge({ prepaid: true });
  if (has('reschedule', 'anytime')) {
    const p = s.pending?.kind === 'change' ? s.pending.reattempt : undefined;
    let date = r.day ? resolveDay(r.day, c.now) : (s.draft.date ?? p?.date);
    let slot = r.slot ?? s.draft.slot ?? p?.slot;
    if (has('anytime')) { const next = validDays(c.now).find((d) => d > (validDays(c.now)[0] ?? '')) ?? validDays(c.now)[0]; date ??= next; slot ??= 'morning'; }
    const problem = date ? (slot ? slotProblem(date, slot, c.now) : dayProblem(date, c.now)) : null;
    if (problem) {
      say.push({ key: problem === 'sunday' ? 'day_sunday' : problem === 'too_far' ? 'day_too_far' : 'day_past' });
      s.draft = { ...s.draft, date: undefined, slot };
      const instead = problem !== 'too_far' && slot ? nearest(date!, slot) : null;
      if (instead) { merge({ reattempt: { date: instead, slot: slot! } }); return confirm(); }
      if (p) { const { reattempt: _, ...rest } = s.pending as any; s.pending = rest.address || rest.prepaid ? rest : null; }
      if (s.pending) return confirm();
      return ask();
    }
    s.draft.date = date; s.draft.slot = slot;
    if (date && slot) merge({ reattempt: { date, slot } });
  }
  if (s.pending?.kind === 'change') {
    const p = s.pending.reattempt;
    if (p && booked && booked.date === p.date && booked.slot === p.slot && !s.pending.address && !s.pending.prepaid) { s.pending = null; s.asking = null; return note(); }
    if (change || say.length) return confirm();
  }

  // "It's correct", when we asked for the address, means the one on file is right.
  if ((topic === 'same_address' || (s.asking === 'address' && has('confirm') && !topic)) && !s.pending) {
    s.asking = 'when';
    if (topic !== 'same_address') say.push({ key: 'faq_same_address' });
    return ask(true);
  }
  if (topic === 'new_address') { s.asking = 'address'; return ask(); }
  if (topic === 'no_cash' && !change && !booked) { s.asking = 'payment'; return ask(); }
  if (topic === 'forgot') { s.asking = 'choice'; return ask(); }
  if (r.address.city && !s.pending && ['address', 'line1', 'pincode'].includes(s.asking ?? '')) { s.draft.city = r.address.city; return ask(); }

  // They need longer than we can offer, and already know the latest day: the real choice is a return or a person.
  if (topic === 'hold' && prev.toldLatestDay && !s.pending) { s.asking = 'choice'; say.push({ key: 'later_choice' }); return step({ status: 'active' }); }

  // --- questions, small talk, or nothing we recognise
  if (has('ask_who')) say.push({ key: 'about_us' });
  if (has('ask_item')) say.push({ key: 'about_item' });
  if (has('ask_amount')) say.push({ key: 'about_amount' });
  if (has('ask_status') && (booked || returned) && !s.pending) return note();
  if (has('ask_status') && !booked && !returned) say.push({ key: 'about_status' });
  if (has('off_topic')) {
    say.push({ key: 'redirect' });
    if (++s.offTopic >= 3) { say.push({ key: 'handoff' }); return step({ ops: 'off_topic' }); }
  }
  if (say.length || has('greeting')) return s.pending ? confirm() : ask();
  if (has('thanks') && (booked || returned)) { say.push({ key: 'welcome' }); return step(); }
  if (booked || returned) if (has('confirm', 'want', 'deny')) return note();
  // "Yes" to an open question, twice: stop asking and suggest something they can simply agree to.
  if (has('confirm') && s.asking === 'when' && s.listed && !topic && !s.pending) {
    const slot = s.draft.slot ?? 'morning', days = validDays(c.now).filter((d) => !slotProblem(d, slot, c.now));
    const date = s.draft.date && !slotProblem(s.draft.date, slot, c.now) ? s.draft.date : days.find((d) => d > istDate(c.now)) ?? days[0];
    if (date) { s.unclear = 0; merge({ reattempt: { date, slot } }); return confirm(); }
  }
  if (has('want', 'confirm', 'reschedule', 'no_landmark') && !onlyAsked()) { s.unclear = 0; return ask(true); }
  if (has('deny') && !topic && s.asking === 'choice') { s.pending = { kind: 'rto', reason: 'not_wanted' }; return confirm(); }

  say.push({ key: s.unclear ? 'unclear_again' : r.question ? 'no_answer' : 'unclear' });
  if (++s.unclear >= 3) { say.push({ key: 'handoff' }); return step({ ops: 'not_understood' }); }
  return s.pending ? confirm() : ask();

  // --- helpers
  /** Answers the question first, then the conversation carries on. */
  function answer() {
    if (!topic || topic === 'new_address' || topic === 'no_cash' || (topic === 'late_hours' && s.pending)) return;
    if (topic === 'hold') { if (!r.day && !s.toldLatestDay) say.push({ key: 'day_too_far' }); return; }
    if (topic === 'complaint' && s.apologised) { say.push({ key: 'faq_complaint_again' }); return; }
    if (topic === 'complaint') s.apologised = true;
    say.push({ key: `faq_${topic}` as Key });
  }
  function onlyAsked() { return Boolean(topic && !['same_address', 'complaint', 'late_hours', 'call_first', 'neighbour'].includes(topic)); }
  function newDetails(p: Extract<Pending, { kind: 'change' }>): boolean {
    if (has('cancel', 'not_ordered')) return true;
    const a = r.address;
    if (a.badPincode || (a.line1 && a.line1 !== p.address?.line1) || (a.landmark && a.landmark !== p.address?.landmark) || (a.pincode && a.pincode !== p.address?.pincode)) return true;
    if (has('prepaid') && !p.prepaid) return true;
    if (r.day && resolveDay(r.day, c.now) !== p.reattempt?.date) return true;
    return Boolean(r.slot && r.slot !== p.reattempt?.slot);
  }
  /** The closest day that works for this slot: later if possible, because the customer can't be there before. */
  function nearest(date: string, slot: Slot): string | undefined {
    const days = validDays(c.now).filter((d) => !slotProblem(d, slot, c.now));
    return days.find((d) => d > date) ?? days.at(-1);
  }
  function merge(part: Omit<Extract<Pending, { kind: 'change' }>, 'kind'>) {
    s.pending = { ...(s.pending?.kind === 'change' ? s.pending : { kind: 'change' }), ...part };
  }
  /** The address is incomplete, but a slot or payment choice in the same message is still remembered. */
  function keepRest() {
    if (s.pending?.kind === 'change') {
      if (s.pending.reattempt) { s.draft.date = s.pending.reattempt.date; s.draft.slot = s.pending.reattempt.slot; }
      if (s.pending.prepaid) s.draft.prepaid = true;
    }
    s.pending = null;
    if (has('prepaid')) s.draft.prepaid = true;
    if (r.day && !dayProblem(resolveDay(r.day, c.now), c.now)) s.draft.date = resolveDay(r.day, c.now);
    if (r.slot) s.draft.slot = r.slot;
  }
  function confirm(): Step {
    const p = s.pending!;
    s.asking = 'confirm'; s.unclear = 0;
    if (p.kind === 'change') {
      if (s.draft.prepaid) { p.prepaid = true; delete s.draft.prepaid; }
      if (!p.reattempt && s.draft.date && s.draft.slot && !slotProblem(s.draft.date, s.draft.slot, c.now)) p.reattempt = { date: s.draft.date, slot: s.draft.slot };
    }
    say.push(...confirmLines(p));
    return step({ status: 'active' });
  }
  function ask(wants = false): Step { say.push(...nextQuestion(s, c, wants)); return step({ status: 'active' }); }
  function note(): Step {
    s.pending = null; s.draft = {}; // "stop the delivery" must not leave an older booking waiting for a yes
    say.push(returned ? { key: 'returned_note' } : { key: 'booked_note', vars: { date: booked!.date, slot: booked!.slot as Slot } });
    return step();
  }
}

function confirmLines(p: Pending): Line[] {
  const out: Line[] = [];
  if (p.kind === 'rto') out.push({ key: p.reason === 'not_ordered' ? 'confirm_not_ordered' : 'confirm_rto' });
  else {
    if (p.address) out.push({ key: 'confirm_address', vars: { address: p.address, hasLandmark: Boolean(p.address.landmark) } });
    if (p.prepaid) out.push({ key: 'confirm_prepaid' });
    if (p.reattempt) out.push({ key: 'confirm_reattempt', vars: p.reattempt });
  }
  return [...out, { key: 'reply_yes' }];
}
/** What we are waiting for, repeated in the reminder. */
export function currentPrompt(given: State, c: Ctx): Line[] {
  const state = { ...given, listed: false }; // time has passed, so show the dates again
  const p = state.pending;
  const stale = p?.kind === 'change' && p.reattempt && slotProblem(p.reattempt.date, p.reattempt.slot, c.now);
  return p && !stale ? confirmLines(p) : nextQuestion(structuredClone(state), c);
}

/** The question that moves the conversation forward. `wants` means the customer has said they want the parcel. */
export function nextQuestion(s: State, c: Ctx, wants = false): Line[] {
  const days = validDays(c.now);
  if (c.shipment.status === 'RTO_CONFIRMED') return [{ key: 'returned_note' }];
  if (c.shipment.status === 'REATTEMPT_SCHEDULED' && c.shipment.next_attempt && !s.draft.date && !s.draft.slot && !wants)
    return [{ key: 'booked_note', vars: c.shipment.next_attempt as any }];
  if (s.asking === 'line1') return [{ key: 'ask_line1' }];
  if (s.asking === 'pincode') return [{ key: 'ask_pincode' }];
  if (s.asking === 'address') return [{ key: 'ask_address' }];
  if (!wants && !s.draft.date && !s.draft.slot) {
    if (s.asking === 'choice') return [{ key: 'ask_choice' }];
    if (s.asking === 'payment') return [{ key: 'ask_payment' }];
  }
  s.asking = 'when';
  if (s.draft.date && !dayProblem(s.draft.date, c.now) && !s.draft.slot) return [{ key: 'ask_slot', vars: { date: s.draft.date } }];
  if (s.draft.slot && !s.draft.date) s.listed = true;
  if (s.draft.slot && !s.draft.date) return [{ key: 'ask_day', vars: { slot: s.draft.slot, days: days.filter((d) => !slotProblem(d, s.draft.slot!, c.now)) } }];
  if (s.listed) return [{ key: 'ask_when_short' }];
  s.listed = true;
  return [{ key: 'ask_when', vars: { days } }];
}
