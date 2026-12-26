import pg from 'pg';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';

export type Row = Record<string, any>;
export interface Queryable {
  q<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (t: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Other copies of the app may be using the same database. */
  shared: boolean;
}

const SCHEMA = `
create table if not exists tenants (
  id text primary key, key_cipher text not null, kind text not null, created_at timestamptz not null default now());
create table if not exists ndrs (
  id bigserial primary key, tenant_id text not null references tenants(id), ndr_id text not null, awb text not null,
  brand text not null, reason_code text not null, attempted_at timestamptz, customer_name text, customer_phone text,
  language text, payload jsonb not null, received_at timestamptz not null default now(), unique (tenant_id, ndr_id));
create table if not exists conversations (
  id text primary key, tenant_id text not null references tenants(id), ndr_id text not null, awb text not null, channel text not null,
  brand text not null, reason_code text not null, language text, status text not null, outcome text,
  needs_ops boolean not null default false, ops_reason text, state jsonb not null, shipment jsonb not null,
  phone text, customer_name text, created_at timestamptz not null default now(), last_inbound_at timestamptz,
  last_outbound_at timestamptz, reminded_at timestamptz, resolved_at timestamptz);
create index if not exists conversations_awb on conversations (tenant_id, awb);
create index if not exists conversations_status on conversations (status, last_outbound_at);
create table if not exists messages (
  id bigserial primary key, conversation_id text not null references conversations(id), direction text not null,
  author text not null, body text not null, created_at timestamptz not null default now());
create index if not exists messages_conv on messages (conversation_id, id);
create table if not exists decisions (
  id text primary key, conversation_id text not null references conversations(id), tenant_id text not null, awb text not null,
  status text not null, message_id bigint, detail jsonb not null, lease_until timestamptz, created_at timestamptz not null default now(), done_at timestamptz);
-- The database itself refuses a second unfinished decision for one shipment.
create unique index if not exists decisions_one_open on decisions (tenant_id, awb) where status = 'open';
create table if not exists tms_writes (
  id text primary key, decision_id text not null references decisions(id), seq int not null, action text not null, payload jsonb not null,
  idem_key text not null unique, status text not null, attempts int not null default 0, last_error text, response jsonb,
  next_try_at timestamptz not null default now(), created_at timestamptz not null default now(), done_at timestamptz, unique (decision_id, seq));
create table if not exists events (
  id bigserial primary key, tenant_id text not null, awb text not null, conversation_id text, kind text not null,
  detail jsonb not null default '{}', at timestamptz not null default now());
create index if not exists events_awb on events (tenant_id, awb, id);
create table if not exists llm_calls (
  id bigserial primary key, conversation_id text, model text not null, prompt text not null, output jsonb, input_tokens int not null default 0,
  output_tokens int not null default 0, usd double precision not null default 0, ms int, error text, at timestamptz not null default now());
create table if not exists locks (name text primary key, holder text not null, until timestamptz not null);
create table if not exists notes (name text primary key, value jsonb not null);
create table if not exists demo_faults (awb text primary key);
create table if not exists practice_parcels (awb text primary key, ndr jsonb not null, parcel jsonb not null, replays jsonb not null default '{}');
create table if not exists guest_uses (id bigserial primary key, who text not null, at timestamptz not null default now());
create table if not exists opt_outs (
  scope text primary key, conversation_id text, at timestamptz not null default now());
alter table conversations add column if not exists assignee text;
alter table conversations add column if not exists demo text; -- the visitor who started it in the open demo
alter table ndrs add column if not exists contacted boolean not null default false;
alter table llm_calls add column if not exists message_id bigint;
create table if not exists calls (
  id text primary key, conversation_id text not null unique references conversations(id), status text not null, state jsonb not null,
  started_by text not null, created_at timestamptz not null default now(), ended_at timestamptz);
create table if not exists brand_configs (
  brand text primary key, tone text not null default 'friendly', allowed jsonb not null default '["reattempt","address","prepaid","rto"]',
  languages jsonb not null default '["en","hinglish","hi","ta"]');
alter table brand_configs add column if not exists voice_call boolean not null default false;
`;

export async function openDb(opts: { url?: string; dataDir?: string } = {}): Promise<Db> {
  const db = opts.url ? openPg(opts.url) : await openLite(opts.dataDir);
  // Copies of the app can start together, so only one creates the tables, and a start with nothing new to add touches none.
  const version = createHash('sha256').update(SCHEMA).digest('hex').slice(0, 16);
  const current = await db.q(`select value from notes where name = 'schema'`).catch(() => []);
  if (current[0]?.value !== version)
    await db.exec(`begin; select pg_advisory_xact_lock(7270001); ${SCHEMA} insert into notes (name, value) values ('schema', '"${version}"') on conflict (name) do update set value = excluded.value; commit;`);
  return db;
}

type Opened = Db & { exec(sql: string): Promise<void> };

function openPg(url: string): Opened {
  pg.types.setTypeParser(20, Number); // bigint ids fit in a JS number here
  // "require" already means full checking in this driver; saying so keeps it that way and stops a warning on every start.
  const pool = new pg.Pool({ connectionString: url.replace(/sslmode=(prefer|require|verify-ca)\b/, 'sslmode=verify-full'), max: Number(process.env.DB_POOL_MAX) || 10 });
  pool.on('error', (e) => console.error('postgres pool error', e.message));
  return {
    shared: true,
    q: async (sql, params = []) => (await pool.query(sql, params)).rows as any[],
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const out = await fn({ q: async (sql, params = []) => (await c.query(sql, params)).rows as any[] });
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback');
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

/** PGlite is real Postgres compiled to WASM: used for local work and tests, no server needed. */
async function openLite(dataDir?: string): Promise<Opened> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const { PGlite, types: liteTypes } = await import('@electric-sql/pglite');
  const lite = await PGlite.create({ dataDir, parsers: { [liteTypes.INT8]: Number } });
  return {
    shared: false,
    q: async (sql, params = []) => (await lite.query(sql, params as any[])).rows as any[],
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
    tx: (fn) => lite.transaction((t) => fn({ q: async (sql, params = []) => (await t.query(sql, params as any[])).rows as any[] })) as any,
  };
}

export const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';
