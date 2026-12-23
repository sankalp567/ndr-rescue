import { logError } from './app.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import type { Intake } from './intake.ts';
import { runJobs } from './jobs.ts';
import { take } from './locks.ts';
import type { TmsClient } from './tms/client.ts';

/**
 * Background work for hosts that don't keep the app running. Any request, or the schedule, may call this as often as it
 * likes: the locks make sure each job runs once, at most this often, across all copies of the app.
 */
export async function tick(db: Db, engine: Engine, main?: { intake: Intake; client: TmsClient }): Promise<string[]> {
  const did: string[] = [], once = async (name: string, seconds: number, fn: () => Promise<unknown>) => {
    if (!(await take(db, `tick:${name}`, 'tick', seconds))) return;
    did.push(name);
    await fn().catch((e) => logError(name, e));
  };
  const work = [once('jobs', 20, () => runJobs(db, engine))];
  if (main) {
    if (config.publicUrl) work.push(once(`webhook:${config.publicUrl}`, 86_400, () => main.client.registerWebhook(`${config.publicUrl}/webhooks/tms`)));
    work.push(once('sweep', Math.max(280, config.sweepMinutes * 60), () => main.intake.sweep()));
  }
  await Promise.all(work);
  return did;
}
