import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { istDate, SLOTS } from '../time.ts';

/** A local copy of the sandbox rules we measured (design doc, section 2), with faults we can switch on. */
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

export interface FakeShipment {
  awb: string; brand: string; status: string; payment_mode: string; cod_amount: number;
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  next_attempt: { date: string; slot: string } | null; payment_link: string | null; opted_out: boolean;
  timeline: { at: string; event: string; detail: string }[];
}
const SERVED = new Set(['560038', '226010', '411021', '400021', '110016', '600020', '500032', '641012', '800012', '400013']);

export async function startFakeTms(opts: { now?: () => Date; port?: number } = {}) {
  const now = opts.now ?? (() => new Date());
  const faults = noFaults();
  const shipments = new Map<string, FakeShipment>();
  const ndrs: any[] = [];
  const replays = new Map<string, unknown>();
  const calls: { method: string; path: string; key?: string }[] = [];
  const webhooks: string[] = [];
  const app = Fastify();
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_r, body, done) => done(null, body ? JSON.parse(body as string) : {}));

  const err = (reply: any, status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
  const view = (s: FakeShipment) => ({ awb: s.awb, status: s.status, next_attempt: s.next_attempt, address: s.address, payment_mode: s.payment_mode, payment_link: s.payment_link, opted_out: s.opted_out });

  app.addHook('preHandler', async (req, reply) => {
    calls.push({ method: req.method, path: req.url, key: req.headers['idempotency-key'] as string });
    if (!req.headers.authorization) return err(reply, 401, 'UNAUTHORIZED', 'Missing key');
    if (faults.limit > 0) { faults.limit--; reply.header('retry-after', String(faults.retryAfter)); return err(reply, 429, 'RATE_LIMITED', 'Too many requests'); }
    if (faults.fail > 0) { faults.fail--; return err(reply, 500, 'INTERNAL', 'Upstream timeout'); }
    if (Math.random() < faults.randomFail) return err(reply, 500, 'INTERNAL', 'Upstream timeout');
  });

  const write = (path: string, apply: (s: FakeShipment, body: any) => [number, string, string] | null) =>
    app.post(`/v1/shipments/:awb/${path}`, async (req, reply) => {
      const s = shipments.get((req.params as any).awb);
      if (!s) return err(reply, 404, 'NOT_FOUND', 'No such shipment');
      const key = req.headers['idempotency-key'] as string | undefined;
      let body: unknown;
      if (key && replays.has(key)) {
        reply.header('idempotent-replay', 'true');
        body = replays.get(key);
      } else {
        const bad = apply(s, req.body);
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
  const log = (s: FakeShipment, event: string, detail: string) => s.timeline.push({ at: now().toISOString(), event, detail });

  write('reattempt', (s, b) => {
    if (s.opted_out) return [409, 'OPTED_OUT', 'Customer opted out of messages'];
    if (!(b.date >= istDate(now()) && b.date <= istDate(now(), 3)) || new Date(`${b.date}T00:00:00Z`).getUTCDay() === 0) return [422, 'BAD_DATE', 'date out of range'];
    if (!SLOTS.includes(b.slot)) return [422, 'BAD_SLOT', 'slot must be morning, afternoon or evening'];
    s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: b.date, slot: b.slot }; log(s, 'REATTEMPT_SCHEDULED', `${b.date} ${b.slot}`);
    return null;
  });
  write('address', (s, b) => {
    if (!/^\d{6}$/.test(b.pincode ?? '')) return [422, 'BAD_PINCODE', 'pincode must be 6 digits'];
    if (!SERVED.has(b.pincode)) return [422, 'NOT_SERVICEABLE', 'We do not deliver to this pincode'];
    if ((b.line1 ?? '').length < 5) return [422, 'BAD_ADDRESS', 'line1 is required'];
    s.address = { line1: b.line1, landmark: b.landmark || null, city: b.city || s.address.city, pincode: b.pincode };
    log(s, 'ADDRESS_UPDATED', `${b.line1}, ${b.pincode}`);
    return null;
  });
  write('payment-mode', (s) => { s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.dellivery.example/${s.awb}`; log(s, 'PAYMENT_LINK_SENT', s.payment_link); return null; });
  write('rto', (s, b) => { s.status = 'RTO_CONFIRMED'; log(s, 'RTO_CONFIRMED', b.reason ?? ''); return null; });
  write('opt-out', (s) => { s.opted_out = true; log(s, 'CUSTOMER_OPTED_OUT', ''); return null; });

  app.get('/v1/shipments/:awb', async (req, reply) => {
    const s = shipments.get((req.params as any).awb);
    return s ? s : err(reply, 404, 'NOT_FOUND', 'No such shipment');
  });
  app.get('/v1/pincodes/:pin', async (req) => {
    const pin = (req.params as any).pin;
    return { pincode: pin, valid: /^\d{6}$/.test(pin), serviceable: SERVED.has(pin) };
  });
  app.get('/v1/ndr', async (req) => {
    const { awb, page = '1', per_page = '50' } = req.query as any;
    const statusOf = (n: any) => ({ ...n, status: shipments.get(n.awb)!.status === 'NDR' ? 'open' : 'closed' });
    const rows = (awb ? ndrs.filter((n) => n.awb === awb).map(statusOf) : ndrs.map(statusOf).filter((n) => n.status === ((req.query as any).status ?? 'open')));
    const size = Math.min(Number(per_page), 50), p = Number(page);
    return { data: rows.slice((p - 1) * size, p * size), page: p, per_page: size, total: rows.length, next_page: p * size < rows.length ? p + 1 : null };
  });
  app.post('/v1/sandbox/ndr', async (req, reply) => reply.code(201).send(addNdr(req.body as any)));
  app.post('/v1/webhooks', async (req) => { webhooks.push((req.body as any).url); return req.body; });

  function addNdr(o: { reason_code: string; language?: string | null; customer_name?: string; brand?: string; city?: string; phone?: string; line1?: string; pincode?: string }) {
    const id = randomUUID().slice(0, 8).toUpperCase();
    const address = { line1: o.line1 ?? '108, Civil Lines', city: o.city ?? 'Mumbai', pincode: o.pincode ?? '400013' };
    const ndr = {
      ndr_id: `NDR${id}`, awb: `DLV${id}`, brand: o.brand ?? 'Wakefit', reason_code: o.reason_code, courier_remark: 'Phone switched off, no answer at door',
      attempt_no: 1, attempted_at: now().toISOString(), payment_mode: 'COD', cod_amount: 399,
      customer: { name: o.customer_name ?? 'Kavya Sharma', phone: o.phone ?? '9167021521', preferred_language: o.language ?? null },
      address, items: [{ sku: 'SKU8413', name: 'Kurta', qty: 1 }],
    };
    ndrs.push(ndr);
    shipments.set(ndr.awb, { awb: ndr.awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', cod_amount: 399, address: { ...address }, next_attempt: null, payment_link: null, opted_out: false, timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: o.reason_code }] });
    return ndr;
  }

  const url = await app.listen({ port: opts.port ?? 0, host: '127.0.0.1' });
  return { url, webhooks, faults, shipments, ndrs, calls, addNdr, resetFaults: () => Object.assign(faults, noFaults()), close: () => app.close() };
}
export type FakeTms = Awaited<ReturnType<typeof startFakeTms>>;
