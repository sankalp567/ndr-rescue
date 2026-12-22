/** Prints whole conversations for reading, against the fake TMS. Usage: tsx scripts/transcript.ts [file.json] */
import { readFileSync } from 'node:fs';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { startFakeTms } from '../src/testing/fake-tms.ts';
import { TmsClient } from '../src/tms/client.ts';

const now = () => new Date('2026-12-21T10:00:00+05:30');
const [db, tms] = await Promise.all([openDb(), startFakeTms({ now })]);
const tenants = new Tenants(db, (k) => new TmsClient(k, { baseUrl: tms.url, perMinute: 1e6 }));
const app = buildApp({ db, engine: new Engine(db, tenants, null, now), tenants, evalHooks: true });
const chats: [reason: string, language: string | null, turns: string[]][] = JSON.parse(readFileSync(process.argv[2]!, 'utf8'));
for (const [reason_code, language, turns] of chats) {
  const { awb } = tms.addNdr({ reason_code, language });
  const post = async (url: string, payload: object) => (await app.inject({ method: 'POST', url, payload })).json();
  const c = await post('/api/eval/conversations', { awb, tms_api_key: 'k' });
  console.log(`\n===== ${reason_code} (${language ?? 'unknown language'})`);
  for (const text of turns) {
    console.log(`  C: ${text}`);
    for (const m of (await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text })).messages) console.log(`  A: ${m.text.replaceAll('\n', '\n     ')}`);
  }
  const s = tms.shipments.get(awb)!;
  console.log(`  -> ${s.timeline.slice(1).map((e) => `${e.event} ${e.detail}`).join('; ') || 'no change'}`);
}
await app.close(); await tms.close(); await db.close();
process.exit(0);
