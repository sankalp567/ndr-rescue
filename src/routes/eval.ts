import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Engine } from '../engine.ts';
import type { Tenants } from '../tenants.ts';
import { TmsError } from '../tms/client.ts';

const Start = z.object({ awb: z.string().min(1).max(64), tms_api_key: z.string().min(1).max(256) });
const Message = z.object({ text: z.string().max(4000) });
const wrap = (texts: string[]) => texts.map((text) => ({ text }));

/** The test hooks from the brief. Registered only when EVAL_HOOKS_ENABLED=true. */
export function evalRoutes(app: FastifyInstance, engine: Engine, tenants: Tenants) {
  app.post('/api/eval/conversations', async (req, reply) => {
    const body = Start.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'awb and tms_api_key are required' });
    const { id: tenantId, client } = await tenants.register(body.data.tms_api_key, 'eval');
    try {
      const [ndr, shipment] = await Promise.all([client.findNdr(body.data.awb), client.shipment(body.data.awb)]);
      if (!ndr) return reply.code(404).send({ error: 'no NDR for this awb' });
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
    return { messages: wrap(await engine.receive(id, body.data.text, { waitMs: 50_000 })) };
  });
}
