/** Many chats at once on ONE sandbox key, which allows 30 calls a minute. Usage: TMS_KEYS=key tsx scripts/load-check.ts */
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import { Tenants } from '../src/tenants.ts';
import { TmsClient } from '../src/tms/client.ts';
import { istDate, validDays } from '../src/time.ts';
const key = process.env.TMS_KEYS!.split(',')[0]!, N = 15, db = await openDb(), tenants = new Tenants(db), app = buildApp({ db, engine: new Engine(db, tenants), tenants, evalHooks: true });
// Shipments are created on a client of their own, as a tester would do before starting.
const maker = new TmsClient(key, { perMinute: 1000 }), awbs: string[] = [];
for (let i = 0; i < N; i++) awbs.push((await maker.createSandboxNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Load' })).awb);
const post = async (u: string, p: object) => { const t = Date.now(), r = await app.inject({ method: 'POST', url: u, payload: p }); return { code: r.statusCode, body: r.json(), s: (Date.now() - t) / 1000 }; };
const now = new Date(), date = validDays(now).find((d) => d > istDate(now))!, day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
const t0 = Date.now(), out = await Promise.all(awbs.map(async (awb) => { const a = await post('/api/eval/conversations', { awb, tms_api_key: key }); if (a.code !== 200) return `start failed ${a.code} after ${a.s.toFixed(0)}s`; await post(`/api/eval/conversations/${a.body.conversation_id}/messages`, { text: `${day} evening` }); const b = await post(`/api/eval/conversations/${a.body.conversation_id}/messages`, { text: 'yes' }); return `${/Booked/.test(b.body.messages[0]?.text) ? 'booked' : 'NOT booked'} start ${a.s.toFixed(0)}s, yes ${b.s.toFixed(0)}s`; }));
console.log(`${N} chats at once on one key, ${((Date.now() - t0) / 1000).toFixed(0)}s:\n` + out.join('\n')); process.exit(out.every((o) => o.startsWith('booked')) ? 0 : 1);
