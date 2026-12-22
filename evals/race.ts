/** Everything at once on the same chats: customers, staff, calls, reminders and background jobs, while the TMS loses answers. */
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { runJobs } from '../src/jobs.ts';
import { startFakeTms } from '../src/testing/fake-tms.ts';
import { Tenants } from '../src/tenants.ts';
import { validDays } from '../src/time.ts';
import { TmsClient } from '../src/tms/client.ts';

const [db, tms] = await Promise.all([openDb(), startFakeTms()]);
const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 1e7, timeoutMs: 500, readBackMs: 200 }));
const engine = new Engine(db, tenants), app = buildApp({ db, engine, tenants });
const { id: tenantId } = await tenants.register('race', 'main');
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!, day = () => pick(validDays(new Date()));
Object.assign(tms.faults, { randomLose: 0.2, randomFail: 0.1 });
const chats: { id: string; awb: string }[] = [], unexpected = new Map<string, number>();
for (let i = 0; i < 60; i++) {
  const ndr = tms.addNdr({ reason_code: pick(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'COD_NOT_READY', 'CUSTOMER_REFUSED']), language: pick(['en', 'hi', 'ta']), phone: String(9400000000 + i) });
  chats.push({ id: (await engine.start({ tenantId, ndr: ndr as any, channel: 'chat' })).id, awb: ndr.awb });
}
const say = ['tomorrow evening', 'yes', 'yes', 'haan', 'cancel it', 'pay online', 'wednesday morning', 'who is this', 'B-17, Green Park, 400021', 'deliver friday afternoon', 'no'];
const acts: ((id: string) => Promise<unknown>)[] = [
  ...Array.from({ length: 9 }, () => (id: string) => engine.receive(id, Math.random() < 0.04 ? 'STOP' : pick(say), { waitMs: 3000 })),
  (id) => engine.takeOver(id, 'A'), (id) => engine.handBack(id, 'A'), (id) => engine.opsReply(id, 'A', 'staff here'), (id) => engine.remind(id), (id) => engine.startCall(id, 'A'),
  (id) => engine.callAction(id, { action: 'answer' }), (id) => engine.callAction(id, { action: 'key', key: pick(['1', '2', '3']) }),
  (id) => engine.opsWrite(id, 'A', { action: 'reattempt', payload: { date: day(), slot: 'evening' } }), () => runJobs(db, engine),
];
const t0 = Date.now(); let n = 0;
while (Date.now() - t0 < 30_000) {
  const c = pick(chats);
  await Promise.all(Array.from({ length: 6 }, () => { n++; return pick(acts)(Math.random() < 0.6 ? c.id : pick(chats).id).catch((e) => { if (e.constructor.name !== 'OpsError') unexpected.set(String(e.message).slice(0, 90), (unexpected.get(String(e.message).slice(0, 90)) ?? 0) + 1); }); }));
}
// The TMS recovers; the background job must finish whatever is left.
tms.resetFaults();
for (let i = 0; i < 12; i++) { await db.q(`update tms_writes set next_try_at = now()`); await db.q(`update decisions set created_at = created_at - interval '1 minute' where status = 'open'`); await runJobs(db, engine); }

const bad: string[] = [], one = async (sql: string) => Number((await db.q(sql))[0]!.n);
if (unexpected.size) bad.push(`unexpected errors: ${JSON.stringify([...unexpected])}`);
if (await one(`select count(*) n from decisions where status = 'open'`)) bad.push('a write was left unfinished');
for (const c of chats) for (const [event, action] of [['REATTEMPT_SCHEDULED', 'reattempt'], ['RTO_CONFIRMED', 'rto'], ['ADDRESS_UPDATED', 'address'], ['PAYMENT_LINK_SENT', 'prepaid'], ['CUSTOMER_OPTED_OUT', 'opt_out']] as const) {
  const inTms = tms.shipments.get(c.awb)!.timeline.filter((e) => e.event === event).length, ours = Number((await db.q(`select count(*) n from tms_writes w join decisions d on d.id = w.decision_id where d.conversation_id = $1 and w.action = $2 and w.status = 'done'`, [c.id, action]))[0]!.n);
  if (inTms !== ours) bad.push(`${c.awb} ${event}: ${inTms} in the TMS, ${ours} in our records`);
}
if (await one(`select count(*) n from messages m join conversations c on c.id = m.conversation_id join opt_outs o on o.conversation_id = c.id where m.direction = 'out' and m.created_at > o.at and m.id <> (select min(id) from messages x where x.conversation_id = c.id and x.direction = 'out' and x.created_at > o.at)`)) bad.push('a customer was messaged after STOP');
if (await one(`select count(*) n from (select 1 from events where kind = 'reminder_sent' group by conversation_id having count(*) > 1) x`)) bad.push('a second reminder was sent');
console.log(`${n} colliding actions on ${chats.length} chats, ${tms.calls.length} TMS calls`); console.log(bad.length ? `✕ ${bad.slice(0, 12).join('\n✕ ')}` : 'everything stayed consistent');
await app.close(); await tms.close(); await db.close(); process.exit(bad.length ? 1 : 0);
