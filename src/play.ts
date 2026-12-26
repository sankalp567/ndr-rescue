import { readFileSync } from 'node:fs';
import { background } from './background.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import { asset } from './paths.ts';
import type { Tenants } from './tenants.ts';

interface Progress { total: number; done: number; failed: number; running: boolean; at: number }
const NONE: Progress = { total: 0, done: 0, failed: 0, running: false, at: 0 };

/** Plays customers from the supplied samples as test chats, so the console has something to show. */
export class Player {
  constructor(private engine: Engine, private db: Db, private tenants: Tenants) {}

  /** Kept in the database, because the next question may be answered by another copy of the app. */
  async state(): Promise<Progress> {
    const p: Progress = (await this.db.q(`select value from notes where name = 'play'`))[0]?.value ?? NONE;
    return { ...p, running: p.running && Date.now() - p.at < 120_000 }; // no news for two minutes means it was cut off
  }
  private save = (p: Progress) => this.db.q(`insert into notes (name, value) values ('play', $1) on conflict (name) do update set value = excluded.value`, [JSON.stringify({ ...p, at: Date.now() })]);

  async start(key: string, onError: (e: unknown) => void, count = 12): Promise<Progress> {
    const current = await this.state();
    if (current.running) return current;
    const all: any[] = readFileSync(asset('evals/data/sample_conversations.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    // Shuffled, so the mix of outcomes is roughly the one in the samples rather than one we picked.
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    const picked = all.slice(0, count), p: Progress = { total: picked.length, done: 0, failed: 0, running: true, at: Date.now() };
    await this.save(p);
    const one = async (s: any) => {
      try {
        const { tenantId, ndr } = await this.tenants.testParcel(key, { reason_code: s.reason_code, language: s.language, customer_name: 'Sample Customer' });
        const { id } = await this.engine.start({ tenantId, ndr, channel: 'eval' });
        for (const text of s.customer_turns) await this.engine.receive(id, text, { waitMs: 60_000 });
      } catch (e) { p.failed++; onError(e); }
      p.done++;
      await this.save(p);
    };
    background((async () => { while (picked.length) await Promise.all(picked.splice(0, 3).map(one)); p.running = false; await this.save(p); })().catch(onError));
    return p;
  }
}
