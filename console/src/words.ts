export const REASON: Record<string, string> = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address problem', FUTURE_DELIVERY_REQUESTED: 'Wants it later', COD_NOT_READY: 'No cash ready', CUSTOMER_REFUSED: 'Refused' };
export const LANG: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil', unknown: 'Not known yet' };
export const ACTION: Record<string, string> = { reattempt: 'Book a delivery', address: 'Change the address', prepaid: 'Switch to online payment', rto: 'Return to seller', opt_out: 'Opt out' };
export const OPS_REASON: Record<string, string> = {
  no_reply: 'No reply after the reminder', abuse: 'Customer was angry', asked_for_human: 'Asked for a person', off_topic: 'Kept going off topic', says_already_done: 'Says it was already delivered or paid', not_understood: 'Agent could not understand', too_many_changes: 'Changed the booking too often',
  tms_write_waiting: 'TMS is not confirming a change', return_not_allowed_by_brand: 'Wants a return, but the brand does not allow it', change_not_allowed_by_brand: 'Wants a change the brand does not allow',
};
const TOPIC: Record<string, string> = { complaint: 'complained about the courier', charge: 'asked about return charges', safe: 'asked if this is genuine', price: 'says the price is wrong', forgot: 'does not remember the order', pickup: 'wants to collect it', neighbour: 'wants it left with someone else', open_box: 'wants to open it before paying', call_first: 'wants a call before delivery', link_problem: 'payment link is not working', pay_at_door: 'asked to pay by card or UPI at the door', part_pay: 'asked to pay part', address_on_file: 'asked which address we have', order_number: 'asked for the order number', late_hours: 'wants a late delivery', hold: 'wants it held for longer', same_address: 'says the address is right', new_address: 'says the address changed', no_cash: 'has no cash' };
/** What the agent took from one message: the question or problem raised, and what the customer wants. */
export const understood = (d: any): string => {
  // "Address galat hai" holds a no, but the point is the address: a no only matters when it is the whole answer.
  const list = (d.intents ?? []).filter((i: string, _: number, all: string[]) => i !== 'deny' || all.length === 1);
  return [d.topic && (TOPIC[d.topic] ?? d.topic), (list.length || !d.topic) && intents(list)].filter(Boolean).join(', ');
};
export const opsReason = (r?: string | null) => (r ? OPS_REASON[r] ?? (r.startsWith('asked_') && TOPIC[r.slice(6)] ? `Customer ${TOPIC[r.slice(6)]}` : r.startsWith('tms_rejected_') ? 'TMS refused a change' : r) : 'New message for staff');
const INTENT: Record<string, string> = { opt_out: 'stop messages', abuse: 'angry', cancel: 'wants a return', not_ordered: 'says they never ordered it', want: 'wants the parcel', reschedule: 'gave a day or time', address: 'gave address details', prepaid: 'wants to pay online', discount: 'asked for a discount or refund', confirm: 'said yes', deny: 'said no', human: 'wants a person', ask_who: 'asked who we are', ask_item: 'asked what the parcel is', ask_amount: 'asked the amount', ask_status: 'asked where it is', off_topic: 'off topic', thanks: 'thanked us', greeting: 'greeted us', anytime: 'any time is fine', no_landmark: 'has no landmark', already_done: 'says it is already delivered or paid' };
export const intents = (list: string[] = []) => (list.length ? list.map((i) => INTENT[i] ?? i).join(', ') : 'nothing clear');
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
export function dayRef(d: any): string | null {
  if (!d) return null;
  if (d.kind === 'offset') return ['today', 'tomorrow', 'day after tomorrow'][d.days] ?? `in ${d.days} days`;
  if (d.kind === 'weekday') return ({ sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' } as any)[d.day];
  return `the ${d.day}${d.month ? ` of month ${d.month}` : ''}`;
}
export const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const IST = { timeZone: 'Asia/Kolkata' } as const;
/** Chats can span days, so anything not from today carries its date. */
const stamp = (t: string, seconds: boolean) => {
  const d = new Date(t), day = (x: Date) => x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...IST });
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), ...IST });
  return day(d) === day(new Date()) ? time : `${day(d)}, ${time}`;
};
export const clock = (t: string) => stamp(t, false);
export const clockSec = (t: string) => stamp(t, true);
export function ago(t: string) {
  const m = Math.floor((Date.now() - Date.parse(t)) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}
export const address = (a: any) => (a ? [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', ') : '');
export function payload(action: string, p: any): string {
  if (action === 'reattempt') return `${date(p.date)}, ${p.slot}`;
  if (action === 'address') return address(p);
  return action === 'rto' ? p.reason ?? '' : '';
}
export function duration(s: number | null): string {
  if (s == null) return 'No data yet';
  const n = Math.round(s);
  if (n < 1) return 'Under 1 second';
  return n < 90 ? `${n} ${n === 1 ? 'second' : 'seconds'}` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`;
}
export function event(e: any): { text: string; tone?: 'bad' | 'good' } {
  const d = e.detail ?? {}, what = (ACTION[d.action] ?? d.action ?? '').toLowerCase();
  switch (e.kind) {
    case 'ndr_received': return { text: `Failed delivery received (${d.via === 'webhook' ? 'webhook' : 'polling'})` };
    case 'customer_contacted': return { text: 'Customer contacted' };
    case 'not_contacted_opted_out': return { text: 'Not contacted: this customer has opted out' };
    case 'message_understood': return { text: `Customer ${understood(d)}` };
    case 'customer_said': return { text: `On record: customer ${TOPIC[d.topic] ?? d.topic}`, tone: 'bad' };
    case 'message_ignored_opted_out': return { text: 'Customer wrote after opting out. We sent nothing.' };
    case 'customer_confirmed': return { text: `Customer confirmed: ${(d.actions ?? []).map((a: string) => ACTION[a]?.toLowerCase()).join(', ')}` };
    case 'tms_write_done': return { text: `TMS confirmed: ${what}${d.note ? ` (${d.note})` : ''}`, tone: 'good' };
    case 'tms_write_skipped': return { text: `No change needed: ${what}` };
    case 'tms_write_retry': return { text: `TMS problem: ${d.error}. Trying again with the same key.`, tone: 'bad' };
    case 'tms_write_waiting': return { text: 'TMS has not confirmed yet. Still trying in the background.', tone: 'bad' };
    case 'tms_write_rejected': return { text: `TMS refused: ${what} (${d.code})`, tone: 'bad' };
    case 'reminder_sent': return { text: 'Reminder sent' };
    case 'call_started': return { text: `Call started by ${d.by === 'agent' ? 'the agent' : d.by}` };
    case 'call_answered': return { text: 'Customer answered the call' };
    case 'call_missed': return { text: 'Nobody answered the call' };
    case 'call_declined': return { text: 'Customer declined the call' };
    case 'call_ended': return { text: 'Call ended' };
    case 'needs_ops': return { text: `Passed to staff: ${opsReason(d.reason).toLowerCase()}`, tone: 'bad' };
    case 'taken_over': return { text: `${d.by} took over` };
    case 'handed_back': return { text: `${d.by} handed back to the agent` };
    case 'staff_replied': return { text: `${d.by} replied` };
    case 'staff_decided': return { text: `${d.by} decided: ${(d.actions ?? []).map((a: string) => ACTION[a]?.toLowerCase()).join(', ')}` };
    case 'marked_handled': return { text: `${d.by} marked this as handled` };
    default: return { text: cap(e.kind.replaceAll('_', ' ')) };
  }
}
export function status(c: any): { text: string; kind: 'needs' | 'staff' | 'done' | 'quiet' } {
  if (c.status === 'opted_out') return { text: 'Opted out', kind: 'quiet' };
  if (c.needs_ops && c.ops_reason === 'no_reply') return { text: 'No reply', kind: 'quiet' };
  if (c.needs_ops) return { text: 'Needs a person', kind: 'needs' };
  if (c.status === 'human') return { text: c.assignee ? `With ${c.assignee}` : 'With staff', kind: 'staff' };
  const tms = c.tms_status ?? c.shipment?.status;
  if (tms === 'REATTEMPT_SCHEDULED') return { text: 'Booked', kind: 'done' };
  if (tms === 'RTO_CONFIRMED') return { text: 'Returned', kind: 'quiet' };
  return c.status === 'closed' ? { text: 'Closed', kind: 'quiet' } : { text: 'Waiting', kind: 'quiet' };
}

export const PRACTICE = 'The TMS sandbox isn’t accepting changes right now, so this runs on our own copy of it. The agent and the rules are the same.';
