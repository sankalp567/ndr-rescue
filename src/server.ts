import { ClaudeReader } from './agent/llm.ts';
import { buildApp, logError } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { Engine } from './engine.ts';
import { Intake } from './intake.ts';
import { runJobs } from './jobs.ts';
import { Tenants } from './tenants.ts';

const db = await openDb({ url: config.databaseUrl, dataDir: config.dataDir });
const tenants = new Tenants(db);
const engine = new Engine(db, tenants, config.llmEnabled ? new ClaudeReader(db) : null);
let intake: Intake | undefined;
if (config.intakeEnabled && config.tmsApiKey) {
  const t = await tenants.register(config.tmsApiKey, 'main');
  intake = new Intake(db, engine, t.id, t.client);
}
const app = buildApp({ db, engine, tenants, intake });
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`listening on ${config.port}; llm ${config.llmEnabled ? config.llmModel : 'off (rules only)'}; intake ${intake ? 'on' : 'off'}; eval hooks ${config.evalHooks ? 'on' : 'off'}`);

/** Repeats a job without overlapping itself; one failure never stops the next run. */
const timers = new Set<NodeJS.Timeout>();
function every(ms: number, name: string, fn: () => Promise<unknown>) {
  const go = async () => { await fn().catch((e) => logError(name, e)); if (!stopping) timers.add(setTimeout(go, ms)); };
  void go();
}
let stopping = false;
every(5_000, 'jobs', () => runJobs(db, engine));
if (intake && config.publicUrl) tenants.register(config.tmsApiKey, 'main').then((t) => t.client.registerWebhook(`${config.publicUrl}/webhooks/tms`)).then(() => console.log('webhook registered'), (e) => logError('webhook registration', e)); // the sweep still finds everything without it
if (intake) every(config.sweepMinutes * 60_000, 'sweep', () => intake!.sweep());

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, async () => {
  stopping = true;
  timers.forEach(clearTimeout);
  await app.close(); // finishes requests that are being answered
  await db.close();
  process.exit(0);
});
