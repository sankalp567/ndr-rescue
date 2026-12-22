import type { Queryable } from './db.ts';

/** Append-only timeline. Every step on a shipment goes through here. */
export const logEvent = (db: Queryable, e: { tenantId: string; awb: string; conversationId?: string | null; kind: string; detail?: unknown }) =>
  db.q(`insert into events (tenant_id, awb, conversation_id, kind, detail) values ($1,$2,$3,$4,$5)`,
    [e.tenantId, e.awb, e.conversationId ?? null, e.kind, JSON.stringify(e.detail ?? {})]);
