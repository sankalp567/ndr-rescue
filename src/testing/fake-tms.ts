import Fastify from 'fastify';
import { CHANGES, newParcel, type Parcel, pincode, view } from '../tms/rules.ts';

/** A local TMS with the sandbox's rules, and faults we can switch on. */
export interface Faults {
  /** Apply the write, then drop the connection. Counts down. */
  lose: number;
  /** Apply the write, then answer 500. Counts down. */
  loseAs500: number;
  /** Fail before doing anything. Counts down. */
  fail: number;
  /** Answer 429 with this Retry-After. Counts down. */
  limit: number;
  retryAfter: number;
  /** Share of requests of each kind to disturb at random, 0 to 1. */
  randomLose: number;
  randomFail: number;
  /** Hold every write response back this long. */
  delayMs: number;
}
const noFaults = (): Faults => ({ lose: 0, loseAs500: 0, fail: 0, limit: 0, retryAfter: 1, randomLose: 0, randomFail: 0, delayMs: 0 });

export async function startFakeTms(opts: { now?: () => Date; port?: number } = {}) {
  const now = opts.now ?? (() => new Date());
  const faults = noFaults();
  const shipments = new Map<string, Parcel>();
  const ndrs: any[] = [];
  const replays = new Map<string, unknown>();
  const calls: { method: string; path: string; key?: string }[] = [];
  const webhooks: string[] = [];
  const app = Fastify();
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_r, body, done) => done(null, body ? JSON.parse(body as string) : {}));

  const err = (reply: any, status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });

  app.addHook('preHandler', async (req, reply) => {
    calls.push({ method: req.method, path: req.url, key: req.headers['idempotency-key'] as string });
    if (!req.headers.authorization) return err(reply, 401, 'UNAUTHORIZED', 'Missing key');
    if (faults.limit > 0) { faults.limit--; reply.header('retry-after', String(faults.retryAfter)); return err(reply, 429, 'RATE_LIMITED', 'Too many requests'); }
    if (faults.fail > 0) { faults.fail--; return err(reply, 500, 'INTERNAL', 'Upstream timeout'); }
    if (Math.random() < faults.randomFail) return err(reply, 500, 'INTERNAL', 'Upstream timeout');
  });

  const write = (path: string) =>
    app.post(`/v1/shipments/:awb/${path}`, async (req, reply) => {
      const s = shipments.get((req.params as any).awb);
      if (!s) return err(reply, 404, 'NOT_FOUND', 'No such shipment');
      const key = req.headers['idempotency-key'] as string | undefined;
      let body: unknown;
      if (key && replays.has(key)) {
        reply.header('idempotent-replay', 'true');
        body = replays.get(key);
      } else {
        const bad = CHANGES[path]!(s, req.body, now());
        if (bad) return err(reply, ...bad);
        body = structuredClone(view(s));
        if (key) replays.set(key, body);
      }
      if (faults.delayMs) await new Promise((r) => setTimeout(r, faults.delayMs));
      if (faults.loseAs500 > 0) { faults.loseAs500--; return err(reply, 500, 'INTERNAL', 'Upstream timeout'); }
      if (faults.lose > 0 || Math.random() < faults.randomLose) {
        if (faults.lose > 0) faults.lose--;
        reply.hijack(); req.raw.socket.destroy(); return;
      }
      return body;
    });
  for (const path of Object.keys(CHANGES)) write(path);

  app.get('/v1/shipments/:awb', async (req, reply) => {
    const s = shipments.get((req.params as any).awb);
    return s ? s : err(reply, 404, 'NOT_FOUND', 'No such shipment');
  });
  app.get('/v1/pincodes/:pin', async (req) => pincode((req.params as any).pin));
  app.get('/v1/ndr', async (req) => {
    const { awb, page = '1', per_page = '50' } = req.query as any;
    const statusOf = (n: any) => ({ ...n, status: shipments.get(n.awb)!.status === 'NDR' ? 'open' : 'closed' });
    const rows = (awb ? ndrs.filter((n) => n.awb === awb).map(statusOf) : ndrs.map(statusOf).filter((n) => n.status === ((req.query as any).status ?? 'open')));
    const size = Math.min(Number(per_page), 50), p = Number(page);
    return { data: rows.slice((p - 1) * size, p * size), page: p, per_page: size, total: rows.length, next_page: p * size < rows.length ? p + 1 : null };
  });
  app.post('/v1/sandbox/ndr', async (req, reply) => reply.code(201).send(addNdr(req.body as any)));
  app.post('/v1/webhooks', async (req) => { webhooks.push((req.body as any).url); return req.body; });

  function addNdr(o: Parameters<typeof newParcel>[0]) {
    const { ndr, parcel } = newParcel(o, now());
    ndrs.push(ndr);
    shipments.set(ndr.awb, parcel);
    return ndr;
  }

  const url = await app.listen({ port: opts.port ?? 0, host: '127.0.0.1' });
  return { url, webhooks, faults, shipments, ndrs, calls, addNdr, resetFaults: () => Object.assign(faults, noFaults()), close: () => app.close() };
}
export type FakeTms = Awaited<ReturnType<typeof startFakeTms>>;
