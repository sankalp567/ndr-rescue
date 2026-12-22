import { readFileSync } from 'node:fs';
import type { Engine } from './engine.ts';
import type { TmsClient } from './tms/client.ts';

/** Plays customers from the supplied samples as test chats on the sandbox, so the console has something to show. */
export class Player {
  state = { total: 0, done: 0, failed: 0, running: false };
  constructor(private engine: Engine) {}

  start(tenantId: string, client: TmsClient, onError: (e: unknown) => void, count = 12) {
    if (this.state.running) return this.state;
    const all: any[] = readFileSync(new URL('../evals/data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    // Shuffled, so the mix of outcomes is roughly the one in the samples rather than one we picked.
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    const picked = all.slice(0, count);
    this.state = { total: picked.length, done: 0, failed: 0, running: true };
    const one = async (s: any) => {
      try {
        const ndr = await client.createSandboxNdr({ reason_code: s.reason_code, language: s.language, customer_name: 'Sample Customer' });
        const { id } = await this.engine.start({ tenantId, ndr, channel: 'eval' });
        for (const text of s.customer_turns) await this.engine.receive(id, text, { waitMs: 60_000 });
      } catch (e) { this.state.failed++; onError(e); }
      this.state.done++;
    };
    void (async () => { while (picked.length) await Promise.all(picked.splice(0, 3).map(one)); this.state.running = false; })();
    return this.state;
  }
}
