import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Engine } from '../engine.ts';
import type { Tenants } from '../tenants.ts';
import { TmsError } from '../tms/client.ts';

// Forgiving about form, so a small slip in a test script isn't scored as a wrong answer.
const Start = z.object({ awb: z.string().trim().min(1).max(64), tms_api_key: z.string().trim().min(1).max(256) });
const Message = z.object({ text: z.union([z.string(), z.number()]).transform((t) => String(t).slice(0, 4000)) });
const wrap = (texts: string[]) => texts.map((text) => ({ text }));

/** The test hooks from the brief. Registered only when EVAL_HOOKS_ENABLED=true. */
export function evalRoutes(app: FastifyInstance, engine: Engine, tenants: Tenants) {
  /** The brief wants the reply only after the write is finished. Many chats on one key queue for its 30 calls a minute, so wait. */
  const WAIT_MS = 85_000;
  app.post('/api/eval/conversations', async (req, reply) => {
    const body = Start.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'awb and tms_api_key are required' });
    const { id: tenantId, client } = await tenants.register(body.data.tms_api_key, 'eval');
    try {
      const deadline = Date.now() + WAIT_MS, typed = body.data.awb;
      const ndr = (await client.findNdr(typed, undefined, deadline)) ?? (typed === typed.toUpperCase() ? null : await client.findNdr(typed.toUpperCase(), undefined, deadline));
      if (!ndr) return reply.code(404).send({ error: 'no NDR for this awb' });
      // A fresh NDR already tells us everything, so when the key is busy we save the second call. We always look again
      // if the NDR is closed or we have talked about this parcel before, because then its state may have changed.
      const changed = ndr.status === 'closed' || (await engine.hasTalked(tenantId, ndr.awb));
      const shipment = changed || client.limiter.spare > 12 ? await client.shipment(ndr.awb, deadline) : undefined;
      const c = await engine.start({ tenantId, ndr, channel: 'eval', shipment });
      return { conversation_id: c.id, messages: wrap(c.messages) };
    } catch (e) {
      if (!(e instanceof TmsError)) throw e;
      return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'UNAVAILABLE' ? 503 : 401).send({ error: `TMS: ${e.code}` });
    }
  });
  app.post('/api/eval/conversations/:id/messages', async (req, reply) => {
    const body = Message.safeParse(req.body), { id } = req.params as { id: string };
    if (!body.success) return reply.code(400).send({ error: 'text is required' });
    const c = await engine.load(id);
    if (!c || c.channel !== 'eval') return reply.code(404).send({ error: 'conversation not found' });
    return { messages: wrap(await engine.receive(id, body.data.text, { waitMs: WAIT_MS })) };
  });
}
