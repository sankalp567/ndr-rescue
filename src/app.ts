import Fastify from 'fastify';
import { config } from './config.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import type { Intake } from './intake.ts';
import { redact } from './agent/mask.ts';
import { chatRoutes } from './routes/chat.ts';
import { opsRoutes } from './routes/ops.ts';
import { sessions } from './session.ts';
import { background } from './background.ts';
import { evalRoutes } from './routes/eval.ts';
import type { Tenants } from './tenants.ts';

export const logError = (where: string, e: unknown) => console.error(where, redact(e instanceof Error ? `${e.name}: ${(e as any).code ?? ''} ${e.message}` : String(e)));

export function buildApp(o: { db: Db; engine: Engine; tenants: Tenants; intake?: Intake; evalHooks?: boolean; opsPassword?: string; mainKey?: string }) {
  // Behind the host's proxy, trustProxy gives each visitor their own address, so one person's wrong passwords don't lock out everyone.
  // No request logging: URLs and bodies can hold customer data.
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, routerOptions: { ignoreTrailingSlash: true }, trustProxy: process.env.NODE_ENV === 'production' });
  // JSON sent without a content type, or as text, is still JSON.
  app.addContentTypeParser(['text/plain', 'application/x-www-form-urlencoded', '*'], { parseAs: 'string' }, (_req, body, done) => { try { done(null, body ? JSON.parse(body as string) : {}); } catch { done(Object.assign(new Error('not JSON'), { statusCode: 400, code: 'INVALID_JSON' })); } });
  app.setErrorHandler((e: any, req, reply) => {
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.code ?? 'bad request' });
    logError(`${req.method} ${req.routeOptions.url}`, e);
    return reply.code(500).send({ error: 'internal error' });
  });
  app.get('/healthz', async () => { await o.db.q('select 1'); return { ok: true, llm: config.llmEnabled }; });
  const opsPassword = o.opsPassword ?? config.opsPassword;
  const session = sessions(opsPassword ?? '');
  chatRoutes(app, o.db, o.engine, session);
  if (o.evalHooks ?? config.evalHooks) evalRoutes(app, o.engine, o.tenants);
  if (opsPassword) opsRoutes(app, { db: o.db, engine: o.engine, tenants: o.tenants, sessions: session, password: opsPassword, mainKey: o.mainKey ?? config.tmsApiKey });
  if (o.intake) app.post('/webhooks/tms', async (req) => {
    background(o.intake!.webhook(req.body).catch((e) => logError('webhook', e))); // answer at once; the sweep covers failures
    return { ok: true };
  });
  return app;
}
