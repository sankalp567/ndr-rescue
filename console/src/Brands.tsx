import { useState } from 'react';
import { api, useLive } from './api.ts';
import { ACTION, LANG } from './words.ts';

const TONE = { friendly: 'Friendly: first name and a smile', neutral: 'Neutral: first name, plain', formal: 'Formal: no first name, signed by Dellivery' };
const CAN = ['reattempt', 'address', 'prepaid', 'rto'], LANGS = ['en', 'hinglish', 'hi', 'ta'];

export function Brands({ readOnly }: { readOnly: boolean }) {
  const { data, error } = useLive<any[]>('/brands');
  return <main className="page brands"><h1>Brand settings</h1><p className="lead">Tone and language apply to new chats. If a customer asks for something a brand does not allow, the chat goes to staff.</p>
    {readOnly && <p className="notice calm">You can look around here. Changing a brand’s settings needs the staff password.</p>}
    {error && <p className="error">{error}</p>}{data?.map((b) => <Brand key={b.brand} b={b} readOnly={readOnly} />)}{data && !data.length && <p>Brands appear here once their first failed delivery arrives.</p>}</main>;
}
function Brand({ b, readOnly }: { b: any; readOnly: boolean }) {
  const [v, setV] = useState({ tone: b.tone, allowed: b.allowed as string[], languages: b.languages as string[], voice_call: b.voice_call as boolean }), [note, setNote] = useState(''), [saved, setSaved] = useState(JSON.stringify(v));
  const toggle = (k: 'allowed' | 'languages', x: string) => { setNote(''); setV({ ...v, [k]: v[k].includes(x) ? v[k].filter((y) => y !== x) : [...v[k], x] }); };
  const boxes = (k: 'allowed' | 'languages', list: string[], names: Record<string, string>, legend: string) => <fieldset><legend>{legend}</legend>{list.map((x) => <label key={x}><input type="checkbox" disabled={readOnly} checked={v[k].includes(x)} onChange={() => toggle(k, x)} />{names[x]}</label>)}</fieldset>;
  return <form onSubmit={async (e) => { e.preventDefault(); try { await api(`/brands/${encodeURIComponent(b.brand)}`, v, 'PUT'); setSaved(JSON.stringify(v)); setNote('Saved'); } catch (x) { setNote((x as Error).message); } }}>
    <h2>{b.brand}</h2>
    <label>Tone<select disabled={readOnly} value={v.tone} onChange={(e) => { setNote(''); setV({ ...v, tone: e.target.value }); }}>{Object.entries(TONE).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
    {boxes('allowed', CAN, ACTION, 'The agent may')}{boxes('languages', LANGS, LANG, 'Languages')}
    <label className="wide"><input type="checkbox" disabled={readOnly} checked={v.voice_call} onChange={() => { setNote(''); setV({ ...v, voice_call: !v.voice_call }); }} />Call once if the reminder is not answered, before passing the chat to staff</label>
    {!readOnly && <div className="save"><button className="primary" disabled={!v.languages.length || JSON.stringify(v) === saved}>Save changes</button><span role="status">{v.languages.length ? note : 'Pick at least one language.'}</span></div>}</form>;
}
