import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { TmsClient } from '../src/tms/client.ts';
import { practiceFetch } from '../src/tms/practice.ts';
import { validDays } from '../src/time.ts';
import { testDb } from './db.ts';

let db: Db, tms: FakeTms, engine: Engine, app: ReturnType<typeof buildApp>, guest = '', staff = '', practiceAwb = '';
beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms()]);
  const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 400, readBackMs: 400 }));
  engine = new Engine(db, tenants);
  app = buildApp({ db, engine, tenants, opsPassword: 'test-pass', mainKey: 'k', evalHooks: true });
  const cookie = (r: any) => String(r.headers['set-cookie']).split(';')[0]!;
  guest = cookie(await app.inject({ method: 'POST', url: '/api/ops/guest', payload: {} }));
  staff = cookie(await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'Fatima', password: 'test-pass' } }));
});
afterAll(async () => { await app.close(); await tms.close(); await db.close(); });
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, cookie = guest) => { const r = await app.inject({ method, url: `/api/ops${url}`, headers: { cookie }, payload }); return { code: r.statusCode, body: r.json() }; };
const demo = async () => (await call('POST', '/demo', { reason: 'ADDRESS_ISSUE', language: 'en' })).body.id as string;

/** A chat of each kind a visitor must never see: a real customer's, a staff test and one from the contest's test hooks. */
async function hidden() {
  const { id: tenantId } = await new Tenants(db, () => null as any).register('k', 'main'), ndr = () => tms.addNdr({ reason_code: 'ADDRESS_ISSUE', language: 'en', brand: 'Secret' }) as any;
  const customer = (await engine.start({ tenantId, ndr: ndr(), channel: 'chat' })).id, own = (await call('POST', '/demo', { reason: 'ADDRESS_ISSUE', language: 'en' }, staff)).body.id;
  const hook = (await app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: ndr().awb, tms_api_key: 'k' } })).json().conversation_id;
  return [customer, own, hook] as string[];
}
const STEPS = ['takeover', 'handback', 'handled', 'remind', 'call', 'reply', 'action', 'lose-next'];

test('a visitor works a demo chat as staff would', async () => {
  const id = await demo();
  expect((await call('GET', '/me')).body).toMatchObject({ name: 'Guest', guest: true });
  expect((await call('GET', `/conversations/${id}`)).body).toMatchObject({ channel: 'eval', practice: false, mine: true, can_remind: true });
  expect((await call('POST', `/conversations/${id}/remind`, {})).code).toBe(200);
  expect((await call('GET', `/conversations/${id}`)).body.can_call).toBe(true);
  expect((await call('POST', `/conversations/${id}/call`, {})).code).toBe(200);
  expect((await call('POST', `/conversations/${id}/takeover`, {})).code).toBe(200);
  expect((await call('POST', `/conversations/${id}/reply`, { text: 'Take 10% off' })).code).toBe(422);
  expect((await call('POST', `/conversations/${id}/reply`, { text: 'Hello, how can I help?' })).code).toBe(200);
  expect((await call('POST', `/conversations/${id}/action`, { action: 'reattempt', date: validDays(new Date()).at(-1), slot: 'evening' })).body.status).toBe('done');
  expect((await call('GET', '/report')).code).toBe(200);
});
test('a visitor sees demo chats only, in the list, the numbers and by address', async () => {
  await demo();
  const secret = await hidden();
  for (const source of ['chat', 'eval']) {
    const list = (await call('GET', `/conversations?source=${source}`)).body, ids = list.rows.map((r: any) => r.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((x: string) => secret.includes(x))).toEqual([]);
    expect(list.brands).not.toContain('Secret');
    expect((await call('GET', `/metrics?source=${source}`)).body.total.contacted).toBe(list.counts.all);
  }
  for (const id of secret) {
    expect((await call('GET', `/conversations/${id}`)).code).toBe(404);
    for (const x of STEPS) expect([x, (await call('POST', `/conversations/${id}/${x}`, {})).code]).toEqual([x, 403]);
    expect((await call('GET', `/conversations/${id}`, undefined, staff)).code).toBe(200);
  }
});
test('a visitor can read but not touch another visitor’s chat, brand settings or the sample player', async () => {
  const id = await demo(), other = String((await app.inject({ method: 'POST', url: '/api/ops/guest', payload: {} })).headers['set-cookie']).split(';')[0]!;
  expect((await call('GET', `/conversations/${id}`, undefined, other)).body).toMatchObject({ id, mine: false });
  for (const x of STEPS) expect([x, (await call('POST', `/conversations/${id}/${x}`, {}, other)).code]).toEqual([x, 403]);
  const write = (path: string, payload: object, cookie?: string) => app.inject({ method: 'POST', url: `/api/chat/${id}${path}`, payload, headers: cookie ? { cookie } : {} }).then((r) => r.statusCode);
  for (const cookie of [other, undefined]) expect([await write('', { text: 'yes' }, cookie), await write('/call', { action: 'hangup' }, cookie)]).toEqual([403, 403]);
  expect([await write('', { text: 'hello' }, guest), await write('', { text: 'hello' }, staff)]).toEqual([200, 200]);
  expect((await call('GET', '/brands')).code).toBe(200);
  for (const [m, url] of [['PUT', '/brands/Plum'], ['GET', '/play'], ['POST', '/play']] as const) expect([url, (await call(m, url, m === 'GET' ? undefined : {})).code]).toEqual([url, 403]);
});
test('a visitor cannot turn their pass into a staff one', async () => {
  const [body, mac] = guest.replace('ops=', '').split('.'), s = JSON.parse(Buffer.from(body!, 'base64url').toString());
  const forged = Buffer.from(JSON.stringify({ ...s, guest: undefined })).toString('base64url');
  expect((await call('GET', '/metrics', undefined, `ops=${forged}.${mac}`)).code).toBe(401);
});
test('when the sandbox refuses changes, demos move to our copy of the TMS and say so', async () => {
  tms.faults.fail = 1e6;
  try {
    const id = await demo();
    expect((await engine.receive(id, 'House 12, MG Road, near the temple, 400021')).join()).toContain('400021');
    expect((await call('POST', `/conversations/${id}/lose-next`, {})).code).toBe(200);
    await engine.receive(id, 'yes');
    await engine.receive(id, 'tomorrow or day after, evening');
    const c = (await call('GET', `/conversations/${id}`)).body;
    expect(c).toMatchObject({ practice: true, shipment: { address: { pincode: '400021' } } });
    expect(c.decisions[0].writes[0]).toMatchObject({ status: 'done', attempts: 2 });
    const ours = (await call('POST', '/lab', { fault: 'lost' })).body, naive = (await call('POST', '/lab', { fault: 'lost', naive: true })).body;
    expect([ours.practice, ours.bookings, naive.bookings]).toEqual([true, 1, 2]);
    practiceAwb = c.awb;
  } finally { tms.resetFaults(); }
}, 20_000);
test('no key can reach the practice parcels through the test hooks', async () => {
  for (const key of ['practice', 't_practice', '']) expect((await app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: practiceAwb, tms_api_key: key } })).statusCode).toBe(key ? 404 : 400);
});
test('the practice TMS follows the sandbox: one key books once, a stale key changes nothing, bad input is refused', async () => {
  const f = practiceFetch(db), post = (path: string, body: object, key?: string) => f(`http://x/v1/${path}`, { method: 'POST', headers: key ? { 'idempotency-key': key } : {}, body: JSON.stringify(body) });
  const { awb } = await (await post('sandbox/ndr', { reason_code: 'ADDRESS_ISSUE' })).json() as any, date = validDays(new Date()).at(-1)!, read = async () => (await f(`http://x/v1/shipments/${awb}`)).json() as any;
  await Promise.all([1, 2, 3].map(() => post(`shipments/${awb}/reattempt`, { date, slot: 'evening' }, 'a')));
  expect((await read()).timeline.filter((e: any) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  const stale = await post(`shipments/${awb}/rto`, { reason: 'x' }, 'a');
  expect([stale.status, stale.headers.get('idempotent-replay'), (await read()).status]).toEqual([200, 'true', 'REATTEMPT_SCHEDULED']);
  expect((await post(`shipments/${awb}/reattempt`, { date: '2020-01-01', slot: 'evening' })).status).toBe(422);
  expect((await post(`shipments/${awb}/address`, { line1: 'House 1, Main Road', pincode: '110001' })).status).toBe(422);
  expect((await post(`shipments/${awb}/refund`, {})).status).toBe(404);
  expect((await post('shipments/NOPE/rto', {})).status).toBe(404);
});
test('the open demo has an hourly limit, and staff are not held to it', async () => {
  await db.q(`insert into guest_uses (who) select 'someone else' from generate_series(1, 150)`);
  expect((await call('POST', '/demo', { reason: 'ADDRESS_ISSUE', language: 'en' })).code).toBe(409);
  expect((await call('POST', '/demo', { reason: 'ADDRESS_ISSUE', language: 'en' }, staff)).code).toBe(200);
});
