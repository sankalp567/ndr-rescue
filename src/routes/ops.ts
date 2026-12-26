import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { asset } from '../paths.ts';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mentionsMoneyBack } from '../agent/rules.ts';
import { LANGS } from '../agent/types.ts';
import { logError } from '../app.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { type Engine, OpsError, TONES } from '../engine.ts';
import { FAULTS, runLab } from '../lab.ts';
import { Player } from '../play.ts';
import { same, type Session, type Sessions } from '../session.ts';
import { hash, type Tenants } from '../tenants.ts';
import { SLOTS, validDays } from '../time.ts';
import { TmsError } from '../tms/client.ts';
import { PRACTICE } from '../tms/practice.ts';

const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'COD_NOT_READY', 'CUSTOMER_REFUSED'] as const;
const VIEWS: Record<string, string> = {
  all: 'true', needs: `c.needs_ops and c.ops_reason is distinct from 'no_reply'`, silent: `c.needs_ops and c.ops_reason = 'no_reply'`, staff: `c.status = 'human'`, waiting: `c.status = 'active' and not c.needs_ops`,
  booked: `c.shipment->>'status' = 'REATTEMPT_SCHEDULED'`, returned: `c.shipment->>'status' = 'RTO_CONFIRMED'`, opted_out: `c.status = 'opted_out'`,
};
const Source = z.enum(['chat', 'eval']).default('chat');
const List = z.object({
  source: Source, view: z.enum(Object.keys(VIEWS) as [string, ...string[]]).default('all'), reason: z.enum(REASONS).optional(), brand: z.string().max(80).optional(),
  language: z.enum([...LANGS, 'unknown']).optional(), q: z.string().trim().max(60).optional(), offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
const Brand = z.object({ tone: z.enum(TONES), allowed: z.array(z.enum(['reattempt', 'address', 'prepaid', 'rto'])), languages: z.array(z.enum(LANGS)).min(1), voice_call: z.boolean().default(false) });
const Action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reattempt'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), slot: z.enum(SLOTS) }), z.object({ action: z.literal('rto') })]);
/** Made-up customers for test parcels, so a list of them can be read. */
const NAMES = ['Kavya Sharma', 'Rohan Gupta', 'Meena Subramanian', 'Farah Siddiqui', 'Neha Patil', 'Joseph Thomas', 'Divya Nair', 'Harpreet Gill'];
/** All a visitor without the password may do. Anything new is closed to them until it is added here. */
const paths = (...list: string[]) => new Set(list.map((x) => x.replace(' ', ' /api/ops')));
const GUEST_MAY = paths('GET /me', 'POST /logout', 'POST /demo', 'POST /lab', 'GET /report', 'GET /conversations', 'GET /conversations/:id', 'GET /metrics', 'GET /brands');
/** And only on a chat they started themselves. They can read other visitors' demo chats, but not step into them. */
const GUEST_MAY_ON_OWN = paths(...['takeover', 'handback', 'handled', 'remind', 'call', 'reply', 'action', 'lose-next'].map((x) => `POST /conversations/:id/${x}`));
/** Test parcels per hour, for one internet address (an office may share one) and for all of them. Each one can cost LLM calls. */
const GUEST_LIMIT = { each: 60, all: 150 };

export function opsRoutes(app: FastifyInstance, o: { db: Db; engine: Engine; tenants: Tenants; sessions: Sessions; password: string; mainKey: string }) {
  const { db, engine } = o;
  const open = (reply: FastifyReply, s: Omit<Session, 'until'>) => reply.header('set-cookie', o.sessions.cookie(s)).send({ name: s.name });
  const failures = new Map<string, { n: number; until: number }>();

  app.post('/api/ops/login', async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(1).max(40), password: z.string().max(200) }).safeParse(req.body);
    const f = failures.get(req.ip);
    if (f && f.n >= 10 && f.until > Date.now()) return reply.code(429).send({ error: 'Too many tries. Wait 5 minutes.' });
    if (!b.success) return reply.code(400).send({ error: 'Enter your name and the password.' });
    if (!same(b.data.password, o.password)) {
      failures.set(req.ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 300_000 });
      return reply.code(401).send({ error: 'That password is wrong.' });
    }
    failures.delete(req.ip);
    return open(reply, { name: b.data.name });
  });
  if (config.guestDemo) app.post('/api/ops/guest', async (_req, reply) => open(reply, { name: 'Guest', guest: randomUUID() }));

  app.register(async (r) => {
    r.decorateRequest('ops', '');
    r.addHook('onRequest', async (req, reply) => {
      const s = o.sessions.read(req);
      if (!s) return reply.code(401).send({ error: 'Sign in first.' });
      if (s.guest) {
        const asked = `${req.method} ${req.routeOptions.url}`, own = GUEST_MAY_ON_OWN.has(asked);
        if (!own && !GUEST_MAY.has(asked)) return reply.code(403).send({ error: 'Sign in to use this.' });
        if (own && !(await db.q(`select 1 from conversations where id = $1 and demo = $2`, [(req.params as any).id, s.guest])).length) return reply.code(403).send({ error: 'You can only step into chats you started. Start one under Try it.' });
      }
      (req as any).ops = s;
    });
    const guest = (req: FastifyRequest) => ((req as any).ops as Session).guest;
    /** Which chats this person may see. Visitors get the open demo's, whatever they ask for. */
    const scope = (req: FastifyRequest, source: string) => ({ where: guest(req) ? 'c.channel = $1 and c.demo is not null' : 'c.channel = $1', source: guest(req) ? 'eval' : source });
    const spend = async (req: FastifyRequest) => {
      if (!guest(req)) return;
      const me = hash(req.ip), [n] = await db.q(`select count(*)::int as all, count(*) filter (where who = $1)::int as mine from guest_uses where at > now() - interval '1 hour'`, [me]);
      if (n!.mine >= GUEST_LIMIT.each || n!.all >= GUEST_LIMIT.all) throw new OpsError('The open demo has reached its limit for this hour. Try again later, or sign in.');
      await db.q(`insert into guest_uses (who) values ($1)`, [me]);
    };
    r.setErrorHandler((e: any, req, reply) => {
      if (e instanceof OpsError) return reply.code(409).send({ error: e.message });
      if (e instanceof z.ZodError || (e.statusCode && e.statusCode < 500)) return reply.code(400).send({ error: 'That request is not valid.' });
      if (e instanceof TmsError) return reply.code(503).send({ error: 'The TMS is not answering. Try again in a minute.' });
      logError(`${req.method} ${req.routeOptions.url}`, e);
      return reply.code(500).send({ error: 'Something went wrong on our side. Try again.' });
    });
    const by = (req: FastifyRequest) => ((req as any).ops as Session).name, id = (req: FastifyRequest) => (req.params as any).id as string;

    r.get('/me', async (req) => ({ name: by(req), guest: Boolean(guest(req)), days: validDays(new Date()), llm: config.llmEnabled ? config.llmModel : null }));
    r.post('/logout', async (_req, reply) => reply.header('set-cookie', o.sessions.end()).send({ ok: true }));

    r.get('/conversations', async (req) => {
      const f = List.parse(req.query), s = scope(req, f.source), p: unknown[] = [s.source], where = [s.where];
      const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replaceAll('?', `$${p.length}`)); };
      if (f.reason) add('c.reason_code = ?', f.reason);
      if (f.brand) add('c.brand = ?', f.brand);
      if (f.language === 'unknown') where.push('c.language is null'); else if (f.language) add('c.language = ?', f.language);
      if (f.q) add('(c.awb ilike ? or c.customer_name ilike ? or c.phone like ?)', `%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
      const base = where.join(' and ');
      const [rows, [counts], brands] = await Promise.all([
        db.q(`select c.id, c.awb, c.brand, c.reason_code, c.language, c.status, c.outcome, c.needs_ops, c.ops_reason, c.assignee, c.customer_name, c.created_at,
                c.shipment->>'status' as tms_status, m.body as last_body, m.author as last_author, m.created_at as last_at
              from conversations c left join lateral (select body, author, created_at from messages where conversation_id = c.id order by id desc limit 1) m on true
              where ${base} and ${VIEWS[f.view]} order by (${VIEWS.needs}) desc, (c.last_inbound_at is not null) desc, coalesce(c.last_inbound_at, c.created_at) desc, c.id limit 50 offset ${f.offset}`, p),
        db.q(`select ${Object.entries(VIEWS).map(([k, sql]) => `count(*) filter (where ${sql})::int as ${k}`).join(', ')} from conversations c where ${base}`, p),
        db.q(`select distinct brand from conversations c where ${s.where} order by 1`, [s.source]),
      ]);
      return { rows, counts, brands: brands.map((b) => b.brand) };
    });

    r.get('/conversations/:id', async (req, reply) => {
      const [c] = await db.q(`select * from conversations where id = $1`, [id(req)]);
      if (!c || (guest(req) && !c.demo)) return reply.code(404).send({ error: 'This chat no longer exists.' });
      const [messages, timeline, decisions, llm] = await Promise.all([
        db.q(`select id, direction, author, body, created_at from messages where conversation_id = $1 order by id`, [c.id]),
        db.q(`select id, kind, detail, at from events where tenant_id = $1 and awb = $2 and (conversation_id = $3 or conversation_id is null) order by id`, [c.tenant_id, c.awb, c.id]),
        db.q(`select d.id, d.status, d.message_id, d.detail, d.created_at, d.done_at, json_agg(json_build_object('action', w.action, 'payload', w.payload, 'status', w.status, 'attempts', w.attempts, 'key', left(w.idem_key, 8), 'last_error', w.last_error,
                'tms', case when w.response is null then null else json_build_object('status', w.response->'status', 'next_attempt', w.response->'next_attempt', 'address', w.response->'address', 'payment_mode', w.response->'payment_mode', 'opted_out', w.response->'opted_out') end) order by w.seq) as writes
              from decisions d join tms_writes w on w.decision_id = d.id where d.conversation_id = $1 group by d.id order by d.created_at`, [c.id]),
        db.q(`select message_id, model, prompt, output, usd, ms, error from llm_calls where conversation_id = $1 order by id`, [c.id]),
      ]);
      const { ndr, tone: _, ...shipment } = c.shipment;
      return {
        id: c.id, awb: c.awb, brand: c.brand, channel: c.channel, practice: c.tenant_id === PRACTICE, mine: !guest(req) || c.demo === guest(req), reason_code: c.reason_code, language: c.language, status: c.status, needs_ops: c.needs_ops, ops_reason: c.ops_reason, assignee: c.assignee,
        customer_name: c.customer_name, phone: c.phone, created_at: c.created_at, resolved_at: c.resolved_at, reminded_at: c.reminded_at,
        can_call: c.status === 'active' && !c.resolved_at && c.reminded_at && (!c.last_inbound_at || c.last_inbound_at < c.last_outbound_at) && !(await db.q(`select 1 from calls where conversation_id = $1`, [c.id])).length,
        can_remind: c.status === 'active' && !c.reminded_at && !c.resolved_at && (!c.last_inbound_at || c.last_inbound_at < c.last_outbound_at),
        shipment, ndr: { remark: ndr.courier_remark, attempt_no: ndr.attempt_no, attempted_at: ndr.attempted_at, amount: ndr.cod_amount, items: ndr.items, address: ndr.address }, messages, timeline, decisions, llm,
      };
    });
    r.post('/conversations/:id/takeover', async (req) => { await engine.takeOver(id(req), by(req)); return { ok: true }; });
    r.post('/conversations/:id/handback', async (req) => { await engine.handBack(id(req), by(req)); return { ok: true }; });
    r.post('/conversations/:id/handled', async (req) => { await engine.dismiss(id(req), by(req)); return { ok: true }; });
    r.post('/conversations/:id/remind', async (req) => {
      if (!(await engine.remind(id(req)))) throw new OpsError('No reminder sent. Each customer gets one at most, and only while we are waiting for them.');
      return { ok: true };
    });
    r.post('/conversations/:id/call', async (req) => { await engine.startCall(id(req), by(req)); return { ok: true }; });
    r.post('/conversations/:id/reply', async (req, reply) => {
      const b = z.object({ text: z.string().trim().min(1).max(2000), sure: z.boolean().default(false) }).parse(req.body);
      if (!b.sure && mentionsMoneyBack(b.text)) return reply.code(422).send({ warning: 'This mentions a discount, refund or free delivery. Dellivery may not promise any of these.' });
      await engine.opsReply(id(req), by(req), b.text);
      return { ok: true };
    });
    r.post('/conversations/:id/action', async (req) => {
      const a = Action.parse(req.body);
      return { status: await engine.opsWrite(id(req), by(req), a.action === 'rto' ? { action: 'rto', payload: { reason: 'Return confirmed by NDR desk' } } : { action: 'reattempt', payload: { date: a.date, slot: a.slot } }) };
    });

    r.get('/metrics', async (req) => {
      const { where, source } = scope(req, z.object({ source: Source }).parse(req.query).source);
      const sums = `count(*) filter (where last_outbound_at is not null)::int as contacted, count(*) filter (where last_inbound_at is not null)::int as replied, count(resolved_at)::int as resolved,
        count(*) filter (where shipment->>'status' = 'REATTEMPT_SCHEDULED')::int as rescued, count(*) filter (where shipment->>'status' = 'RTO_CONFIRMED')::int as returned`;
      const group = (col: string) => db.q(`select ${col} as name, ${sums} from conversations c where ${where} group by 1 order by 2 desc`, [source]);
      const [[total], byReason, byLanguage, handovers, [llm], [sent]] = await Promise.all([
        db.q(`select ${sums}, count(*) filter (where status = 'opted_out')::int as opted_out, count(*) filter (where needs_ops and ops_reason is distinct from 'no_reply')::int as needs_ops, percentile_cont(0.5) within group (order by extract(epoch from resolved_at - created_at)) filter (where resolved_at is not null) as median_seconds from conversations c where ${where}`, [source]),
        group('reason_code'), group(`coalesce(language, 'unknown')`),
        db.q(`select e.detail->>'reason' as name, count(distinct e.conversation_id)::int as n from events e join conversations c on c.id = e.conversation_id where ${where} and e.kind = 'needs_ops' group by 1 order by 2 desc`, [source]),
        db.q(`select count(*)::int as calls, coalesce(sum(usd), 0)::float8 as usd from llm_calls l join conversations c on c.id = l.conversation_id where ${where}`, [source]),
        db.q(`select count(*)::int as n from messages m join conversations c on c.id = m.conversation_id where ${where} and m.direction = 'out'`, [source]),
      ]);
      return { total, byReason, byLanguage, handovers, cost: { llm_usd: llm!.usd, llm_calls: llm!.calls, messages: sent!.n, usd_inr: config.usdInr, message_fee_inr: config.messageFeeInr } };
    });

    r.get('/brands', async () => db.q(
      `select n.brand, coalesce(b.tone, 'friendly') as tone, coalesce(b.allowed, '["reattempt","address","prepaid","rto"]') as allowed, coalesce(b.languages, '["en","hinglish","hi","ta"]') as languages, coalesce(b.voice_call, false) as voice_call
       from (select distinct brand from conversations union select brand from brand_configs) n left join brand_configs b on b.brand = n.brand order by 1`));
    r.put('/brands/:id', async (req) => {
      const b = Brand.parse(req.body);
      await db.q(`insert into brand_configs (brand, tone, allowed, languages, voice_call) values ($1,$2,$3,$4,$5) on conflict (brand) do update set tone = excluded.tone, allowed = excluded.allowed, languages = excluded.languages, voice_call = excluded.voice_call`,
        [id(req), b.tone, JSON.stringify(b.allowed), JSON.stringify(b.languages), b.voice_call]);
      return { ok: true };
    });

    // --- things a visitor can try, on the sandbox or on our practice TMS when the sandbox is down
    let labBusy = false;
    r.post('/lab', async (req) => {
      const b = z.object({ fault: z.enum(FAULTS), naive: z.boolean().default(false) }).parse(req.body);
      if (labBusy) throw new OpsError('A test is already running. Wait for it to finish.');
      await spend(req);
      labBusy = true;
      try { return await runLab(db, o.tenants, o.mainKey, b.fault, b.naive, guest(req)); } finally { labBusy = false; }
    });
    r.post('/demo', async (req) => {
      const b = z.object({ reason: z.enum(REASONS), language: z.enum(LANGS) }).parse(req.body);
      await spend(req);
      const { tenantId, ndr } = await o.tenants.testParcel(o.mainKey, { reason_code: b.reason, language: b.language, customer_name: NAMES[randomInt(NAMES.length)]! });
      return { id: (await engine.start({ tenantId, ndr, channel: 'eval', demo: guest(req) })).id };
    });
    const player = new Player(engine, db, o.tenants);
    r.get('/play', () => player.state());
    r.post('/play', async () => player.start(o.mainKey, (e) => logError('play', e)));
    r.post('/conversations/:id/lose-next', async (req) => {
      const c = await engine.load(id(req));
      if (!c || c.channel !== 'eval') throw new OpsError('This only works on test chats.');
      await db.q(`insert into demo_faults (awb) values ($1) on conflict do nothing`, [c.awb]);
      return { ok: true };
    });
    r.get('/report', async () => {
      const file = asset('evals/results/latest.json');
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { missing: true };
    });
  }, { prefix: '/api/ops' });

  const dist = fileURLToPath(asset('dist/console'));
  if (existsSync(dist)) {
    app.register(fastifyStatic, { root: dist });
    app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => reply.code(404).send({ error: 'not found' }));
  }
}
