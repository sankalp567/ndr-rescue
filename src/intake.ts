import type { Db } from './db.ts';
import { AlreadyContacted, type Engine } from './engine.ts';
import { logEvent } from './events.ts';
import { type Ndr, PRIORITY, type TmsClient } from './tms/client.ts';

/** Gets failed deliveries from the TMS. The webhook is fast but drops events, so the sweep is what guarantees we see them all. */
export class Intake {
  private sweeping = false;
  constructor(private db: Db, private engine: Engine, private tenantId: string, private client: TmsClient) {}

  /** Saves an NDR and contacts the customer, once per ndr_id however often it arrives. */
  async accept(ndr: Ndr, via: 'webhook' | 'sweep'): Promise<boolean> {
    if (ndr.status === 'closed') return false;
    const [fresh] = await this.db.q(
      `insert into ndrs (tenant_id, ndr_id, awb, brand, reason_code, attempted_at, customer_name, customer_phone, language, payload) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (tenant_id, ndr_id) do nothing returning id`,
      [this.tenantId, ndr.ndr_id, ndr.awb, ndr.brand, ndr.reason_code, ndr.attempted_at ?? null, ndr.customer?.name ?? null, ndr.customer?.phone ?? null, ndr.customer?.preferred_language ?? null, JSON.stringify(ndr)]);
    const [talked] = fresh ? [] : await this.db.q(`select 1 from conversations where tenant_id = $1 and ndr_id = $2`, [this.tenantId, ndr.ndr_id]);
    if (talked) return false;
    if (fresh) await logEvent(this.db, { tenantId: this.tenantId, awb: ndr.awb, kind: 'ndr_received', detail: { via, reason: ndr.reason_code, attempted_at: ndr.attempted_at } });
    try {
      await this.engine.start({ tenantId: this.tenantId, ndr, channel: 'chat', once: true });
      return true;
    } catch (e) {
      if (e instanceof AlreadyContacted) return false; // another copy of the app got there first
      throw e;
    }
  }
  async sweep(): Promise<{ seen: number; added: number } | null> {
    if (this.sweeping) return null;
    this.sweeping = true;
    let seen = 0, added = 0;
    try {
      for await (const page of this.client.listNdrs('open')) for (const n of page) { seen++; if (await this.accept(n, 'sweep')) added++; }
      return { seen, added };
    } finally { this.sweeping = false; }
  }
  /** The body is only a hint. We fetch the NDR ourselves, so a forged webhook can't invent one. */
  async webhook(body: unknown): Promise<boolean> {
    const awb = JSON.stringify(body ?? {}).match(/"awb"\s*:\s*"([\w-]{4,40})"/)?.[1];
    if (!awb) return false;
    const ndr = await this.client.findNdr(awb, PRIORITY.background);
    return ndr ? this.accept(ndr, 'webhook') : false;
  }
}
