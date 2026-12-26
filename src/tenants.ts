import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { type Ndr, TmsClient, TmsError } from './tms/client.ts';
import { PRACTICE, practiceClient } from './tms/practice.ts';

const secret = () => {
  if (!config.appSecret && process.env.NODE_ENV === 'production') throw new Error('APP_SECRET must be set in production');
  return createHash('sha256').update(config.appSecret || 'local-development-only').digest();
};
export const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 24);

function encrypt(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', secret(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function decrypt(cipher: string) {
  const b = Buffer.from(cipher, 'base64'), d = createDecipheriv('aes-256-gcm', secret(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** One TMS client per key, so the rate limit is shared by everything using that key. Keys are encrypted at rest. */
export class Tenants {
  private clients = new Map<string, TmsClient>();
  constructor(private db: Db, private make: (key: string) => TmsClient = (key) => new TmsClient(key)) {}

  async register(key: string, kind: 'main' | 'eval'): Promise<{ id: string; client: TmsClient }> {
    const id = `t_${hash(key)}`;
    if (!this.clients.has(id)) {
      await this.db.q(`insert into tenants (id, key_cipher, kind) values ($1,$2,$3) on conflict (id) do update set key_cipher = excluded.key_cipher`, [id, encrypt(key), kind]);
      this.clients.set(id, this.make(key));
    }
    return { id, client: this.clients.get(id)! };
  }
  async client(id: string): Promise<TmsClient> {
    if (id === PRACTICE) return (await this.practice()).client;
    if (!this.clients.has(id)) {
      const [t] = await this.db.q(`select key_cipher from tenants where id = $1`, [id]);
      if (!t) throw new Error('unknown tenant');
      this.clients.set(id, this.make(decrypt(t.key_cipher)));
    }
    return this.clients.get(id)!;
  }
  private async practice(): Promise<{ id: string; client: TmsClient }> {
    if (!this.clients.has(PRACTICE)) {
      await this.db.q(`insert into tenants (id, key_cipher, kind) values ($1, '', 'practice') on conflict (id) do nothing`, [PRACTICE]);
      this.clients.set(PRACTICE, practiceClient(this.db));
    }
    return { id: PRACTICE, client: this.clients.get(PRACTICE)! };
  }

  private sandboxDownUntil = 0;
  /** A fresh parcel for a demo: from the sandbox, or from our practice TMS if the sandbox isn't taking changes. */
  async testParcel(key: string, input: { reason_code: string; language: string; customer_name: string }): Promise<{ tenantId: string; client: TmsClient; ndr: Ndr }> {
    if (key && Date.now() > this.sandboxDownUntil) {
      const t = await this.register(key, 'main');
      try {
        return { tenantId: t.id, client: t.client, ndr: await t.client.createSandboxNdr(input, 3) };
      } catch (e) {
        if (!(e instanceof TmsError)) throw e;
        this.sandboxDownUntil = Date.now() + 60_000; // so the next visitor doesn't wait to find out
      }
    }
    const t = await this.practice();
    return { tenantId: t.id, client: t.client, ndr: await t.client.createSandboxNdr(input) };
  }
}
