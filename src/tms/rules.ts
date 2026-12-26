import { randomUUID } from 'node:crypto';
import { istDate, SLOTS } from '../time.ts';

/** The sandbox's rules as we measured them (design doc, section 2). Shared by the fake TMS in the tests and the practice TMS in the demo. */
export interface Parcel {
  awb: string; brand: string; status: string; payment_mode: string; cod_amount: number;
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  next_attempt: { date: string; slot: string } | null; payment_link: string | null; opted_out: boolean;
  timeline: { at: string; event: string; detail: string }[];
}
export type Refusal = [status: number, code: string, message: string];
const SERVED = new Set(['560038', '226010', '411021', '400021', '110016', '600020', '500032', '641012', '800012', '400013']);

export const pincode = (pin: string) => ({ pincode: pin, valid: /^\d{6}$/.test(pin), serviceable: SERVED.has(pin) });
/** What a write answers with: everything but the timeline. */
export const view = ({ awb, status, next_attempt, address, payment_mode, payment_link, opted_out }: Parcel) => ({ awb, status, next_attempt, address, payment_mode, payment_link, opted_out });

/** Each write, by its path. Changes the parcel, or returns why not. */
export const CHANGES: Record<string, (p: Parcel, body: any, now: Date) => Refusal | null> = {
  reattempt(p, b, now) {
    if (p.opted_out) return [409, 'OPTED_OUT', 'Customer opted out of messages'];
    if (!(b.date >= istDate(now) && b.date <= istDate(now, 3)) || new Date(`${b.date}T00:00:00Z`).getUTCDay() === 0) return [422, 'BAD_DATE', 'date out of range'];
    if (!SLOTS.includes(b.slot)) return [422, 'BAD_SLOT', 'slot must be morning, afternoon or evening'];
    p.status = 'REATTEMPT_SCHEDULED'; p.next_attempt = { date: b.date, slot: b.slot };
    return log(p, now, 'REATTEMPT_SCHEDULED', `${b.date} ${b.slot}`);
  },
  address(p, b, now) {
    if (!/^\d{6}$/.test(b.pincode ?? '')) return [422, 'BAD_PINCODE', 'pincode must be 6 digits'];
    if (!SERVED.has(b.pincode)) return [422, 'NOT_SERVICEABLE', 'We do not deliver to this pincode'];
    if ((b.line1 ?? '').length < 5) return [422, 'BAD_ADDRESS', 'line1 is required'];
    p.address = { line1: b.line1, landmark: b.landmark || null, city: b.city || p.address.city, pincode: b.pincode };
    return log(p, now, 'ADDRESS_UPDATED', `${b.line1}, ${b.pincode}`);
  },
  'payment-mode'(p, _b, now) { p.payment_mode = 'PREPAID_PENDING'; p.payment_link = `https://pay.dellivery.example/${p.awb}`; return log(p, now, 'PAYMENT_LINK_SENT', p.payment_link); },
  rto(p, b, now) { p.status = 'RTO_CONFIRMED'; return log(p, now, 'RTO_CONFIRMED', b.reason ?? ''); },
  'opt-out'(p, _b, now) { p.opted_out = true; return log(p, now, 'CUSTOMER_OPTED_OUT', ''); },
};
function log(p: Parcel, now: Date, event: string, detail: string) { p.timeline.push({ at: now.toISOString(), event, detail }); return null; }

export function newParcel(o: { reason_code: string; language?: string | null; customer_name?: string; brand?: string; city?: string; phone?: string; line1?: string; pincode?: string }, now: Date) {
  const id = randomUUID().slice(0, 8).toUpperCase();
  const address = { line1: o.line1 ?? '108, Civil Lines', city: o.city ?? 'Mumbai', pincode: o.pincode ?? '400013' };
  const ndr = {
    ndr_id: `NDR${id}`, awb: `DLV${id}`, brand: o.brand ?? 'Wakefit', reason_code: o.reason_code, courier_remark: 'Phone switched off, no answer at door',
    attempt_no: 1, attempted_at: now.toISOString(), payment_mode: 'COD', cod_amount: 399,
    customer: { name: o.customer_name ?? 'Kavya Sharma', phone: o.phone ?? '9167021521', preferred_language: o.language ?? null },
    address, items: [{ sku: 'SKU8413', name: 'Kurta', qty: 1 }],
  };
  const parcel: Parcel = { awb: ndr.awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', cod_amount: 399, address: { ...address }, next_attempt: null, payment_link: null, opted_out: false, timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: o.reason_code }] };
  return { ndr, parcel };
}
