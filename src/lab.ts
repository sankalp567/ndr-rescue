import { Engine } from './engine.ts';
import type { Db } from './db.ts';
import type { Tenants } from './tenants.ts';
import { TmsClient } from './tms/client.ts';
import { PRACTICE } from './tms/practice.ts';
import { istDate, validDays } from './time.ts';
import { randomUUID } from 'node:crypto';

export const FAULTS = ['lost', 'lost_twice', 'error'] as const;
export type Fault = (typeof FAULTS)[number];
export interface LabCall { ms: number; key: string; tms: string; we_saw: string }
export interface LabRun { awb: string; practice: boolean; conversation_id?: string; calls: LabCall[]; bookings: number; timeline: { at: string; event: string; detail: string }[]; chat: { from: 'customer' | 'agent'; text: string }[] }

/**
 * Breaks real calls to the TMS on purpose. The write really reaches it; only our copy of the answer is thrown away.
 * `naive` shows the usual mistake: trying again with a new key.
 */
export async function runLab(db: Db, tenants: Tenants, key: string, fault: Fault, naive: boolean, demo?: string): Promise<LabRun> {
  const { tenantId, client: real, ndr } = await tenants.testParcel(key, { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Failure Lab' });
  const started = Date.now(), calls: LabCall[] = [];
  let left = fault === 'lost_twice' ? 2 : 1;
  const lossy: typeof fetch = async (url, init) => {
    const idem = new Headers(init?.headers).get('idempotency-key');
    if (!idem) return real.fetch(url, init);
    const note = (tms: string, we_saw: string) => calls.push({ ms: Date.now() - started, key: idem.slice(0, 8), tms, we_saw });
    if (left > 0 && fault === 'error') { left--; note('Never received it', 'Error 500'); return new Response('{}', { status: 500 }); }
    const res = await real.fetch(url, init);
    const did = !res.ok ? `Answered ${res.status}` : res.headers.get('idempotent-replay') ? 'Recognised the key, booked nothing new' : 'Booked the delivery';
    if (left > 0 && res.ok) { left--; await res.text(); note(did, 'No answer'); throw new TypeError('response lost'); }
    note(did, res.ok ? 'Booking confirmed' : `Error ${res.status}`);
    return res;
  };
  const client = new TmsClient(key, { baseUrl: real.baseUrl, limiter: real.limiter, fetch: lossy });
  const now = new Date(), date = validDays(now).find((d) => d > istDate(now))!;
  const run: LabRun = { awb: ndr.awb, practice: tenantId === PRACTICE, calls, bookings: 0, timeline: [], chat: [] };

  if (naive) {
    for (let i = 0, ok = false; !ok && i < 5; i++) ok = (await client.write(ndr.awb, 'reattempt', { date, slot: 'evening' }, randomUUID(), Date.now() + 40_000)).kind === 'ok';
  } else {
    const engine = new Engine(db, { client: async () => client });
    const { id } = await engine.start({ tenantId, ndr, channel: 'eval', demo });
    run.conversation_id = id;
    const day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
    for (const text of [`${day} evening please`, 'Yes, correct']) {
      run.chat.push({ from: 'customer', text });
      for (const t of await engine.receive(id, text, { waitMs: 40_000 })) run.chat.push({ from: 'agent', text: t });
    }
  }
  run.timeline = (await real.shipment(ndr.awb)).timeline ?? [];
  run.bookings = run.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').length;
  return run;
}
