import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db.ts';
import type { Engine } from '../engine.ts';

const Message = z.object({ text: z.string().trim().min(1).max(2000) });

/** The WhatsApp-style chat. The conversation id is an unguessable UUID and is the customer's only credential. */
export function chatRoutes(app: FastifyInstance, db: Db, engine: Engine) {
  app.get('/api/chat/:id', async (req, reply) => {
    const c = await engine.load((req.params as any).id);
    if (!c) return reply.code(404).send({ error: 'not found' });
    const messages = await db.q(`select id, direction, body, created_at from messages where conversation_id = $1 order by id`, [c.id]);
    return { brand: c.brand, closed: c.status === 'opted_out', messages };
  });
  app.post('/api/chat/:id', async (req, reply) => {
    const body = Message.safeParse(req.body), id = (req.params as any).id;
    if (!body.success) return reply.code(400).send({ error: 'text is required' });
    if (!(await engine.load(id))) return reply.code(404).send({ error: 'not found' });
    return { messages: (await engine.receive(id, body.data.text)).map((text) => ({ text })) };
  });
  app.get('/c/:id', async (_req, reply) => reply.type('text/html').send(PAGE));
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dellivery chat</title><style>
*{box-sizing:border-box}body{margin:0;font:16px/1.4 system-ui,"Noto Sans Devanagari","Noto Sans Tamil",sans-serif;background:#e9e4dc;color:#111b21;height:100dvh;display:flex;flex-direction:column}
header{background:#075e54;color:#fff;padding:12px 16px;font-weight:600}header small{display:block;font-weight:400;opacity:.85}
main{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:6px}
.m{max-width:82%;padding:8px 10px;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;background:#fff;align-self:flex-start}.m.in{background:#d9fdd3;align-self:flex-end}.m time{display:block;font-size:12px;color:#54656f;text-align:right}
form{display:flex;gap:8px;padding:8px;background:#f0f2f5}input{flex:1;font:inherit;min-width:0;border:1px solid #c5ccd0;border-radius:20px;padding:10px 16px}button{font:inherit;border:0;border-radius:20px;background:#00735f;color:#fff;padding:10px 18px}button:disabled{opacity:.5}
#s{min-height:1.4em;padding:0 16px;font-size:14px;color:#54656f}</style></head><body>
<header>Dellivery<small id="b">Delivery help</small></header><main id="l" aria-live="polite"></main><div id="s" role="status"></div>
<form id="f"><input id="t" aria-label="Message" placeholder="Message" autocomplete="off" maxlength="2000"><button>Send</button></form>
<script>
const id=location.pathname.split('/').pop(),$=x=>document.getElementById(x);let seen=0,busy=false;
async function load(){try{const r=await fetch('/api/chat/'+id);if(!r.ok){$('s').textContent='This chat was not found.';return}const d=await r.json();$('b').textContent='About your '+d.brand+' order';
for(const m of d.messages){if(m.id<=seen)continue;seen=m.id;const e=document.createElement('div');e.className='m '+m.direction;e.textContent=m.body;const t=document.createElement('time');t.textContent=new Date(m.created_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});e.append(t);$('l').append(e);$('l').scrollTop=1e9}
if(!busy)$('s').textContent=d.closed?'You have opted out. You will not get more messages.':''}catch{$('s').textContent='You are offline. Trying again...'}}
$('f').onsubmit=async e=>{e.preventDefault();const text=$('t').value.trim();if(!text||busy)return;busy=true;$('t').value='';$('s').textContent='typing...';const b=document.querySelector('button');b.disabled=true;
try{const p=fetch('/api/chat/'+id,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})});setTimeout(load,300);const r=await p;if(!r.ok)throw 0;busy=false;await load()}catch{busy=false;$('t').value=text;$('s').textContent='Not sent. Please try again.'}b.disabled=false;$('t').focus()};
load();setInterval(load,2500)</script></body></html>`;
