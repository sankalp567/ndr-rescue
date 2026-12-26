import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { GeminiReader } from '../src/agent/llm.ts';
import type { Db } from '../src/db.ts';
import { testDb } from './db.ts';

let db: Db, server: Server, url: string, seen: any, busy = 0, reply: { status: number; body: string; delay?: number };
const GOOD = { intents: ['want'], language: 'hinglish', day: 'tomorrow', day_of_month: null, slot: 'evening', topic: 'none' };
const answer = (text: string, status = 'completed') => JSON.stringify({ status, steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }], usage: { total_input_tokens: 1000, total_output_tokens: 40, total_thought_tokens: 10 } });
beforeAll(async () => {
  db = await testDb();
  server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d)).on('end', () => {
      seen = { path: req.url, key: req.headers['x-goog-api-key'], body: JSON.parse(raw) };
      if (busy > 0) { busy--; res.statusCode = 503; return void res.end('{}'); }
      setTimeout(() => { res.statusCode = reply.status; res.end(reply.body); }, reply.delay ?? 0);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await db.close(); });
beforeEach(async () => { await db.q('delete from llm_calls'); });
const read = () => new GeminiReader(db, { key: 'secret-key', url, timeoutMs: 900 }).read('kal shaam ko [PHONE]', { asked: 'slot', conversationId: 'c1' });
const logged = async () => (await db.q('select * from llm_calls'))[0];

test('reads a message, asks Google not to keep it, and records the cost', async () => {
  reply = { status: 200, body: answer(JSON.stringify(GOOD)) };
  const r = await read();
  expect(r).toMatchObject({ day: { kind: 'offset', days: 1 }, slot: 'evening', source: 'llm' });
  expect(r!.intents.has('reschedule')).toBe(true);
  expect(seen).toMatchObject({ path: '/v1beta/interactions', key: 'secret-key', body: { store: false, response_format: { mime_type: 'application/json' } } });
  expect(seen.body.response_format.schema.properties.day_of_month).toEqual({ type: ['integer', 'null'] });
  expect(JSON.stringify(seen.body)).not.toContain('secret-key');
  expect(await logged()).toMatchObject({ input_tokens: 1000, output_tokens: 50, error: null });
  expect(JSON.stringify(await logged())).not.toContain('secret-key');
});
test('tries once more when Google is busy, then gives up', async () => {
  reply = { status: 200, body: answer(JSON.stringify(GOOD)) };
  busy = 1;
  expect(await read()).not.toBeNull();
  await db.q('delete from llm_calls');
  busy = 2;
  expect(await read()).toBeNull();
  expect((await logged())!.error).toBe('api 503');
});
test.each([
  ['free limit used up', { status: 429, body: '{}' }, 'api 429'],
  ['wrong key', { status: 403, body: '{}' }, 'api 403'],
  ['too slow', { status: 200, body: answer(JSON.stringify(GOOD)), delay: 1200 }, 'timeout'],
  ['cut short', { status: 200, body: answer('{"intents":', 'incomplete') }, 'no usable output (incomplete)'],
  ['not JSON', { status: 200, body: '<html>' }, 'invalid output'],
  ['made-up values', { status: 200, body: answer(JSON.stringify({ ...GOOD, intents: ['give_refund'] })) }, 'invalid output'],
])('%s: falls back to the rules and says why', async (_, r, error) => {
  reply = r;
  expect(await read()).toBeNull();
  expect((await logged())!.error).toBe(error);
});
