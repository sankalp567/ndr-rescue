import { randomUUID } from 'node:crypto';
import { type Db, isUniqueViolation, type Queryable } from '../db.ts';
import { logEvent } from '../events.ts';
import { backoff, type Shipment, type TmsClient, TmsError, type WriteAction } from './client.ts';

export interface PlannedWrite { action: WriteAction; payload: Record<string, any> }
export interface WriteRow {
  id: string; decision_id: string; seq: number; action: WriteAction; payload: any; idem_key: string; status: 'queued' | 'done' | 'rejected' | 'skipped';
  attempts: number; last_error: string | null; response: any;
}
export interface DecisionResult {
  /** open: still trying in the background, so nobody may tell the customer it is done. */
  status: 'done' | 'open' | 'rejected';
  writes: WriteRow[];
  shipment: Shipment | null;
}
const same = (a?: string | null, b?: string | null) => (a ?? '').trim() === (b ?? '').trim();

/**
 * Does this shipment state show that our write took effect?
 * A 200 isn't proof: a reused key returns 200 and changes nothing.
 */
export function took(w: PlannedWrite, s: Shipment): boolean {
  switch (w.action) {
    case 'reattempt': return s.status === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === w.payload.date && s.next_attempt?.slot === w.payload.slot;
    case 'address': return same(s.address.line1, w.payload.line1) && same(s.address.pincode, w.payload.pincode) && same(s.address.landmark, w.payload.landmark);
    case 'prepaid': return s.payment_mode.startsWith('PREPAID');
    case 'rto': return s.status === 'RTO_CONFIRMED';
    case 'opt_out': return s.opted_out;
  }
}

export class DecisionPending extends Error {}

/** Saves the decision and its writes together, before anything is sent, so a crash can't lose or repeat them. */
export async function openDecision(db: Db, d: { conversationId: string; tenantId: string; awb: string; messageId?: number; detail: unknown; writes: PlannedWrite[] }): Promise<string> {
  const id = randomUUID();
  try {
    await db.tx(async (t) => {
      await t.q(`insert into decisions (id, conversation_id, tenant_id, awb, status, message_id, detail) values ($1,$2,$3,$4,'open',$5,$6)`,
        [id, d.conversationId, d.tenantId, d.awb, d.messageId ?? null, JSON.stringify(d.detail)]);
      for (const [seq, w] of d.writes.entries())
        await t.q(`insert into tms_writes (id, decision_id, seq, action, payload, idem_key, status) values ($1,$2,$3,$4,$5,$6,'queued')`,
          [randomUUID(), id, seq, w.action, JSON.stringify(w.payload), randomUUID()]);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new DecisionPending('another write for this shipment is unfinished');
    throw e;
  }
  return id;
}

const LEASE_MS = 90_000;
/** This many failures in a row is an outage, not bad luck. Stop making the customer wait (about 20 seconds) and go on in the background. */
const GIVE_UP = 8;

/** Runs a decision's writes in order until all are settled or time runs out. Safe to call again at any time. */
export async function runDecision(db: Db, client: TmsClient, id: string, deadline: number, known: Shipment | null = null): Promise<DecisionResult> {
  // The lease stops the background job and a customer request from working on the same decision at once.
  const [d] = await db.q(
    `update decisions set lease_until = now() + ($2 || ' milliseconds')::interval where id = $1 and status = 'open' and (lease_until is null or lease_until < now()) returning *`,
    [id, String(LEASE_MS)]);
  if (!d) return result(db, id, known);
  let shipment = known;
  try {
    for (const w of await rows(db, id)) {
      if (w.status !== 'queued') continue;
      if (w.attempts === 0 && shipment && took(w, shipment) && w.action !== 'opt_out') {
        await settle(db, d, w, 'skipped', shipment, 'already in this state');
        continue;
      }
      const out = await runWrite(db, client, d, w, deadline);
      if (out.shipment) shipment = out.shipment;
      if (out.status === 'open') break;
      if (out.status === 'rejected') {
        await db.q(`update tms_writes set status = 'rejected', last_error = 'an earlier step was rejected', done_at = now() where decision_id = $1 and status = 'queued'`, [id]);
        break;
      }
    }
    const left = await rows(db, id);
    if (left.every((w) => w.status !== 'queued'))
      await db.q(`update decisions set status = $2, done_at = now() where id = $1`, [id, left.some((w) => w.status === 'rejected') ? 'rejected' : 'done']);
  } finally {
    await db.q(`update decisions set lease_until = null where id = $1`, [id]);
  }
  return result(db, id, shipment);
}

async function runWrite(db: Db, client: TmsClient, d: any, w: WriteRow, deadline: number): Promise<{ status: 'done' | 'open' | 'rejected'; shipment?: Shipment }> {
  let mismatch = false, silent = 0;
  for (let n = 0; Date.now() < deadline && !mismatch && silent < GIVE_UP; n++) {
    await db.q(`update tms_writes set attempts = attempts + 1 where id = $1`, [w.id]);
    let r = await client.write(d.awb, w.action, w.payload, w.idem_key, deadline);
    // The demo's "Break the TMS" button: the write really happened, but we act as if its answer never came.
    if (r.kind === 'ok' && (await db.q(`delete from demo_faults where awb = $1 returning awb`, [d.awb])).length) r = { kind: 'unknown', error: 'answer thrown away on purpose' };
    if (r.kind === 'ok') {
      if (took(w, r.body)) {
        await settle(db, d, w, 'done', r.body, r.replayed ? 'confirmed on retry' : undefined);
        return { status: 'done', shipment: r.body };
      }
      mismatch = true;
      await failed(db, d, w, 'TMS said OK but the shipment does not show the change');
      break;
    }
    if (r.kind === 'rejected') {
      await db.q(`update tms_writes set status = 'rejected', last_error = $2, done_at = now() where id = $1`, [w.id, r.code]);
      await logEvent(db, { tenantId: d.tenant_id, awb: d.awb, conversationId: d.conversation_id, kind: 'tms_write_rejected', detail: { action: w.action, code: r.code } });
      return { status: 'rejected' };
    }
    if (r.kind === 'unknown') silent++;
    const wait = r.kind === 'limited' ? r.retryAfterMs : backoff(n);
    await failed(db, d, w, r.kind === 'limited' ? 'rate limited' : r.error);
    if (Date.now() + wait >= deadline) break;
    if (r.kind === 'unknown') await new Promise((s) => setTimeout(s, wait)); // the limiter already waits out a 429
  }
  // Last resort: look at the shipment itself to learn whether the write landed.
  try {
    const s = await client.shipment(d.awb, Date.now() + client.readBackMs);
    if (took(w, s)) {
      await settle(db, d, w, 'done', s, 'response was lost; confirmed by reading the shipment');
      return { status: 'done', shipment: s };
    }
  } catch (e) {
    if (!(e instanceof TmsError)) throw e;
  }
  const [row] = await db.q(`update tms_writes set next_try_at = now() + least(attempts * 5, 120) * interval '1 second' where id = $1 returning attempts`, [w.id]);
  await logEvent(db, { tenantId: d.tenant_id, awb: d.awb, conversationId: d.conversation_id, kind: 'tms_write_waiting', detail: { action: w.action, attempts: row?.attempts } });
  return { status: 'open' };
}

async function failed(db: Db, d: any, w: WriteRow, error: string) {
  await db.q(`update tms_writes set last_error = $2 where id = $1`, [w.id, error]);
  await logEvent(db, { tenantId: d.tenant_id, awb: d.awb, conversationId: d.conversation_id, kind: 'tms_write_retry', detail: { action: w.action, error } });
}
async function settle(db: Db, d: any, w: WriteRow, status: 'done' | 'skipped', s: Shipment, note?: string) {
  await db.tx(async (t) => {
    await t.q(`update tms_writes set status = $2, response = $3, done_at = now() where id = $1`, [w.id, status, JSON.stringify(s)]);
    await logEvent(t, { tenantId: d.tenant_id, awb: d.awb, conversationId: d.conversation_id, kind: status === 'done' ? 'tms_write_done' : 'tms_write_skipped', detail: { action: w.action, payload: w.payload, note } });
  });
}
const rows = (db: Queryable, id: string) => db.q<WriteRow>(`select * from tms_writes where decision_id = $1 order by seq`, [id]);

async function result(db: Db, id: string, shipment: Shipment | null): Promise<DecisionResult> {
  const [d] = await db.q(`select status from decisions where id = $1`, [id]);
  return { status: d?.status ?? 'rejected', writes: await rows(db, id), shipment };
}

/** Unfinished decisions whose next try is due and that nobody is working on. */
export const dueDecisions = (db: Db) =>
  db.q<{ id: string; tenant_id: string; conversation_id: string }>(
    `select d.id, d.tenant_id, d.conversation_id from decisions d join tms_writes w on w.decision_id = d.id and w.status = 'queued'
     where d.status = 'open' and (d.lease_until is null or d.lease_until < now())
     group by d.id having min(w.next_try_at) <= now() and max(d.created_at) < now() - interval '5 seconds' order by d.created_at limit 10`);
