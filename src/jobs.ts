import { config } from './config.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import { dueDecisions } from './tms/writes.ts';

/** One pass over everything that is due. All of it lives in Postgres, so a restart loses nothing. */
export async function runJobs(db: Db, engine: Engine, t = { reminderMinutes: config.reminderMinutes, handoffMinutes: config.handoffMinutes }) {
  for (const d of await dueDecisions(db)) await engine.completeDecision(d.conversation_id, d.id);

  const waiting = `channel = 'chat' and status = 'active' and resolved_at is null and not needs_ops and (last_inbound_at is null or last_inbound_at < last_outbound_at)`;
  let reminded = 0;
  for (const c of await db.q(`select id from conversations where ${waiting} and reminded_at is null and last_outbound_at < now() - $1 * interval '1 minute' order by last_outbound_at limit 100`, [t.reminderMinutes]))
    if (await engine.remind(c.id)) reminded++;
  for (const c of await db.q(`select conversation_id as id from calls where status = 'ringing' and created_at < now() - interval '45 seconds'`)) await engine.missCall(c.id);
  for (const c of await db.q(`select conversation_id as id from calls where status = 'answered' and created_at < now() - interval '5 minutes'`)) await engine.dropCall(c.id);

  const silent = await db.q(`select id from conversations where ${waiting} and reminded_at is not null and last_outbound_at < now() - $1 * interval '1 minute' limit 100`, [t.handoffMinutes]);
  let handedOff = 0, called = 0;
  for (const c of silent) {
    // Off unless the brand asks for it: the client's rule is one reminder, then staff.
    if (await engine.wantsCall(c.id)) { await engine.startCall(c.id, 'agent').then(() => called++, () => {}); continue; }
    if ((await db.q(`select 1 from calls where conversation_id = $1 and status in ('ringing','answered')`, [c.id])).length) continue;
    await engine.handOff(c.id, 'no_reply');
    handedOff++;
  }
  return { reminded, called, handedOff };
}
