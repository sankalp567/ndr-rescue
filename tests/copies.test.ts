import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Intake } from '../src/intake.ts';
import { take, withLock } from '../src/locks.ts';
import { Player } from '../src/play.ts';
import { Tenants } from '../src/tenants.ts';
import { startFakeTms, type FakeTms } from '../src/testing/fake-tms.ts';
import { tick } from '../src/tick.ts';
import { TmsClient } from '../src/tms/client.ts';
import { testDb } from './db.ts';

/** Vercel may run several copies of the app at once. They share the database and nothing else. */
let db: Db, tms: FakeTms;
beforeAll(async () => { [db, tms] = await Promise.all([testDb(), startFakeTms()]); });
afterAll(async () => { await tms.close(); await db.close(); });
const copy = () => {
  const shared: Db = { ...db, shared: true }, tenants = new Tenants(shared, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 500, readBackMs: 300 }));
  return { tenants, engine: new Engine(shared, tenants) };
};

test('the same yes reaching three copies at once books once, even when the TMS loses its answer', async () => {
  const copies = [copy(), copy(), copy()], { id: tenantId } = await copies[0]!.tenants.register('copies', 'main');
  for (let round = 0; round < 5; round++) {
    const ndr = tms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', phone: String(9500000000 + round) });
    const { id } = await copies[0]!.engine.start({ tenantId, ndr: ndr as any, channel: 'chat' });
    await copies[1]!.engine.receive(id, 'tomorrow evening');
    tms.faults.lose = 1;
    await Promise.all(copies.map((c) => c.engine.receive(id, 'yes')));
    expect(tms.shipments.get(ndr.awb)!.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  }
  expect(await db.q(`select 1 from locks where name like 'chat:%'`)).toHaveLength(0);
});
test('a lock lets one in at a time and is given back after an error', async () => {
  let inside = 0, most = 0;
  const work = () => withLock(db, 'x', async () => { most = Math.max(most, ++inside); await new Promise((r) => setTimeout(r, 15)); inside--; });
  await Promise.all([work(), work(), work(), work()]);
  expect(most).toBe(1);
  await expect(withLock(db, 'x', async () => { throw new Error('no'); })).rejects.toThrow('no');
  expect(await take(db, 'x', 'me', 0)).toBe(true);
});
test('background jobs run once however many copies ask', async () => {
  const a = copy(), b = copy(), { id, client } = await a.tenants.register('copies', 'main'), main = { client, intake: new Intake(db, a.engine, id, client) };
  const did = (await Promise.all([tick(db, a.engine, main), tick(db, b.engine, main), tick(db, a.engine, main)])).flat();
  expect(did.sort()).toEqual(['jobs', 'sweep']);
});
test('progress of the sample customers is visible from every copy', async () => {
  const a = copy(), b = copy(), { id, client } = await a.tenants.register('copies', 'main');
  await new Player(a.engine, db).start(id, client, () => {}, 3);
  const seen = new Player(b.engine, db);
  expect((await seen.state()).total).toBe(3);
  for (let i = 0; i < 200 && (await seen.state()).running; i++) await new Promise((r) => setTimeout(r, 25));
  expect(await seen.state()).toMatchObject({ done: 3, failed: 0, running: false });
});
