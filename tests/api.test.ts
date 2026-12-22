import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { testDb } from './db.ts';
import { Engine } from '../src/engine.ts';
import { Intake } from '../src/intake.ts';
import { runJobs } from '../src/jobs.ts';
import { Tenants } from '../src/tenants.ts';
import { type FakeTms, startFakeTms } from '../src/testing/fake-tms.ts';
import { TmsClient } from '../src/tms/client.ts';
import type { LlmReader } from '../src/agent/llm.ts';
import type { Reading } from '../src/agent/types.ts';

let db: Db, tms: FakeTms, tenants: Tenants, engine: Engine, app: ReturnType<typeof buildApp>;
const seenByLlm: string[] = [];
let llmAnswer: Reading | null = null;
const llm: LlmReader = { read: async (m) => { seenByLlm.push(m); return llmAnswer; } };

beforeAll(async () => {
  [db, tms] = await Promise.all([testDb(), startFakeTms()]);
  tenants = new Tenants(db, (key) => new TmsClient(key, { baseUrl: tms.url, perMinute: 10_000, timeoutMs: 400, readBackMs: 400 }));
  engine = new Engine(db, tenants, llm);
  app = buildApp({ db, engine, tenants, evalHooks: true });
});
afterAll(async () => { await app.close(); await tms.close(); await db.close(); });
beforeEach(() => { tms.resetFaults(); llmAnswer = null; });

const post = async (url: string, payload: object) => { const r = await app.inject({ method: 'POST', url, payload }); return { code: r.statusCode, body: r.json() }; };
async function begin(reason_code = 'CUSTOMER_NOT_REACHABLE', language: string | null = 'en') {
  const { awb } = tms.addNdr({ reason_code, language });
  const { body } = await post('/api/eval/conversations', { awb, tms_api_key: 'key-1' });
  const say = async (text: string): Promise<string[]> => (await post(`/api/eval/conversations/${body.conversation_id}/messages`, { text })).body.messages.map((m: any) => m.text);
  return { awb, id: body.conversation_id as string, body, say, ship: () => tms.shipments.get(awb)!, events: (e: string) => tms.shipments.get(awb)!.timeline.filter((x) => x.event === e).length };
}

test('eval API has the exact shape in the brief', async () => {
  const c = await begin();
  expect(Object.keys(c.body).sort()).toEqual(['conversation_id', 'messages']);
  expect(c.body.messages).toEqual([{ text: expect.stringContaining('Dellivery') }]);
  expect((await post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'key-1' })).code).toBe(404);
  expect((await post('/api/eval/conversations', { awb: 'x' })).code).toBe(400);
  expect((await post('/api/eval/conversations/nope/messages', { text: 'x' })).code).toBe(404);
});
test('eval hooks do not exist unless switched on', async () => {
  const off = buildApp({ db, engine, tenants, evalHooks: false });
  expect((await off.inject({ method: 'POST', url: '/api/eval/conversations', payload: {} })).statusCode).toBe(404);
});
test('a lost response still ends in one booking, and the customer is told it is done', async () => {
  const c = await begin();
  await c.say('tomorrow evening please');
  tms.faults.lose = 2;
  const [reply] = await c.say('Yes, correct');
  expect(c.events('REATTEMPT_SCHEDULED')).toBe(1);
  expect(reply).toContain('Booked');
});
test('the test API forgives small slips in how it is called', async () => {
  const { awb } = tms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' }), payload = { awb, tms_api_key: 'key-1' };
  for (const r of [{ url: '/api/eval/conversations/', payload }, { url: '/api/eval/conversations', payload: { ...payload, awb: ` ${awb.toLowerCase()} ` } }, { url: '/api/eval/conversations', payload: JSON.stringify(payload), headers: { 'content-type': 'text/plain' } }])
    expect((await app.inject({ method: 'POST', ...r })).json().conversation_id).toBeTruthy();
  expect((await app.inject({ method: 'POST', url: '/api/eval/conversations', payload: '{oops', headers: { 'content-type': 'application/json' } })).statusCode).toBe(400);
});
test('an LLM that is wrong cannot turn a no into a booking', async () => {
  const c = await begin();
  await c.say('tomorrow evening');
  llmAnswer = { intents: new Set(['confirm']), lang: 'en', day: null, slot: null, address: {}, source: 'llm' };
  await c.say('no no that does not suit me at all');
  expect(c.events('REATTEMPT_SCHEDULED')).toBe(0);
});
test('odd invisible characters do not break a reply', async () => {
  const c = await begin();
  expect(await c.say('tomorrow\u0000 evening\u0007')).toHaveLength(1);
});
test('two "yes" messages at the same moment book once', async () => {
  const c = await begin();
  await c.say('tomorrow evening please');
  await Promise.all([c.say('yes'), c.say('yes'), c.say('ok yes')]);
  expect(c.events('REATTEMPT_SCHEDULED')).toBe(1);
});
test('address is written after yes, then the slot is asked for and booked', async () => {
  const c = await begin('ADDRESS_ISSUE');
  await c.say('Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40002');
  expect((await c.say('Sorry, it is 400021'))[0]).toContain('400021');
  const after = await c.say('Yes, correct');
  expect(c.ship().address).toEqual({ line1: 'Flat 302, Shanti Apartments, Sector 21', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' });
  expect(after).toHaveLength(2);
  await c.say('tomorrow morning'); await c.say('yes');
  expect(c.ship().next_attempt?.slot).toBe('morning');
});
test('STOP: opt-out in the TMS, one confirmation, then silence, without silencing other test shipments', async () => {
  const c = await begin();
  expect(await c.say('STOP')).toHaveLength(1);
  expect(c.ship().opted_out).toBe(true);
  expect(await c.say('hello?')).toEqual([]);
  expect((await post('/api/eval/conversations', { awb: c.awb, tms_api_key: 'key-1' })).body.messages).toEqual([]);
  expect((await begin()).body.messages).toHaveLength(1);
});
test('replies follow the customer\'s language', async () => {
  const c = await begin('CUSTOMER_NOT_REACHABLE', null);
  expect(c.body.messages[0].text).toMatch(/We tried to deliver[\s\S]*नमस्ते/);
  expect((await c.say('நாளை மாலை வாருங்கள்'))[0]).toMatch(/[\u0b80-\u0bff]/);
  expect((await c.say('haan sahi hai'))[0]).toContain('Book ho gaya');
});
test('during an outage the customer is not told it is booked; it completes later, once', async () => {
  const { id: tenantId } = await tenants.register('key-1', 'eval');
  const ndr = tms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', phone: '9000000001' });
  const { id } = await engine.start({ tenantId, ndr, channel: 'chat' });
  await engine.receive(id, 'tomorrow evening');
  tms.faults.fail = 10_000;
  const [reply] = await engine.receive(id, 'yes', { waitMs: 600 });
  expect(reply).toContain("isn't confirmed yet");
  expect(reply).not.toContain('Booked');
  tms.resetFaults();
  await db.q(`update tms_writes set next_try_at = now()`); await db.q(`update decisions set created_at = now() - interval '1 minute'`);
  await runJobs(db, engine);
  const msgs = await db.q(`select body from messages where conversation_id = $1 order by id desc limit 1`, [id]);
  expect(msgs[0]!.body).toContain('Booked');
  expect(tms.shipments.get(ndr.awb)!.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
}, 15_000);
test('one reminder, then ops; a real phone opt-out covers every shipment', async () => {
  const { id: tenantId, client } = await tenants.register('key-1', 'eval');
  const intake = new Intake(db, engine, tenantId, client);
  const ndr = tms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', phone: '9000000002' });
  expect(await intake.accept(ndr as any, 'webhook')).toBe(true);
  expect(await intake.accept(ndr as any, 'sweep')).toBe(false);
  const [c] = await db.q(`select id from conversations where awb = $1`, [ndr.awb]);
  const age = () => db.q(`update conversations set last_outbound_at = now() - interval '2 hours' where id = $1`, [c!.id]);
  const count = async () => (await db.q(`select 1 from messages where conversation_id = $1`, [c!.id])).length;
  await age(); await runJobs(db, engine); expect(await count()).toBe(2);
  await age(); await runJobs(db, engine); await runJobs(db, engine); expect(await count()).toBe(2);
  expect((await db.q(`select needs_ops, ops_reason from conversations where id = $1`, [c!.id]))[0]).toEqual({ needs_ops: true, ops_reason: 'no_reply' });
  await engine.receive(c!.id, 'STOP');
  const other = tms.addNdr({ reason_code: 'ADDRESS_ISSUE', phone: '9000000002' });
  expect((await engine.start({ tenantId, ndr: other as any, channel: 'chat' })).messages).toEqual([]);
});
test('two copies of the app receiving the same NDR contact the customer once', async () => {
  const { id, client } = await tenants.register('key-1', 'eval');
  const other = new Engine(db, tenants), ndr = tms.addNdr({ reason_code: 'ADDRESS_ISSUE', phone: '9000000004' }) as any;
  await Promise.all([engine, other, engine, other].map((e) => new Intake(db, e, id, client).accept(ndr, 'sweep')));
  expect(await db.q(`select 1 from conversations where awb = $1`, [ndr.awb])).toHaveLength(1);
});
test('the webhook address is registered, even if the TMS fails at first', async () => {
  tms.faults.fail = 2;
  await (await tenants.register('key-1', 'eval')).client.registerWebhook('https://app.example/webhooks/tms');
  expect(tms.webhooks).toEqual(['https://app.example/webhooks/tms']);
});
test('the sweep finds an NDR whose webhook never came', async () => {
  const { id, client } = await tenants.register('key-1', 'eval');
  const ndr = tms.addNdr({ reason_code: 'COD_NOT_READY', phone: '9000000003' });
  await new Intake(db, engine, id, client).sweep();
  expect(await db.q(`select 1 from conversations where awb = $1`, [ndr.awb])).toHaveLength(1);
});
test('personal data never reaches the LLM or the logs, and the LLM reading is used', async () => {
  seenByLlm.length = 0;
  const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
  const c = await begin('CUSTOMER_NOT_REACHABLE');
  await c.say('I am Kavya Sharma, call 9876543210, not at Civil Lines');
  await c.say('my address is Flat 9, Rose Villa, 400021 near City Mall');
  const sent = seenByLlm.join('\n') + JSON.stringify(logs.mock.calls) + JSON.stringify(await db.q(`select detail from events where conversation_id = $1`, [c.id]));
  for (const secret of ['Kavya', 'Sharma', '9876543210', 'Civil', 'Rose', 'City Mall', '400021']) expect(sent).not.toContain(secret);
  expect(seenByLlm).toHaveLength(1);
  logs.mockRestore();
  const d = await begin();
  llmAnswer = { intents: new Set(['reschedule']), lang: 'en', day: { kind: 'offset', days: 2 }, slot: 'morning', address: {}, source: 'llm' };
  expect((await d.say('the day following the next one, before noon'))[0]).toContain('morning');
});
test('stored TMS keys are encrypted', async () => {
  expect(JSON.stringify(await db.q(`select * from tenants`))).not.toContain('key-1');
});
