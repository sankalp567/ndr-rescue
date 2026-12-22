import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { testDb } from './db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { validDays } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';

let db: Db, tms: FakeTms, engine: Engine, app: ReturnType<typeof buildApp>, tenantId: string, cookie = '', phone = 9100000000;
beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms()]);
  const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 400, readBackMs: 400 }));
  engine = new Engine(db, tenants);
  tenantId = (await tenants.register('k', 'main')).id;
  app = buildApp({ db, engine, tenants, opsPassword: 'test-pass', mainKey: 'k', evalHooks: false });
  const r = await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'Fatima', password: 'test-pass' } });
  cookie = String(r.headers['set-cookie']).split(';')[0]!;
});
afterAll(async () => { await app.close(); await tms.close(); await db.close(); });
const api = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/ops${url}`, headers: { cookie }, payload }); return { code: r.statusCode, body: r.json() }; };
async function chat(reason_code = 'CUSTOMER_NOT_REACHABLE', brand = 'Plum') {
  const ndr = tms.addNdr({ reason_code, language: 'en', phone: String(phone++), brand });
  const { id } = await engine.start({ tenantId, ndr: ndr as any, channel: 'chat' });
  return { id, awb: ndr.awb, messages: async () => (await db.q(`select author, body from messages where conversation_id = $1 order by id`, [id])) as { author: string; body: string }[] };
}

test('nothing is readable without signing in, and forged sessions fail', async () => {
  for (const url of ['/conversations', '/metrics', '/brands', '/me', '/report']) expect((await app.inject({ url: `/api/ops${url}` })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'x', password: 'nope' } })).statusCode).toBe(401);
  const body = Buffer.from(JSON.stringify({ name: 'x', until: Date.now() + 1e9 })).toString('base64url');
  expect((await app.inject({ url: '/api/ops/me', headers: { cookie: `ops=${body}.AAAA` } })).statusCode).toBe(401);
});
test('takeover silences the agent; staff can reply; hand back resumes the agent', async () => {
  const c = await chat();
  expect((await api('POST', `/conversations/${c.id}/reply`, { text: 'hi' })).code).toBe(409);
  await api('POST', `/conversations/${c.id}/takeover`);
  expect(await engine.receive(c.id, 'tomorrow evening')).toEqual([]);
  expect((await api('GET', `/conversations/${c.id}`)).body).toMatchObject({ status: 'human', assignee: 'Fatima', needs_ops: true });
  await api('POST', `/conversations/${c.id}/reply`, { text: 'Hello, this is Fatima.' });
  expect((await c.messages()).at(-1)).toEqual({ author: 'ops', body: 'Hello, this is Fatima.' });
  await api('POST', `/conversations/${c.id}/handback`);
  expect((await engine.receive(c.id, 'tomorrow evening'))[0]).toContain('Reply YES');
});
test('staff are warned before promising money', async () => {
  const c = await chat();
  await api('POST', `/conversations/${c.id}/takeover`);
  const r = await api('POST', `/conversations/${c.id}/reply`, { text: 'I can give you 10% off' });
  expect(r.code).toBe(422);
  expect(await c.messages()).toHaveLength(1);
});
test('STOP works during takeover, and staff cannot message afterwards', async () => {
  const c = await chat();
  await api('POST', `/conversations/${c.id}/takeover`);
  await engine.receive(c.id, 'STOP');
  expect(tms.shipments.get(c.awb)!.opted_out).toBe(true);
  expect((await api('POST', `/conversations/${c.id}/reply`, { text: 'wait' })).code).toBe(409);
  expect((await api('POST', `/conversations/${c.id}/takeover`)).code).toBe(409);
});
test('a staff booking survives a lost response and is written once', async () => {
  const c = await chat();
  await api('POST', `/conversations/${c.id}/takeover`);
  tms.faults.lose = 1;
  const date = validDays(new Date()).at(-1)!;
  expect((await api('POST', `/conversations/${c.id}/action`, { action: 'reattempt', date, slot: 'evening' })).body).toEqual({ status: 'done' });
  expect(tms.shipments.get(c.awb)!.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  expect((await api('POST', `/conversations/${c.id}/action`, { action: 'reattempt', date: '2020-01-01', slot: 'evening' })).code).toBe(409);
});
test('the detail explains a booking: words, reading, attempts and TMS result', async () => {
  const c = await chat();
  await engine.receive(c.id, 'tomorrow evening please, or any day after');
  tms.faults.lose = 1;
  await engine.receive(c.id, 'yes');
  const d = (await api('GET', `/conversations/${c.id}`)).body;
  expect(d.decisions).toHaveLength(1);
  expect(d.decisions[0].writes[0]).toMatchObject({ action: 'reattempt', status: 'done', attempts: 2, tms: { status: 'REATTEMPT_SCHEDULED' } });
  expect(d.messages.find((m: any) => m.id === d.decisions[0].message_id).body).toBe('yes');
  expect(d.timeline.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['customer_contacted', 'message_understood', 'customer_confirmed', 'tms_write_retry', 'tms_write_done']));
});
test('list filters, counts and metrics agree', async () => {
  const c = await chat('COD_NOT_READY', 'Snitch');
  const all = (await api('GET', '/conversations')).body, snitch = (await api('GET', '/conversations?brand=Snitch&reason=COD_NOT_READY')).body;
  expect(snitch.rows.map((r: any) => r.id)).toEqual([c.id]);
  expect((await api('GET', `/conversations?q=${c.awb}`)).body.counts.all).toBe(1);
  expect((await api('GET', '/conversations?q=%25')).body.counts.all).toBe(0);
  const m = (await api('GET', '/metrics')).body;
  expect(m.total.contacted).toBe(all.counts.all);
  expect(m.total.rescued).toBe(all.counts.booked);
  expect(m.total.median_seconds).toBeGreaterThanOrEqual(0);
  expect((await api('GET', '/conversations?view=nope')).code).toBe(400);
});
test('sample customers are played as test chats, not as customers', async () => {
  const live = (await api('GET', '/metrics')).body.total.contacted;
  const before = (await api('GET', '/metrics?source=eval')).body.total.contacted;
  await api('POST', '/play', {});
  for (let i = 0; i < 200 && (await api('GET', '/play')).body.running; i++) await new Promise((r) => setTimeout(r, 25));
  expect((await api('GET', '/play')).body).toMatchObject({ total: 12, done: 12, failed: 0, running: false });
  expect((await api('GET', '/metrics?source=eval')).body.total.contacted - before).toBe(12);
  expect((await api('GET', '/metrics')).body.total.contacted).toBe(live);
});
test('the reminder button sends one reminder, never two', async () => {
  const c = await chat();
  expect((await api('GET', `/conversations/${c.id}`)).body.can_remind).toBe(true);
  expect((await api('POST', `/conversations/${c.id}/remind`)).code).toBe(200);
  expect((await api('POST', `/conversations/${c.id}/remind`)).code).toBe(409);
  expect(await c.messages()).toHaveLength(2);
  expect((await api('GET', `/conversations/${c.id}`)).body.can_remind).toBe(false);
});
test('marking a chat as handled clears it from the queue', async () => {
  const c = await chat();
  await engine.receive(c.id, 'I want to talk to a human');
  expect((await api('GET', `/conversations?view=needs&q=${c.awb}`)).body.rows).toHaveLength(1);
  await api('POST', `/conversations/${c.id}/handled`);
  expect((await api('GET', `/conversations?view=needs&q=${c.awb}`)).body.rows).toHaveLength(0);
});
test('failure lab: our queue books once, a simple retry books twice', async () => {
  const ours = (await api('POST', '/lab', { fault: 'lost' })).body, naive = (await api('POST', '/lab', { fault: 'lost', naive: true })).body;
  expect([ours.bookings, naive.bookings]).toEqual([1, 2]);
  expect(new Set(ours.calls.map((c: any) => c.key)).size).toBe(1);
  expect((await api('POST', '/lab', { fault: 'lost_twice' })).body.bookings).toBe(1);
});
test('breaking the TMS during a demo still ends in one booking, and only works on test chats', async () => {
  const { id } = (await api('POST', '/demo', { reason: 'CUSTOMER_NOT_REACHABLE', language: 'en' })).body;
  await engine.receive(id, 'tomorrow evening');
  expect((await api('POST', `/conversations/${id}/lose-next`, {})).code).toBe(200);
  await engine.receive(id, 'yes');
  const d = (await api('GET', `/conversations/${id}`)).body;
  expect(d.decisions[0].writes[0]).toMatchObject({ status: 'done', attempts: 2 });
  expect(tms.shipments.get(d.awb)!.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  expect((await api('POST', `/conversations/${(await chat()).id}/lose-next`, {})).code).toBe(409);
});
test('customers who never replied are not mixed with those asking for a person', async () => {
  const quiet = await chat('CUSTOMER_NOT_REACHABLE', 'Quiet'), loud = await chat('CUSTOMER_NOT_REACHABLE', 'Quiet');
  await engine.handOff(quiet.id, 'no_reply');
  await engine.receive(loud.id, 'I want to talk to a human');
  const list = (await api('GET', '/conversations?brand=Quiet')).body;
  expect(list.counts).toMatchObject({ needs: 1, silent: 1 });
  expect(list.rows[0].id).toBe(loud.id);
});
test('a demo chat starts in the chosen language, and signing out ends the session', async () => {
  const { id } = (await api('POST', '/demo', { reason: 'ADDRESS_ISSUE', language: 'ta' })).body;
  expect((await api('GET', `/conversations/${id}`)).body).toMatchObject({ channel: 'eval', language: 'ta' });
  const r = await app.inject({ method: 'POST', url: '/api/ops/logout', headers: { cookie }, payload: {} });
  expect(String(r.headers['set-cookie'])).toContain('Max-Age=0');
});
test('brand settings change what the agent may do and how it sounds', async () => {
  await api('PUT', '/brands/Wakefit', { tone: 'formal', allowed: ['reattempt'], languages: ['en'] });
  const c = await chat('CUSTOMER_REFUSED', 'Wakefit');
  expect((await c.messages())[0]!.body).not.toContain('Kavya');
  await engine.receive(c.id, 'cancel it');
  expect((await db.q(`select ops_reason from conversations where id = $1`, [c.id]))[0]!.ops_reason).toBe('return_not_allowed_by_brand');
  expect((await api('PUT', '/brands/Wakefit', { tone: 'rude', allowed: [], languages: [] })).code).toBe(400);
});
