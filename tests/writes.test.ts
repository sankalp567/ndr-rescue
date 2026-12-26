import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db.ts';
import { testDb } from './db.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { RateLimiter, TmsClient } from '../src/tms/client.ts';
import { DecisionPending, dueDecisions, openDecision, type PlannedWrite, runDecision } from '../src/tms/writes.ts';
import { validDays } from '../src/time.ts';

let db: Db, tms: FakeTms, client: TmsClient, n = 0;
beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms()]);
  await db.q(`insert into tenants (id, key_cipher, kind) values ('t','x','test')`);
});
afterAll(async () => { await tms.close(); await db.close(); });
beforeEach(() => { tms.resetFaults(); client = new TmsClient('k', { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 300, readBackMs: 400 }); });

const day = () => validDays(new Date()).at(-1)!;
const slot = (s = 'evening'): PlannedWrite => ({ action: 'reattempt', payload: { date: day(), slot: s } });
async function setup(writes: PlannedWrite[]) {
  const { awb } = tms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE' });
  const conv = `c${n++}`;
  await db.q(`insert into conversations (id, tenant_id, ndr_id, awb, channel, brand, reason_code, status, state, shipment) values ($1,'t','n',$2,'chat','b','r','active','{}','{}')`, [conv, awb]);
  const open = (w = writes) => openDecision(db, { conversationId: conv, tenantId: 't', awb, detail: {}, writes: w });
  return { awb, open, id: await open(), booked: () => tms.shipments.get(awb)!.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').length };
}
const soon = (ms = 8000) => Date.now() + ms;

for (const [name, fault] of [
  ['response lost after the write landed', { lose: 1 }],
  ['response lost three times', { lose: 3 }],
  ['write landed but answered 500', { loseAs500: 2 }],
  ['500 before the write', { fail: 3 }],
  ['429 with Retry-After', { limit: 1, retryAfter: 1 }],
] as const)
  test(`${name}: exactly one booking`, async () => {
    const s = await setup([slot()]);
    Object.assign(tms.faults, fault);
    const r = await runDecision(db, client, s.id, soon());
    expect(r.status).toBe('done');
    expect(s.booked()).toBe(1);
  });

test('a hanging response is retried with the same key', async () => {
  const s = await setup([slot()]);
  tms.faults.delayMs = 600;
  setTimeout(() => (tms.faults.delayMs = 0), 350);
  expect((await runDecision(db, client, s.id, soon())).status).toBe('done');
  expect(s.booked()).toBe(1);
});
test('two workers on one decision still book once', async () => {
  const s = await setup([slot()]);
  await Promise.all([1, 2, 3].map(() => runDecision(db, client, s.id, soon())));
  expect(s.booked()).toBe(1);
});
test('a second decision is refused while the first is unfinished', async () => {
  const s = await setup([slot()]);
  await expect(s.open()).rejects.toBeInstanceOf(DecisionPending);
});
test('an outage leaves it open, and the background job finishes it once', async () => {
  const s = await setup([slot()]);
  tms.faults.fail = 1000;
  expect((await runDecision(db, client, s.id, soon(500))).status).toBe('open');
  tms.resetFaults();
  await db.q(`update tms_writes set next_try_at = now(), created_at = now() - interval '1 minute'`);
  await db.q(`update decisions set created_at = now() - interval '1 minute' where id = $1`, [s.id]);
  expect((await dueDecisions(db)).map((d) => d.id)).toContain(s.id);
  expect((await runDecision(db, client, s.id, soon())).status).toBe('done');
  expect(s.booked()).toBe(1);
});
test('in an outage the customer is not kept waiting until the deadline', async () => {
  const s = await setup([slot()]), started = Date.now();
  tms.faults.fail = 1000;
  const r = await runDecision(db, client, s.id, soon(80_000));
  tms.resetFaults();
  expect(r.status).toBe('open');
  expect(r.writes[0]!.attempts).toBe(8);
  expect(Date.now() - started).toBeLessThan(35_000);
}, 40_000);
test('a crash after the write landed does not book again', async () => {
  const s = await setup([slot()]);
  const [w] = await db.q(`select * from tms_writes where decision_id = $1`, [s.id]);
  await client.write(s.awb, 'reattempt', w!.payload, w!.idem_key, soon()); // landed, then we "crashed" before saving
  expect((await runDecision(db, client, s.id, soon())).status).toBe('done');
  expect(s.booked()).toBe(1);
});
test('a silent replay is not mistaken for success', async () => {
  const s = await setup([{ action: 'rto', payload: { reason: 'x' } }]);
  const [w] = await db.q(`select * from tms_writes where decision_id = $1`, [s.id]);
  await client.write(s.awb, 'reattempt', { date: day(), slot: 'evening' }, w!.idem_key, soon());
  const r = await runDecision(db, client, s.id, soon(1500));
  expect(r.status).toBe('open');
  expect(tms.shipments.get(s.awb)!.status).toBe('REATTEMPT_SCHEDULED');
});
test('address then slot run in order, and a rejected address stops the slot', async () => {
  const address = { line1: 'B-17, Green Park Extension', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' };
  const ok = await setup([{ action: 'address', payload: address }, slot()]);
  expect((await runDecision(db, client, ok.id, soon())).status).toBe('done');
  expect(tms.shipments.get(ok.awb)!.address.pincode).toBe('400021');
  const bad = await setup([{ action: 'address', payload: { ...address, pincode: '999999' } }, slot()]);
  const r = await runDecision(db, client, bad.id, soon());
  expect(r.status).toBe('rejected');
  expect(r.writes[0]!.last_error).toBe('NOT_SERVICEABLE');
  expect(bad.booked()).toBe(0);
});
test('limiter: writes jump the queue and polling keeps to its share', async () => {
  const l = new RateLimiter(4, 200, 0.5);
  const order: string[] = [];
  const t0 = Date.now();
  await Promise.all([...[1, 2, 3].map(() => l.take(2).then(() => order.push('poll'))), l.take(0).then(() => order.push('write'))]);
  expect(order.slice(0, 3)).toEqual(['poll', 'poll', 'write']);
  expect(Date.now() - t0).toBeGreaterThan(150);
});
test('pagination walks every page through failures', async () => {
  const t = await startFakeTms();
  for (let i = 0; i < 120; i++) t.addNdr({ reason_code: 'ADDRESS_ISSUE' });
  t.faults.fail = 2;
  const seen = new Set<string>();
  for await (const page of new TmsClient('k', { baseUrl: t.url, perMinute: 10_000 }).listNdrs()) for (const x of page) seen.add(x.ndr_id);
  expect(seen.size).toBe(120);
  await t.close();
});
