import type { IncomingMessage, ServerResponse } from 'node:http';
import { ClaudeReader } from './agent/llm.ts';
import { buildApp, logError } from './app.ts';
import { background } from './background.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { Engine } from './engine.ts';
import { Intake } from './intake.ts';
import { Tenants } from './tenants.ts';
import { tick } from './tick.ts';

/** The same app as server.ts, started by a request instead of running all the time. */
async function start() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
  const db = await openDb({ url: config.databaseUrl }), tenants = new Tenants(db);
  const engine = new Engine(db, tenants, config.llmEnabled ? new ClaudeReader(db) : null);
  let main: Parameters<typeof tick>[2];
  if (config.intakeEnabled && config.tmsApiKey) {
    const t = await tenants.register(config.tmsApiKey, 'main');
    main = { client: t.client, intake: new Intake(db, engine, t.id, t.client) };
  }
  const app = buildApp({ db, engine, tenants, intake: main?.intake });
  app.all('/api/tick', async () => ({ did: await tick(db, engine, main) }));
  await app.ready();
  return { app, tick: () => tick(db, engine, main) };
}
let ready: ReturnType<typeof start> | undefined, lastTick = 0;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const { app, tick } = await (ready ??= start());
    if (Date.now() - lastTick > 20_000) { lastTick = Date.now(); background(tick().catch((e) => logError('tick', e))); }
    app.server.emit('request', req, res);
  } catch (e) {
    ready = undefined; // so the next request tries again
    logError('start', e);
    res.statusCode = 503; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: 'The app could not start. Check its settings.' }));
  }
}
