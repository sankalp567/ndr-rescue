import { randomUUID } from 'node:crypto';
import type { LlmReader } from './agent/llm.ts';
import { maskForLlm, redact } from './agent/mask.ts';
import { type Ctx, currentPrompt, decide, expectingAddress, type Line, newState, nextQuestion, type State, type Step } from './agent/policy.ts';
import { readRules } from './agent/rules.ts';
import { type Key, say, TEMPLATES, type Vars } from './agent/templates.ts';
import { type Lang, LANGS, type Reading } from './agent/types.ts';
import { config } from './config.ts';
import type { Db, Queryable } from './db.ts';
import { logEvent } from './events.ts';
import { withLock } from './locks.ts';
import { hash, type Tenants } from './tenants.ts';
import { slotProblem } from './time.ts';
import type { Ndr, Shipment } from './tms/client.ts';
import { type CallState, press, screen, type Screen } from './call.ts';
import { type DecisionResult, DecisionPending, openDecision, type PlannedWrite, runDecision, type WriteRow } from './tms/writes.ts';

export type Channel = 'chat' | 'eval';
export const TONES = ['friendly', 'neutral', 'formal'] as const;
export type Tone = (typeof TONES)[number];
export interface Conversation {
  id: string; tenant_id: string; ndr_id: string; awb: string; channel: Channel; brand: string; reason_code: string; language: Lang | null;
  status: 'active' | 'resolved' | 'closed' | 'opted_out' | 'human'; outcome: string | null; needs_ops: boolean; state: State; shipment: Shipment & { ndr: Ndr; tone?: Tone };
  phone: string | null; customer_name: string | null; last_inbound_at: Date | null; last_outbound_at: Date | null; reminded_at: Date | null; resolved_at: Date | null; assignee: string | null;
  /** The visitor who started it in the open demo. */
  demo?: string | null;
}
const DONE: Partial<Record<string, Key>> = { address: 'done_address', prepaid: 'done_prepaid', reattempt: 'done_reattempt', rto: 'done_rto', opt_out: 'opted_out' };
const OUTCOME: Record<string, string> = { address: 'address_update', prepaid: 'prepaid', reattempt: 'reattempt', rto: 'rto', opt_out: 'opt_out' };

/** An ops action that can't be done, with a sentence the console can show. */
export class OpsError extends Error {}
/** Another copy of the app has already messaged this customer about this NDR. */
export class AlreadyContacted extends Error {}

export class Engine {
  private busy = new Map<string, Promise<unknown>>();
  constructor(private db: Db, private tenants: Pick<Tenants, 'client'>, private llm: LlmReader | null = null, private now: () => Date = () => new Date()) {}

  /** One thing at a time per conversation, so two quick messages can't both act on the same question. */
  private async alone<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const before = this.busy.get(id) ?? Promise.resolve();
    // The queue above covers this copy of the app; the lock covers any others.
    const run = before.catch(() => {}).then(() => (this.db.shared ? withLock(this.db, `chat:${id}`, fn) : fn()));
    this.busy.set(id, run);
    try { return await run; } finally { if (this.busy.get(id) === run) this.busy.delete(id); }
  }
  async load(id: string): Promise<Conversation | null> {
    return ((await this.db.q(`select * from conversations where id = $1`, [id]))[0] as Conversation) ?? null;
  }

  /** Real customers are opted out by phone. Sandbox NDRs all share one number, so eval chats use the shipment instead. */
  private optOutScope = (c: Pick<Conversation, 'channel' | 'phone' | 'tenant_id' | 'awb'>) =>
    c.channel === 'chat' && c.phone ? `phone:${hash(c.phone)}` : `awb:${c.tenant_id}:${c.awb}`;
  private optedOut = async (c: Parameters<Engine['optOutScope']>[0]) => (await this.db.q(`select 1 from opt_outs where scope = $1`, [this.optOutScope(c)])).length > 0;

  private async brand(name: string): Promise<{ allowed: string[]; languages: string[]; tone: Tone; voice_call: boolean }> {
    const [b] = await this.db.q(`select * from brand_configs where brand = $1`, [name]);
    return (b as any) ?? { allowed: ['reattempt', 'address', 'prepaid', 'rto'], languages: [...LANGS], tone: 'friendly', voice_call: false };
  }
  private vars(c: Conversation, extra: Partial<Vars> = {}): Vars {
    const n = c.shipment.ndr;
    return { name: c.customer_name?.split(/\s+/)[0], brand: c.brand, item: n.items?.[0]?.name, amount: n.cod_amount, contact: config.opsContact, now: this.now(), link: c.shipment.payment_link ?? undefined, awb: c.awb, address: c.shipment.address, ...extra };
  }
  private render(c: Conversation, lines: Line[]): string {
    const tone = c.shipment.tone ?? 'friendly';
    const vars = tone === 'formal' ? { name: undefined } : {};
    const text = lines.map((l) => say(l.key, c.language ?? 'en', this.vars(c, { ...l.vars, ...vars }))).join('\n');
    const done = lines.some((l) => ['done_reattempt', 'done_rto', 'done_prepaid', 'done_address'].includes(l.key));
    const happy = !lines.some((l) => ['done_rto', 'still_saving', 'save_failed'].includes(l.key)); // no smile on a cancelled order or a problem
    return !done ? text : tone === 'friendly' ? (happy ? `${text} 🙂` : text) : tone === 'formal' ? `${text}\nDellivery, ${c.brand}` : text;
  }

  private async send(t: Queryable, c: Conversation, text: string, author: 'agent' | 'ops' = 'agent') {
    await t.q(`insert into messages (conversation_id, direction, author, body) values ($1,'out',$2,$3)`, [c.id, author, text]);
    await t.q(`update conversations set last_outbound_at = now() where id = $1`, [c.id]);
  }

  hasTalked = async (tenantId: string, awb: string) => (await this.db.q(`select 1 from conversations where tenant_id = $1 and awb = $2 limit 1`, [tenantId, awb])).length > 0;

  /** Opens a conversation for a failed delivery. Returns no messages if the customer has opted out. */
  async start(o: { tenantId: string; ndr: Ndr; channel: Channel; shipment?: Shipment; once?: boolean; demo?: string }): Promise<{ id: string; messages: string[] }> {
    const { ndr } = o;
    const pref = LANGS.find((l) => l === ndr.customer?.preferred_language) ?? null;
    const brand = await this.brand(ndr.brand);
    const lang = pref && brand.languages.includes(pref) ? pref : null;
    const shipment = { ...(o.shipment ?? { awb: ndr.awb, status: 'NDR', payment_mode: ndr.payment_mode, address: ndr.address, next_attempt: null, opted_out: false }), ndr, tone: brand.tone } as Conversation['shipment'];
    const c = {
      id: randomUUID(), tenant_id: o.tenantId, ndr_id: ndr.ndr_id, awb: ndr.awb, channel: o.channel, brand: ndr.brand, reason_code: ndr.reason_code, language: lang,
      state: newState(ndr.reason_code), shipment, phone: ndr.customer?.phone ?? null, customer_name: ndr.customer?.name ?? null,
    } as Conversation;
    const silent = shipment.opted_out || (await this.optedOut(c));
    c.status = silent ? 'opted_out' : 'active';

    const known: Key = `open_${ndr.reason_code}` as Key;
    const opener = known in TEMPLATES ? known : 'open_CUSTOMER_NOT_REACHABLE';
    const lines: Line[] = shipment.status === 'NDR' ? [{ key: opener }, { key: 'stop_hint' }] : nextQuestion(c.state, this.ctx(c, brand.allowed));
    // No language on file: say it in English and Hindi, then follow the customer.
    const both = !pref && shipment.status === 'NDR' && brand.languages.includes('hi') ? (['en', 'hi'] as const) : [lang ?? 'en'];
    const text = both.map((l) => this.render({ ...c, language: l }, lines)).join('\n\n');

    await this.db.tx(async (t) => {
      // Claimed in the same transaction as the chat, so two copies of the app during a deploy can't both message, and a crash can't skip anyone.
      if (o.once && !(await t.q(`update ndrs set contacted = true where tenant_id = $1 and ndr_id = $2 and not contacted returning id`, [o.tenantId, ndr.ndr_id])).length) throw new AlreadyContacted();
      await t.q(`insert into conversations (id, tenant_id, ndr_id, awb, channel, brand, reason_code, language, status, state, shipment, phone, customer_name, demo) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [c.id, c.tenant_id, c.ndr_id, c.awb, c.channel, c.brand, c.reason_code, c.language, c.status, JSON.stringify(c.state), JSON.stringify(c.shipment), c.phone, c.customer_name, o.demo ?? null]);
      if (!silent) await this.send(t, c, text);
      await logEvent(t, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, kind: silent ? 'not_contacted_opted_out' : 'customer_contacted', detail: { reason: c.reason_code, language: c.language } });
    });
    return { id: c.id, messages: silent ? [] : [text] };
  }

  private ctx = (c: Conversation, allowed: string[], pincodeServed?: boolean | null): Ctx => ({ now: this.now(), reason: c.reason_code, shipment: c.shipment, allowed, pincodeServed });

  private async read(c: Conversation, text: string, messageId: number): Promise<Reading> {
    const expecting = expectingAddress(c.state);
    const rules = readRules(text, { expectingAddress: expectingAddress(c.state, 'typed') });
    if (!this.llm || rules.intents.has('opt_out')) return rules;
    // A bare yes or no to a pending question needs no LLM.
    if (c.state.pending && rules.intents.size === 1 && (rules.intents.has('confirm') || rules.intents.has('deny')) && text.trim().split(/\s+/).length <= 4) return rules;
    const masked = maskForLlm(text, { name: c.customer_name, phone: c.phone, line1: c.shipment.address.line1, landmark: c.shipment.address.landmark, city: c.shipment.address.city }, expecting);
    if (!masked.safe) return rules;
    const llm = await this.llm.read(masked.text, { asked: c.state.asking ?? 'nothing in particular', conversationId: c.id, messageId });
    if (!llm) return rules;
    llm.lang ??= rules.lang;
    llm.question = rules.question;
    llm.maybeStop = rules.maybeStop;
    // The LLM may add understanding, but it may not turn a clear no into a yes, or decide a return on its own.
    if (rules.intents.has('deny') && !rules.intents.has('confirm')) llm.intents.delete('confirm');
    llm.unsure = !['cancel', 'not_ordered'].some((i) => rules.intents.has(i as 'cancel'));
    llm.address = rules.address; // addresses are only ever read locally
    if (rules.intents.has('address')) llm.intents.add('address');
    return llm;
  }

  /** Handles one customer message and returns the replies, after any TMS write has settled. */
  receive(id: string, text: string, opts: { waitMs?: number } = {}): Promise<string[]> {
    return this.alone(id, () => this.handle(id, text, opts));
  }
  /** `given` is a keypad answer, whose meaning is already known. */
  private async handle(id: string, text: string, opts: { waitMs?: number; given?: Reading }): Promise<string[]> {
      text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''); // Postgres can't store some of these
      const deadline = Date.now() + (opts.waitMs ?? 20_000);
      const c = await this.load(id);
      if (!c) throw new Error('conversation not found');
      const [msg] = await this.db.q(`insert into messages (conversation_id, direction, author, body) values ($1,'in','customer',$2) returning id`, [id, text]);
      await this.db.q(`update conversations set last_inbound_at = now() where id = $1`, [id]);
      const event = (kind: string, detail: unknown = {}) => logEvent(this.db, { tenantId: c.tenant_id, awb: c.awb, conversationId: id, kind, detail });
      if (c.status === 'opted_out') { await event('message_ignored_opted_out'); return []; }

      const reading = opts.given ?? (await this.read(c, text, msg!.id));
      await event('message_understood', { message_id: msg!.id, by: reading.source, intents: [...reading.intents], day: reading.day, slot: reading.slot, language: reading.lang, topic: reading.topic ?? null, has_address: Boolean(reading.address.line1 || reading.address.pincode) });
      const brand = await this.brand(c.brand);
      // "Yes" and "ok" are everyone's words: on their own they don't mean someone has switched to English.
      const bare = reading.lang === 'en' && c.language && reading.intents.size === 1 && (reading.intents.has('confirm') || reading.intents.has('deny')) && text.trim().split(/\s+/).length <= 2;
      if (reading.lang && !bare && brand.languages.includes(reading.lang)) c.language = reading.lang;
      const client = await this.tenants.client(c.tenant_id);
      const out: string[] = [];

      // Legal rule: STOP works at any time, even during human takeover or while a write is unfinished.
      const stop = reading.intents.has('opt_out');
      if (c.status === 'human' && !stop) { await this.db.q(`update conversations set language = $2, needs_ops = true where id = $1`, [id, c.language]); return []; }
      const [open] = await this.db.q(`select id from decisions where tenant_id = $1 and awb = $2 and status = 'open'`, [c.tenant_id, c.awb]);
      if (open && stop) {
        await this.db.q(`update tms_writes set status = 'rejected', last_error = 'customer opted out first', done_at = now() where decision_id = $1 and status = 'queued'`, [open.id]);
        await this.db.q(`update decisions set status = 'rejected', done_at = now() where id = $1`, [open.id]);
      } else if (open) {
        const r = await runDecision(this.db, client, open.id, deadline);
        const lines = await this.settled(c, r);
        if (r.status === 'open' || (reading.intents.size === 1 && reading.intents.has('confirm'))) return this.finish(c, [lines]);
        out.push(this.render(c, lines));
      }

      let served: boolean | null | undefined;
      if (reading.address.pincode) served = await client.pincode(reading.address.pincode).then((p) => p.valid && p.serviceable, () => null);
      const step = decide(c.state, reading, this.ctx(c, brand.allowed, served));
      c.state = step.state;
      c.status = step.status ?? (c.status === 'closed' ? 'active' : c.status);
      if (step.ops) await this.flag(c, step.ops);
      if (step.note) await event('customer_said', { topic: step.note });
      if (reading.maybeStop && !step.writes.length) step.say.push({ key: 'stop_hint' });
      if (!step.writes.length) return [...out, ...(await this.finish(c, [step.say]))].slice(-3);
      return [...out, ...(await this.act(c, step, msg!.id, reading, deadline))];
  }

  private async act(c: Conversation, step: Step, messageId: number, reading: Reading, deadline: number): Promise<string[]> {
    const stop = step.writes[0]?.action === 'opt_out';
    // From this moment nothing else is sent to them, whatever happens to the TMS call.
    if (stop) await this.db.q(`insert into opt_outs (scope, conversation_id) values ($1,$2) on conflict do nothing`, [this.optOutScope(c), c.id]);
    if (stop) await this.db.q(`update calls set status = 'ended', ended_at = now() where conversation_id = $1 and status = 'ringing'`, [c.id]);
    await this.save(c);
    const client = await this.tenants.client(c.tenant_id);
    let id: string;
    try {
      id = await openDecision(this.db, {
        conversationId: c.id, tenantId: c.tenant_id, awb: c.awb, messageId, writes: step.writes,
        detail: { by: reading.source, intents: [...reading.intents], actions: step.writes.map((w) => w.action) },
      });
    } catch (e) {
      if (e instanceof DecisionPending) return this.finish(c, [[{ key: 'still_saving' }]]);
      throw e;
    }
    await logEvent(this.db, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, kind: 'customer_confirmed', detail: { decision: id, actions: step.writes.map((w) => w.action) } });
    const r = await runDecision(this.db, client, id, deadline, c.shipment);
    const lines = await this.settled(c, r);
    if (stop) return this.finish(c, [[{ key: 'opted_out' }]]);
    const last = c.shipment.status === 'NDR' && r.status === 'done' ? nextQuestion(c.state, this.ctx(c, []), true) : [];
    return this.finish(c, [[...step.say, ...lines], last]);
  }

  /** Turns a finished (or stuck) decision into conversation state and the sentences that describe it. */
  private async settled(c: Conversation, r: DecisionResult): Promise<Line[]> {
    if (r.shipment) c.shipment = { ...r.shipment, timeline: undefined, ndr: c.shipment.ndr, tone: c.shipment.tone } as Conversation['shipment'];
    const lines: Line[] = [];
    for (const w of r.writes) {
      if (w.status === 'done' || w.status === 'skipped') {
        lines.push({ key: DONE[w.action]!, vars: w.action === 'reattempt' ? w.payload : w.action === 'prepaid' ? { link: c.shipment.payment_link ?? undefined } : {} });
        c.outcome = OUTCOME[w.action]!;
        if (w.action === 'reattempt' || w.action === 'rto') { c.status = 'resolved'; c.resolved_at ??= new Date(); }
        if (w.action === 'opt_out') { c.status = 'opted_out'; c.resolved_at ??= new Date(); }
      }
    }
    if (r.status === 'open') { await this.flag(c, 'tms_write_waiting'); lines.push({ key: 'still_saving' }); }
    const bad = r.writes.find((w) => w.status === 'rejected');
    if (bad) lines.push(...(await this.rejected(c, bad)));
    return lines;
  }
  private async rejected(c: Conversation, w: WriteRow): Promise<Line[]> {
    if (w.last_error === 'OPTED_OUT') { c.status = 'opted_out'; return []; }
    if (w.last_error === 'NOT_SERVICEABLE' || w.last_error === 'BAD_PINCODE') {
      c.state.asking = 'pincode';
      c.state.draft = { line1: w.payload.line1, landmark: w.payload.landmark ?? undefined };
      return [{ key: 'not_served', vars: { pin: w.payload.pincode } }];
    }
    if (w.last_error === 'BAD_DATE' || w.last_error === 'BAD_SLOT') return [{ key: 'day_too_far' }, ...nextQuestion(c.state, this.ctx(c, []), true)];
    await this.flag(c, `tms_rejected_${w.last_error}`);
    return [{ key: 'save_failed' }];
  }
  private async flag(c: Conversation, reason: string) {
    c.needs_ops = true;
    await this.db.q(`update conversations set needs_ops = true, ops_reason = $2 where id = $1`, [c.id, reason]);
    await logEvent(this.db, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, kind: 'needs_ops', detail: { reason } });
  }
  private save = (c: Conversation, t: Queryable = this.db) =>
    t.q(`update conversations set state = $2, status = $3, outcome = $4, language = $5, shipment = $6, resolved_at = $7 where id = $1`,
      [c.id, JSON.stringify(c.state), c.status, c.outcome, c.language, JSON.stringify(c.shipment), c.resolved_at]);
  private async finish(c: Conversation, groups: Line[][]): Promise<string[]> {
    const texts = groups.filter((g) => g.length).map((g) => this.render(c, g));
    await this.db.tx(async (t) => {
      await this.save(c, t);
      for (const x of texts) await this.send(t, c, x);
    });
    return texts;
  }

  // --- background work and ops actions

  /** Finishes a write that was left open, and tells the customer once it is really done. */
  completeDecision(conversationId: string, decisionId: string): Promise<void> {
    return this.alone(conversationId, async () => {
      const c = await this.load(conversationId);
      if (!c) return;
      const silent = c.status === 'opted_out' || (await this.optedOut(c)), human = c.status === 'human';
      const r = await runDecision(this.db, await this.tenants.client(c.tenant_id), decisionId, Date.now() + 15_000);
      if (r.status === 'open') return;
      const lines = await this.settled(c, r);
      if (human) c.status = 'human';
      if (silent) c.status = 'opted_out';
      if (r.status === 'done') await this.db.q(`update conversations set needs_ops = false, ops_reason = null where id = $1 and ops_reason = 'tms_write_waiting'`, [c.id]);
      const next = c.shipment.status === 'NDR' && r.status === 'done' ? nextQuestion(c.state, this.ctx(c, []), true) : [];
      await this.finish(c, silent ? [] : [lines, human ? [] : next]);
    });
  }
  /** The one reminder. The update only succeeds once, so a restart or second worker can't send another. */
  remind(id: string): Promise<boolean> {
    return this.alone(id, async () => {
      const c = await this.load(id);
      if (!c || (await this.optedOut(c))) return false;
      const [won] = await this.db.q(`update conversations set reminded_at = now() where id = $1 and reminded_at is null and status = 'active' and resolved_at is null and (last_inbound_at is null or last_inbound_at < last_outbound_at) returning id`, [id]);
      if (!won) return false;
      const lines: Line[] = [{ key: 'reminder' }, ...currentPrompt(c.state, this.ctx(c, (await this.brand(c.brand)).allowed))];
      const text = (c.language ? [c.language] : (['en', 'hi'] as Lang[])).map((l) => this.render({ ...c, language: l }, lines)).join('\n\n');
      await this.send(this.db, c, text);
      await logEvent(this.db, { tenantId: c.tenant_id, awb: c.awb, conversationId: id, kind: 'reminder_sent' });
      return true;
    });
  }
  handOff(id: string, reason: string): Promise<void> {
    return this.alone(id, async () => { const c = await this.load(id); if (c && !c.needs_ops) await this.flag(c, reason); });
  }
  // --- voice call for customers who don't reply

  /** Rings once per chat, and only after the reminder went unanswered. */
  startCall = (id: string, by: string) => this.alone(id, async () => {
    const c = await this.opsLoad(id, false);
    if (c.status !== 'active' || c.resolved_at || !c.reminded_at || (c.last_inbound_at && c.last_inbound_at > c.last_outbound_at!)) throw new OpsError('A call is only for customers who have not answered the reminder.');
    const [call] = await this.db.q(`insert into calls (id, conversation_id, status, state, started_by) values ($1,$2,'ringing',$3,$4) on conflict (conversation_id) do nothing returning id`, [randomUUID(), id, JSON.stringify({ step: 'menu' }), by]);
    if (!call) throw new OpsError('We have already called this customer once.');
    await this.opsEvent(c, 'call_started', { by });
  });
  wantsCall = async (id: string): Promise<boolean> => {
    const c = await this.load(id);
    return Boolean(c && (await this.brand(c.brand)).voice_call && !(await this.db.q(`select 1 from calls where conversation_id = $1`, [id])).length);
  };
  /** Nobody picked up. The chat then goes to staff as usual. */
  missCall = (id: string) => this.alone(id, async () => {
    const [call] = await this.db.q(`update calls set status = 'missed', ended_at = now() where conversation_id = $1 and status = 'ringing' returning id`, [id]);
    const c = call && (await this.load(id));
    if (c) await this.opsEvent(c, 'call_missed', {});
  });
  /** The customer closed the page mid-call. */
  dropCall = (id: string) => this.alone(id, async () => {
    const [call] = await this.db.q(`update calls set status = 'ended', ended_at = now() where conversation_id = $1 and status = 'answered' returning id`, [id]);
    const c = call && (await this.load(id));
    if (c) await this.opsEvent(c, 'call_ended', {});
  });
  /** Answer, a key, or hang up. Returns what to say next. */
  callAction = (id: string, a: { action: 'answer' | 'key' | 'hangup'; key?: string }): Promise<Screen | null> => this.alone(id, async () => {
    const c = await this.load(id), [call] = await this.db.q(`select * from calls where conversation_id = $1 and status in ('ringing','answered')`, [id]);
    if (!c || !call) return null;
    const lang = c.language ?? 'en', state = call.state as CallState;
    const show = (s: CallState, o: { intro?: boolean; spoken?: string; needsAddress?: boolean } = {}) => screen(s, lang, { now: this.now(), brand: c.brand, intro: Boolean(o.intro), needsAddress: Boolean(o.needsAddress), spoken: o.spoken });
    const set = (s: CallState, status = 'answered') => this.db.q(`update calls set state = $2, status = $3, ended_at = case when $3 = 'ended' then now() end where id = $1`, [call.id, JSON.stringify(s), status]);
    if (a.action === 'hangup') {
      await set({ step: 'over' }, call.status === 'ringing' ? 'missed' : 'ended');
      await this.opsEvent(c, call.status === 'ringing' ? 'call_declined' : 'call_ended', {});
      return null;
    }
    if (a.action === 'answer') {
      if (call.status === 'ringing') await this.opsEvent(c, 'call_answered', {});
      await set(state);
      return show(state, { intro: true });
    }
    if (call.status !== 'answered') return null;
    const p = press(state, a.key ?? '', lang, this.now());
    if ('unknown' in p) return show(state, { spoken: state.step === 'confirm' ? this.spoken(c) : undefined });
    if ('next' in p) { await set(p.next); return show(p.next); }
    const replies = await this.handle(id, `📞 ${p.label}`, { given: p.reading });
    const now = (await this.load(id))!;
    if (now.state.pending) { const s: CallState = { step: 'confirm' }; await set(s); return show(s, { spoken: this.spoken(now) }); }
    await set({ step: 'over' }, 'ended');
    await this.opsEvent(c, 'call_ended', {});
    // An address is typed, not spoken: we can't check spelling by ear, and it must not go through a speech service.
    return show({ step: 'over' }, { spoken: replies[0]?.replace(/https?:\/\/\S+/g, '').replace(' 🙂', ''), needsAddress: c.reason_code === 'ADDRESS_ISSUE' && now.outcome === 'reattempt' });
  });
  /** The pending confirmation, without the "reply YES" line: on a call you press a key. */
  private spoken = (c: Conversation) => this.render(c, currentPrompt(c.state, this.ctx(c, [])).filter((l) => l.key !== 'reply_yes'));

  // --- human takeover

  private async opsLoad(id: string, needsTakeover = true): Promise<Conversation> {
    const c = await this.load(id);
    if (!c) throw new OpsError('This chat no longer exists.');
    if (c.status === 'opted_out' || (await this.optedOut(c))) throw new OpsError('This customer has opted out. Nobody may message them.');
    if (needsTakeover && c.status !== 'human') throw new OpsError('Take over the chat first, so the agent stops replying.');
    return c;
  }
  private opsEvent = (c: Conversation, kind: string, detail: unknown) => logEvent(this.db, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, kind, detail });

  /** The agent stays silent from here until the chat is handed back. */
  takeOver = (id: string, by: string) => this.alone(id, async () => {
    const c = await this.opsLoad(id, false);
    await this.db.q(`update conversations set status = 'human', assignee = $2, needs_ops = false, ops_reason = null, state = state || '{"asked": false}' where id = $1`, [id, by]);
    if (c.status !== 'human' || c.assignee !== by) await this.opsEvent(c, 'taken_over', { by });
  });
  handBack = (id: string, by: string) => this.alone(id, async () => {
    const c = await this.opsLoad(id);
    await this.db.q(`update conversations set status = case when resolved_at is null then 'active' else 'resolved' end, assignee = null, needs_ops = false, ops_reason = null where id = $1`, [id]);
    await this.opsEvent(c, 'handed_back', { by });
  });
  opsReply = (id: string, by: string, text: string) => this.alone(id, async () => {
    const c = await this.opsLoad(id);
    await this.db.tx(async (t) => { await this.send(t, c, text, 'ops'); await t.q(`update conversations set needs_ops = false where id = $1`, [id]); });
    await this.opsEvent(c, 'staff_replied', { by });
  });
  dismiss = (id: string, by: string) => this.alone(id, async () => {
    const c = await this.load(id);
    if (!c?.needs_ops) return;
    await this.db.q(`update conversations set needs_ops = false where id = $1`, [id]);
    await this.opsEvent(c, 'marked_handled', { by, reason: (c as any).ops_reason });
  });
  /** Staff bookings use the same queue as the agent, so they are also written once and checked. */
  opsWrite = (id: string, by: string, write: PlannedWrite) => this.alone(id, async () => {
    const c = await this.opsLoad(id);
    if (write.action === 'reattempt') {
      const bad = slotProblem(write.payload.date, write.payload.slot, this.now());
      if (bad) throw new OpsError({ past: 'That slot has already started.', sunday: 'There are no deliveries on Sundays.', too_far: 'Pick a day within the next 3 days.' }[bad]);
    }
    let decision: string;
    try {
      decision = await openDecision(this.db, { conversationId: id, tenantId: c.tenant_id, awb: c.awb, writes: [write], detail: { by: `staff: ${by}`, actions: [write.action] } });
    } catch (e) {
      if (e instanceof DecisionPending) throw new OpsError('An earlier update for this parcel is still being saved. Try again in a minute.');
      throw e;
    }
    await this.opsEvent(c, 'staff_decided', { by, decision, actions: [write.action] });
    c.state.pending = null; c.state.draft = {}; c.state.asked = false;
    const r = await runDecision(this.db, await this.tenants.client(c.tenant_id), decision, Date.now() + 15_000, c.shipment);
    const lines = await this.settled(c, r);
    c.status = 'human';
    await this.finish(c, [lines]);
    return r.status;
  });
  /** For logs: message text with personal data removed. */
  static redact = redact;
}
