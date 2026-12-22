import { config } from '../config.ts';

export type WriteAction = 'reattempt' | 'address' | 'prepaid' | 'rto' | 'opt_out';
export interface Address { line1: string; landmark?: string | null; city?: string; pincode: string }
export interface Shipment {
  awb: string; status: string; payment_mode: string; address: Address;
  next_attempt: { date: string; slot: string } | null; payment_link?: string | null; opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}
export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark?: string; attempt_no?: number; attempted_at?: string;
  payment_mode: string; cod_amount: number; customer: { name?: string; phone?: string; preferred_language?: string | null };
  address: Address; items?: { name: string; qty: number }[]; status?: string;
}

/** Lower number goes first when calls have to queue for the rate limit. */
export const PRIORITY = { write: 0, customer: 1, background: 2 } as const;
type Priority = (typeof PRIORITY)[keyof typeof PRIORITY];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Sliding one-minute window. Background work may only use part of it, so customers are never starved by polling. */
export class RateLimiter {
  private sent: number[] = [];
  private queue: { priority: Priority; go: () => void }[] = [];
  private blockedUntil = 0;
  private timer?: NodeJS.Timeout;
  constructor(private perWindow: number, private windowMs = 60_000, private backgroundShare = 0.65) {}

  take(priority: Priority, deadline = Infinity): Promise<boolean> {
    return new Promise((resolve) => {
      const entry = { priority, go: () => { clearTimeout(expiry); resolve(true); } };
      const expiry = deadline === Infinity ? undefined : setTimeout(() => {
        this.queue = this.queue.filter((e) => e !== entry);
        resolve(false);
      }, Math.max(0, deadline - Date.now()));
      const at = this.queue.findIndex((e) => e.priority > priority);
      this.queue.splice(at < 0 ? this.queue.length : at, 0, entry);
      this.pump();
    });
  }
  /** Calls we could still make right now without waiting. */
  get spare(): number {
    const now = Date.now();
    return now < this.blockedUntil ? 0 : this.perWindow - this.sent.filter((t) => now - t < this.windowMs).length - this.queue.length;
  }
  /** The server told us to wait. Other users of the same key count against the limit too. */
  pause(ms: number) { this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms); }

  private pump() {
    clearTimeout(this.timer);
    const now = Date.now();
    this.sent = this.sent.filter((t) => now - t < this.windowMs);
    while (this.queue.length && now >= this.blockedUntil) {
      const cap = this.queue[0]!.priority === PRIORITY.background ? Math.max(1, Math.floor(this.perWindow * this.backgroundShare)) : this.perWindow;
      if (this.sent.length >= cap) break;
      this.sent.push(now);
      this.queue.shift()!.go();
    }
    if (!this.queue.length) return;
    const cap = this.queue[0]!.priority === PRIORITY.background ? Math.max(1, Math.floor(this.perWindow * this.backgroundShare)) : this.perWindow;
    const freeAt = this.sent.length >= cap ? this.sent[this.sent.length - cap]! + this.windowMs : now;
    this.timer = setTimeout(() => this.pump(), Math.max(5, Math.max(freeAt, this.blockedUntil) - now + 5));
  }
}

export type Reply =
  | { kind: 'ok'; body: any; replayed: boolean }
  | { kind: 'rejected'; status: number; code: string; message: string }
  /** We don't know whether it happened: timeout, dropped connection, 5xx or an unreadable body. */
  | { kind: 'unknown'; error: string }
  | { kind: 'limited'; retryAfterMs: number };

export class TmsError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const PATHS: Record<WriteAction, string> = { reattempt: 'reattempt', address: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' };

/** Which pincodes are served is the same for everyone and rarely changes, so ask once a day. */
const pincodes = new Map<string, { at: number; answer: { valid: boolean; serviceable: boolean } }>();

export class TmsClient {
  readonly limiter: RateLimiter;
  readonly baseUrl: string;
  /** For the demo: the TMS applies this shipment's next write, but we throw its answer away. */
  readonly loseNext = new Set<string>();
  /** How long to spend reading a shipment back when a write's fate is unknown. */
  readonly readBackMs: number;
  constructor(private key: string, private o: { baseUrl?: string; perMinute?: number; timeoutMs?: number; readBackMs?: number; fetch?: typeof fetch; limiter?: RateLimiter } = {}) {
    this.baseUrl = o.baseUrl ?? config.tmsBaseUrl;
    this.readBackMs = o.readBackMs ?? 4000;
    this.limiter = o.limiter ?? new RateLimiter(o.perMinute ?? config.tmsPerMinute);
  }

  /** One HTTP attempt. Never throws and never retries: callers decide what an unknown result means. */
  private async once(method: string, path: string, body?: unknown, idemKey?: string): Promise<Reply> {
    try {
      const res = await (this.o.fetch ?? fetch)(this.baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idemKey ? { 'idempotency-key': idemKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 5000),
      });
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after'));
        return { kind: 'limited', retryAfterMs: (Number.isFinite(wait) && wait > 0 ? wait : 5) * 1000 };
      }
      if (res.status >= 500) return { kind: 'unknown', error: `HTTP ${res.status}` };
      const json: any = await res.json();
      if (res.ok) return { kind: 'ok', body: json, replayed: res.headers.get('idempotent-replay') === 'true' };
      return { kind: 'rejected', status: res.status, code: json?.error?.code ?? `HTTP_${res.status}`, message: json?.error?.message ?? '' };
    } catch (e) {
      return { kind: 'unknown', error: (e as Error).name === 'TimeoutError' ? 'timeout' : 'connection lost' };
    }
  }

  /** Reads have no side effects, so any failure can be retried. */
  private async read(path: string, priority: Priority, deadline = Date.now() + 25_000): Promise<any> {
    let last = 'no attempt';
    for (let n = 0; ; n++) {
      if (!(await this.limiter.take(priority, deadline))) throw new TmsError('UNAVAILABLE', `TMS busy (${last})`);
      const r = await this.once('GET', path);
      if (r.kind === 'ok') return r.body;
      if (r.kind === 'rejected') throw new TmsError(r.code, r.message);
      const wait = r.kind === 'limited' ? r.retryAfterMs : backoff(n);
      if (r.kind === 'limited') this.limiter.pause(wait);
      last = r.kind === 'limited' ? 'rate limited' : r.error;
      if (Date.now() + wait > deadline) throw new TmsError('UNAVAILABLE', `TMS unavailable (${last})`);
      if (r.kind !== 'limited') await sleep(wait);
    }
  }

  async *listNdrs(status = 'open'): AsyncGenerator<Ndr[]> {
    for (let page: number | null = 1; page; ) {
      const r: any = await this.read(`/v1/ndr?status=${status}&page=${page}&per_page=50`, PRIORITY.background, Date.now() + 120_000);
      yield r.data;
      page = r.next_page ?? null;
    }
  }
  async findNdr(awb: string, priority: Priority = PRIORITY.customer, deadline?: number): Promise<Ndr | null> {
    return (await this.read(`/v1/ndr?awb=${encodeURIComponent(awb)}`, priority, deadline)).data[0] ?? null;
  }
  shipment(awb: string, deadline?: number): Promise<Shipment> {
    return this.read(`/v1/shipments/${encodeURIComponent(awb)}`, PRIORITY.customer, deadline);
  }
  async pincode(pin: string): Promise<{ valid: boolean; serviceable: boolean }> {
    const id = `${this.baseUrl}|${pin}`, known = pincodes.get(id);
    if (known && Date.now() - known.at < 86_400_000) return known.answer;
    const answer = await this.read(`/v1/pincodes/${encodeURIComponent(pin)}`, PRIORITY.customer);
    if (pincodes.size > 20_000) pincodes.clear();
    pincodes.set(id, { at: Date.now(), answer });
    return answer;
  }
  /** Sandbox helper for demos and live checks. */
  async createSandboxNdr(input: { reason_code: string; language: string; customer_name: string }): Promise<Ndr> {
    for (let n = 0; n < 6; n++) {
      await this.limiter.take(PRIORITY.customer);
      const r = await this.once('POST', '/v1/sandbox/ndr', input);
      if (r.kind === 'ok') return r.body;
      if (r.kind === 'rejected') throw new TmsError(r.code, r.message);
      await sleep(r.kind === 'limited' ? r.retryAfterMs : backoff(n));
    }
    throw new TmsError('UNAVAILABLE', 'could not create a sandbox NDR');
  }
  /** Tells the TMS where to send new NDRs. Safe to repeat. */
  async registerWebhook(url: string): Promise<void> {
    for (let n = 0; n < 6; n++) {
      await this.limiter.take(PRIORITY.background);
      const r = await this.once('POST', '/v1/webhooks', { url });
      if (r.kind === 'ok') return;
      if (r.kind === 'rejected') throw new TmsError(r.code, r.message);
      await sleep(r.kind === 'limited' ? r.retryAfterMs : backoff(n));
    }
    throw new TmsError('UNAVAILABLE', 'could not register the webhook');
  }
  /** One attempt at a write. The queue in writes.ts owns retries, always with the same key. */
  async write(awb: string, action: WriteAction, payload: unknown, idemKey: string, deadline: number): Promise<Reply> {
    if (!(await this.limiter.take(PRIORITY.write, deadline))) return { kind: 'limited', retryAfterMs: 1000 };
    const r = await this.once('POST', `/v1/shipments/${encodeURIComponent(awb)}/${PATHS[action]}`, payload, idemKey);
    if (r.kind === 'limited') this.limiter.pause(r.retryAfterMs);
    if (r.kind === 'ok' && this.loseNext.delete(awb)) return { kind: 'unknown', error: 'answer thrown away on purpose' };
    return r;
  }
}
export const backoff = (n: number) => Math.min(4000, 250 * 2 ** n) * (0.75 + Math.random() / 2);
