import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { quickReplies } from '../agent/quick.ts';
import type { Db } from '../db.ts';
import type { Conversation, Engine } from '../engine.ts';
import type { Sessions } from '../session.ts';

const Message = z.object({ text: z.string().trim().min(1).max(2000) });

/** The WhatsApp-style chat. The conversation id is an unguessable UUID and is the customer's only credential. */
export function chatRoutes(app: FastifyInstance, db: Db, engine: Engine, sessions: Sessions) {
  /** Visitors can see the ids of each other's demo chats, so there an id alone isn't enough to write. */
  const mayWrite = (c: Conversation, req: FastifyRequest) => { const s = c.demo ? sessions.read(req) : null; return !c.demo || Boolean(s && (!s.guest || s.guest === c.demo)); };
  const NOT_YOURS = { error: 'Only the person who started this demo chat can write in it.' };
  app.get('/api/chat/:id', async (req, reply) => {
    const c = await engine.load((req.params as any).id);
    if (!c) return reply.code(404).send({ error: 'not found' });
    const messages = await db.q(`select id, direction, body, created_at from messages where conversation_id = $1 order by id`, [c.id]);
    const [call] = await db.q(`select status from calls where conversation_id = $1`, [c.id]);
    return { brand: c.brand, readonly: !mayWrite(c, req), language: c.language ?? 'en', closed: c.status === 'opted_out', quick: c.status === 'active' && mayWrite(c, req) ? quickReplies(c.state, c.language ?? 'en', new Date()) : [], call: call?.status ?? null, messages };
  });
  app.post('/api/chat/:id', async (req, reply) => {
    const body = Message.safeParse(req.body), id = (req.params as any).id;
    if (!body.success) return reply.code(400).send({ error: 'text is required' });
    const c = await engine.load(id);
    if (!c) return reply.code(404).send({ error: 'not found' });
    if (!mayWrite(c, req)) return reply.code(403).send(NOT_YOURS);
    return { messages: (await engine.receive(id, body.data.text)).map((text) => ({ text })) };
  });
  app.post('/api/chat/:id/call', async (req, reply) => {
    const body = z.object({ action: z.enum(['answer', 'key', 'hangup']), key: z.string().regex(/^[0-9]$/).optional() }).safeParse(req.body), id = (req.params as any).id;
    if (!body.success) return reply.code(400).send({ error: 'bad request' });
    const c = await engine.load(id);
    if (!c) return reply.code(404).send({ error: 'not found' });
    if (!mayWrite(c, req)) return reply.code(403).send(NOT_YOURS);
    return { screen: await engine.callAction(id, body.data) };
  });
  app.get('/c/:id', async (_req, reply) => reply.type('text/html').send(PAGE));
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dellivery chat</title><style>
*{box-sizing:border-box}body{margin:0;font:16px/1.42 system-ui,"Noto Sans Devanagari","Noto Sans Tamil",sans-serif;background:#efeae2;color:#111b21;height:100dvh;display:flex;flex-direction:column}
header{background:#0c3b34;color:#fff;padding:10px 14px;display:flex;gap:12px;align-items:center}header svg{flex:none}header b{display:block;line-height:1.25}header small{opacity:.9;font-size:13.5px}
main{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:4px}
.d{align-self:center;background:#fff;border-radius:8px;padding:3px 12px;font-size:13px;color:#54656f;margin:8px 0}
.m{max-width:84%;padding:7px 10px 5px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;background:#fff;align-self:flex-start;box-shadow:0 1px 1px #0000001f}.m.in{background:#d9fdd3;align-self:flex-end}.m.out.first{border-top-left-radius:0;margin-top:6px}.m.in.first{border-top-right-radius:0;margin-top:6px}.m time{display:block;font-size:12px;color:#54656f;text-align:right;margin-top:1px}
.m a{color:#0a6cad}
#w{display:none;gap:4px;padding:13px 14px;margin-top:6px}#w.on{display:flex}#w s{width:8px;height:8px;border-radius:50%;background:#8696a0}@media(prefers-reduced-motion:no-preference){#w s{animation:b 1.1s infinite}#w s:nth-child(2){animation-delay:.15s}#w s:nth-child(3){animation-delay:.3s}@keyframes b{30%{transform:translateY(-5px)}}}
#q{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px}#q:not(:empty){padding-bottom:10px}#q button{background:#fff;color:#00735f;border:1px solid #9fc9bf;font-weight:600;padding:8px 14px}
form{display:flex;gap:8px;padding:8px;background:#f0f2f5}input{flex:1;font:inherit;min-width:0;border:1px solid #c5ccd0;border-radius:22px;padding:10px 16px}button{font:inherit;border:0;border-radius:22px;background:#00735f;color:#fff;padding:10px 18px;cursor:pointer}button:disabled{opacity:.5}#f button{width:44px;height:44px;padding:0;border-radius:50%;display:grid;place-items:center;flex:none}#f button:hover{background:#0c3b34}:focus-visible{outline:3px solid #0a6cad;outline-offset:2px}
#s:not(:empty){padding:6px 16px;font-size:14px;color:#3b4a54;background:#f0f2f5}
#call{position:fixed;inset:0;z-index:10;background:#0c3b34;color:#fff;display:none;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px;text-align:center}#call.on{display:flex}#call h2{margin:0;font-size:24px}#call p{margin:0;max-width:34ch;font-size:18px}#keys{display:grid;gap:10px;width:min(320px,100%)}#keys button{background:#fff;color:#0c3b34;text-align:left;border-radius:8px;padding:12px 16px}#keys b{display:inline-block;width:1.6em}#keys .pick{background:#ffb526;text-align:center;font-weight:600}#end{background:#c62828}</style></head><body>
<div id="call" role="dialog" aria-label="Phone call"><h2>Dellivery</h2><p id="say" aria-live="assertive"></p><div id="keys"></div><button id="end">End call</button></div>
<header><svg width="38" height="38" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="15" fill="#ffb526"/><path d="M8.5 15.6l4.4 4.4 8.8-10" fill="none" stroke="#0c3b34" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>Dellivery</b><small id="b">Automated delivery assistant</small></div></header><main id="l" aria-live="polite"><div class="m out" id="w" aria-label="Typing"><s></s><s></s><s></s></div></main><div id="q" role="group" aria-label="Quick replies"></div><div id="s" role="status"></div>
<form id="f"><input id="t" aria-label="Message" placeholder="Message" autocomplete="off" maxlength="2000"><button aria-label="Send"><svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M2.6 3.2 18 10 2.6 16.8l1.6-5.6L11 10 4.2 8.8Z"/></svg></button></form>
<script>
const id=location.pathname.split('/').pop(),$=x=>document.getElementById(x);let seen=0,busy=false,day='',who='',quick='';
async function load(){try{const r=await fetch('/api/chat/'+id);if(!r.ok){$('s').textContent='This chat was not found.';return}const d=await r.json();$('b').textContent='About your '+d.brand+' order';
for(const m of d.messages){if(m.id<=seen)continue;seen=m.id;const at=new Date(m.created_at),on=at.toLocaleDateString([],{weekday:'long',day:'numeric',month:'long'});if(on!==day){day=on;who='';const h=document.createElement('div');h.className='d';h.textContent=at.toDateString()===new Date().toDateString()?'Today':on;$('w').before(h)}
const e=document.createElement('div');e.className='m '+m.direction+(who===m.direction?'':' first');who=m.direction;for(const part of m.body.split(/(https?:[^ ]+)/)){if(part.startsWith('https:')||part.startsWith('http:')){const a=document.createElement('a');a.href=part;a.textContent=part;a.target='_blank';a.rel='noreferrer';e.append(a)}else e.append(part)}const t=document.createElement('time');t.textContent=new Date(m.created_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});e.append(t);$('w').before(e);$('l').scrollTop=1e9}
const k=busy?'':(d.quick||[]).join('|');if(k!==quick){quick=k;$('q').replaceChildren(...k.split('|').filter(Boolean).map(x=>{const b=document.createElement('button');b.type='button';b.textContent=x;b.onclick=()=>send(x);return b}));$('l').scrollTop=1e9}
if(d.readonly){$('f').style.display='none';$('s').textContent='Another visitor started this demo chat, so you can only read it.';return}ring(d);if(!busy)$('s').textContent=d.closed?'You have opted out. You will not get more messages.':''}catch{$('s').textContent='You are offline. Trying again...'}}
async function send(text){if(!text||busy)return;busy=true;$('t').value='';$('q').replaceChildren();quick='';$('s').textContent='';const b=$('f').querySelector('button');b.disabled=true;const dots=setTimeout(()=>{$('w').classList.add('on');$('l').scrollTop=1e9},350);
try{const p=fetch('/api/chat/'+id,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})});setTimeout(load,150);const r=await p;if(!r.ok)throw 0;busy=false;clearTimeout(dots);$('w').classList.remove('on');await load()}catch{busy=false;clearTimeout(dots);$('w').classList.remove('on');$('t').value=text;$('s').textContent='Not sent. Please try again.'}b.disabled=false}
$('f').onsubmit=e=>{e.preventDefault();send($('t').value.trim()).then(()=>$('t').focus())};
// The console's "Try it" page types for the visitor. Only our own pages may do this.
addEventListener('message',e=>{if(e.origin===location.origin&&e.data&&typeof e.data.say==='string')send(e.data.say)});
let calling=false,lang='en',menu=[];const box=$('call'),LANG={en:'en-IN',hinglish:'en-IN',hi:'hi-IN',ta:'ta-IN'},T={en:['Incoming call about your order','Answer','End call'],hinglish:['Aapke order ke baare mein call','Uthayein','Call kaatein'],hi:['आपके ऑर्डर के बारे में कॉल','उठाएं','कॉल काटें'],ta:['உங்கள் ஆர்டர் பற்றிய அழைப்பு','எடுக்கவும்','அழைப்பை முடிக்கவும்']};
// Only voices that run on this device: some browser voices send the text to a server.
// Voices load late, so the first sentence waits for them. Without a voice for the language, the text on screen is enough.
function voice(){const l=speechSynthesis.getVoices().filter(v=>v.localService).map(v=>[v,v.lang.replace('_','-')]);return(l.find(x=>x[1]===LANG[lang])||l.find(x=>x[1].slice(0,2)===LANG[lang].slice(0,2))||[])[0]}
function speak(t){try{speechSynthesis.cancel();if(!speechSynthesis.getVoices().length){speechSynthesis.addEventListener('voiceschanged',()=>{if(calling&&$('say').textContent&&t.startsWith($('say').textContent))speak(t)},{once:true});return}const v=voice();if(!v)return;const u=new SpeechSynthesisUtterance(t);u.voice=v;u.lang=v.lang;speechSynthesis.speak(u)}catch{}}
function keys(list){menu=list;$('keys').replaceChildren(...list.map(o=>{const b=document.createElement('button'),k=document.createElement('b');k.textContent=o.key;b.append(k,o.label);b.onclick=()=>act(o.key==='answer'?{action:'answer'}:{action:'key',key:o.key});return b}))}
async function act(a){keys([]);try{const r=await fetch('/api/chat/'+id+'/call',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(a)});if(!r.ok)throw 0;const s=(await r.json()).screen;if(!s)return hang();$('say').textContent=s.say;speak(s.say+' '+(s.options.length&&!/1/.test(s.say)?s.options.map(o=>o.key+': '+o.label).join('. '):''));keys(s.options);load();if(s.over)setTimeout(hang,Math.max(4000,s.say.length*90))}catch{$('say').textContent='Connection lost.';setTimeout(hang,2000)}}
function hang(){calling=false;box.classList.remove('on');try{speechSynthesis.cancel()}catch{}load()}
function ring(d){lang=d.language;if(d.call==='ringing'&&!calling){calling=true;box.classList.add('on');$('say').textContent=T[lang][0];keys([{key:'answer',label:T[lang][1]}]);const pick=$('keys').firstChild;pick.textContent=T[lang][1];pick.className='pick';pick.focus();$('end').textContent=T[lang][2]}else if(calling&&d.call==='missed')hang()}
$('end').onclick=()=>{act({action:'hangup'})};addEventListener('keydown',e=>{if(calling&&menu.some(o=>o.key===e.key)){e.preventDefault();act({action:'key',key:e.key})}});
try{speechSynthesis.getVoices()}catch{}load();setInterval(load,2500)</script></body></html>`;
