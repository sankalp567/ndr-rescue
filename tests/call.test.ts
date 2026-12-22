import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { Engine, OpsError } from '../src/engine.ts';
import { runJobs } from '../src/jobs.ts';
import { Tenants } from '../src/tenants.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { validDays } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';
import { testDb } from './db.ts';

let db: Db, tms: FakeTms, engine: Engine, app: ReturnType<typeof buildApp>, tenantId: string, phone = 9300000000;
beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms()]);
  const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 400, readBackMs: 400 }));
  engine = new Engine(db, tenants);
  tenantId = (await tenants.register('k', 'main')).id;
  app = buildApp({ db, engine, tenants, evalHooks: false });
});
afterAll(async () => { await app.close(); await tms.close(); await db.close(); });
beforeEach(() => tms.resetFaults());

async function silentCustomer(reason_code = 'CUSTOMER_NOT_REACHABLE', brand = 'Plum', language = 'en') {
  const ndr = tms.addNdr({ reason_code, language, brand, phone: String(phone++) });
  const { id } = await engine.start({ tenantId, ndr: ndr as any, channel: 'chat' });
  const call = async (action: string, key?: string) => (await app.inject({ method: 'POST', url: `/api/chat/${id}/call`, payload: { action, key } })).json().screen;
  const row = async () => (await db.q(`select status, needs_ops, ops_reason from conversations where id = $1`, [id]))[0]!;
  const age = () => db.q(`update conversations set last_outbound_at = now() - interval '2 hours' where id = $1`, [id]);
  return { id, call, row, age, ship: () => tms.shipments.get(ndr.awb)!, status: async () => (await db.q(`select status from calls where conversation_id = $1`, [id]))[0]?.status };
}

test('pressing keys books a delivery once, even if the TMS loses its answer', async () => {
  const c = await silentCustomer();
  await engine.remind(c.id); await engine.startCall(c.id, 'Fatima');
  expect((await c.call('answer')).say).toContain('Plum');
  await c.call('key', '1');
  const days = validDays(new Date()), day = await c.call('key', String(days.length));
  expect(day.options.map((o: any) => o.key)).toEqual(['1', '2', '3']);
  const confirm = await c.call('key', '3');
  expect(confirm.say).toMatch(/evening/);
  expect(c.ship().next_attempt).toBeNull();
  tms.faults.lose = 1;
  const end = await c.call('key', '1');
  expect(end).toMatchObject({ over: true, say: expect.stringContaining('Booked') });
  expect(c.ship().next_attempt).toEqual({ date: days.at(-1), slot: 'evening' });
  expect(c.ship().timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
});
test('a return needs confirming, and "change it" goes back to the menu', async () => {
  const c = await silentCustomer('CUSTOMER_REFUSED');
  await engine.remind(c.id); await engine.startCall(c.id, 'x'); await c.call('answer');
  expect((await c.call('key', '2')).options).toHaveLength(2);
  expect((await c.call('key', '2')).options).toHaveLength(4);
  await c.call('key', '2');
  await c.call('key', '1');
  expect(c.ship().status).toBe('RTO_CONFIRMED');
});
test('9 opts out, 3 reaches staff, and a wrong key repeats the menu', async () => {
  const a = await silentCustomer(), b = await silentCustomer();
  for (const c of [a, b]) { await engine.remind(c.id); await engine.startCall(c.id, 'x'); await c.call('answer'); }
  expect((await a.call('key', '7')).options).toHaveLength(4);
  await a.call('key', '9');
  expect(a.ship().opted_out).toBe(true);
  await b.call('key', '3');
  expect(await b.row()).toMatchObject({ needs_ops: true, ops_reason: 'asked_for_human' });
});
test('typing STOP while it rings ends the call, and nobody can call again', async () => {
  const c = await silentCustomer();
  await engine.remind(c.id); await engine.startCall(c.id, 'x');
  await engine.receive(c.id, 'STOP');
  expect(await c.status()).toBe('ended');
  expect(await c.call('answer')).toBeNull();
  await expect(engine.startCall(c.id, 'x')).rejects.toBeInstanceOf(OpsError);
});
test('no call before the reminder, after a reply, or twice', async () => {
  const c = await silentCustomer();
  await expect(engine.startCall(c.id, 'x')).rejects.toBeInstanceOf(OpsError);
  await engine.remind(c.id); await engine.startCall(c.id, 'x');
  await expect(engine.startCall(c.id, 'x')).rejects.toBeInstanceOf(OpsError);
});
test('off by default: the chat goes to staff. Switched on: one call, then staff', async () => {
  const off = await silentCustomer('CUSTOMER_NOT_REACHABLE', 'Snitch'), on = await silentCustomer('CUSTOMER_NOT_REACHABLE', 'Mamaearth');
  await db.q(`insert into brand_configs (brand, voice_call) values ('Mamaearth', true)`);
  for (const c of [off, on]) { await engine.remind(c.id); await c.age(); }
  await runJobs(db, engine);
  expect([await off.status(), (await off.row()).needs_ops, await on.status(), (await on.row()).needs_ops]).toEqual([undefined, true, 'ringing', false]);
  await db.q(`update calls set created_at = now() - interval '1 minute' where conversation_id = $1`, [on.id]);
  await runJobs(db, engine);
  expect([await on.status(), (await on.row()).ops_reason]).toEqual(['missed', 'no_reply']);
});
test('a call abandoned halfway still reaches staff', async () => {
  const c = await silentCustomer('CUSTOMER_NOT_REACHABLE', 'Mamaearth');
  await engine.remind(c.id); await c.age(); await runJobs(db, engine); await c.call('answer');
  await db.q(`update calls set created_at = now() - interval '6 minutes' where conversation_id = $1`, [c.id]);
  await runJobs(db, engine);
  expect((await c.row()).needs_ops).toBe(true);
});
test('the call speaks the customer\'s language and never says a name, phone or address', async () => {
  const said: string[] = [];
  for (const [language, script] of [['hi', /[\u0900-\u097f]/], ['ta', /[\u0b80-\u0bff]/]] as const) {
    const c = await silentCustomer('ADDRESS_ISSUE', 'Plum', language);
    await engine.remind(c.id); await engine.startCall(c.id, 'x');
    for (const [a, k] of [['answer'], ['key', '1'], ['key', '2'], ['key', '1'], ['key', '1']] as [string, string?][]) {
      const heard = (await c.call(a, k)).say;
      expect(heard).toMatch(script);
      said.push(heard);
    }
  }
  for (const secret of ['Kavya', 'Civil', '400013', String(phone - 1)]) expect(said.join(' ')).not.toContain(secret);
});
