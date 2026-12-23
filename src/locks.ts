import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Longer than any single action can take, so a copy of the app that dies holds others up for this long at most. */
const HOLD_SECONDS = 150;

/** One at a time across every running copy of the app. A row, not a session lock, so it also works through a connection pooler. */
export async function withLock<T>(db: Db, name: string, fn: () => Promise<T>): Promise<T> {
  const holder = randomUUID(), giveUp = Date.now() + (HOLD_SECONDS + 10) * 1000;
  for (let wait = 40; !(await take(db, name, holder, HOLD_SECONDS)); wait = Math.min(500, wait * 1.5)) {
    if (Date.now() > giveUp) throw new Error('timed out waiting for a lock');
    await sleep(wait);
  }
  try { return await fn(); } finally { await db.q(`delete from locks where name = $1 and holder = $2`, [name, holder]); }
}
/** Takes the lock if it is free. Left to run out, it also answers "has this been done in the last N seconds?" */
export async function take(db: Db, name: string, holder: string, seconds: number): Promise<boolean> {
  return (await db.q(`insert into locks (name, holder, until) values ($1, $2, now() + $3 * interval '1 second')
    on conflict (name) do update set holder = excluded.holder, until = excluded.until where locks.until < now() returning name`, [name, holder, seconds])).length > 0;
}
