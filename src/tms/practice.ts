import type { Db } from '../db.ts';
import { TmsClient } from './client.ts';
import { CHANGES, newParcel, type Parcel, pincode, view } from './rules.ts';

/** The tenant that uses the practice TMS. Real keys become "t_<hash>", so none can reach it. */
export const PRACTICE = 't_practice';

/**
 * Our own copy of the TMS, kept in our database, for demos while the sandbox isn't accepting changes.
 * It sits behind the ordinary client, so the agent runs exactly the same code: same keys, same retries, same checks.
 */
export const practiceClient = (db: Db) => new TmsClient('practice', { baseUrl: 'http://practice.invalid', perMinute: 100_000, fetch: practiceFetch(db) });

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const refuse = (status: number, code: string, message: string) => answer(status, { error: { code, message } });

export function practiceFetch(db: Db): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input)), [, , kind, id, change] = url.pathname.split('/').map(decodeURIComponent), body = init?.body ? JSON.parse(String(init.body)) : {};
    if (init?.method !== 'POST') {
      if (kind === 'pincodes') return answer(200, pincode(id ?? ''));
      const [row] = await db.q(`select ndr, parcel from practice_parcels where awb = $1`, [kind === 'ndr' ? url.searchParams.get('awb') : id]);
      if (kind === 'ndr') return answer(200, { data: row ? [{ ...row.ndr, status: row.parcel.status === 'NDR' ? 'open' : 'closed' }] : [], next_page: null });
      return row ? answer(200, row.parcel) : refuse(404, 'NOT_FOUND', 'No such shipment');
    }
    if (kind === 'sandbox') {
      const { ndr, parcel } = newParcel(body, new Date());
      await db.q(`insert into practice_parcels (awb, ndr, parcel) values ($1,$2,$3)`, [ndr.awb, JSON.stringify(ndr), JSON.stringify(parcel)]);
      return answer(201, ndr);
    }
    const key = new Headers(init.headers).get('idempotency-key'), apply = CHANGES[change ?? ''];
    if (kind !== 'shipments' || !apply) return refuse(404, 'NOT_FOUND', 'No such path');
    return db.tx(async (t) => {
      // Locked, so two requests with one key can't both be "first".
      const [row] = await t.q(`select parcel, replays from practice_parcels where awb = $1 for update`, [id]);
      if (!row) return refuse(404, 'NOT_FOUND', 'No such shipment');
      if (key && row.replays[key]) return answer(200, row.replays[key], { 'idempotent-replay': 'true' });
      const parcel = row.parcel as Parcel, no = apply(parcel, body, new Date());
      if (no) return refuse(...no);
      const seen = view(parcel);
      await t.q(`update practice_parcels set parcel = $2, replays = $3 where awb = $1`, [id, JSON.stringify(parcel), JSON.stringify(key ? { ...row.replays, [key]: seen } : row.replays)]);
      return answer(200, seen);
    });
  };
}
