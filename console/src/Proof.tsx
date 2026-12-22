import { useState } from 'react';
import { api, useLive } from './api.ts';
import type { Me } from './main.tsx';
import { clockSec, LANG, REASON } from './words.ts';

const FAULT = { lost: 'The TMS books it, but its answer is lost', lost_twice: 'The answer is lost twice in a row', error: 'The TMS returns an error before booking' } as const;
type Fault = keyof typeof FAULT;

export function Proof({ me, openChat }: { me: Me; openChat: (id: string) => void }) {
  return <main className="page proof"><h1>Break it and see</h1>
    <p className="lead">These tests make real calls to the TMS sandbox, then check what it recorded.</p>
    {me.sandbox ? <><Lab openChat={openChat} /><TryIt openChat={openChat} /><Play /></> : <p className="notice">Set TMS_API_KEY to run these tests.</p>}<Report /></main>;
}
function Lab({ openChat }: { openChat: (id: string) => void }) {
  const [fault, setFault] = useState<Fault>('lost'), [runs, setRuns] = useState<{ ours?: any; naive?: any }>({}), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const run = async () => {
    setError(''); setRuns({});
    try { for (const k of ['ours', 'naive'] as const) { setBusy(k); const r = await api('/lab', { fault, naive: k === 'naive' }); setRuns((x) => ({ ...x, [k]: r })); } } catch (e) { setError((e as Error).message); }
    setBusy('');
  };
  return <section><h2>Failure lab</h2><p>A customer confirms a delivery, and we break the TMS at that moment. The same failure is then run against a simple app that tries again with a new key.</p>
    <fieldset disabled={!!busy}><legend>What goes wrong</legend>{(Object.keys(FAULT) as Fault[]).map((f) => <label key={f}><input type="radio" name="fault" checked={fault === f} onChange={() => { setFault(f); setRuns({}); }} />{FAULT[f]}</label>)}</fieldset>
    <button className="primary" disabled={!!busy} onClick={run}>{busy ? 'Running on the sandbox' : 'Run both'}</button>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="pair lab" aria-live="polite">{(['ours', 'naive'] as const).map((k) => { const r = runs[k]; return (r || busy) && <article key={k}><h3>{k === 'ours' ? 'This agent' : 'Simple retry'}</h3>{!r ? <p>{busy === k ? 'Running' : 'Waiting'}</p> : <>
      <p className={`verdict ${r.bookings === 1 ? 'good' : 'bad'}`}>{r.bookings === 1 ? '✓ 1 booking' : `✕ ${r.bookings} bookings`}</p>
      <table><thead><tr><th scope="col">Try</th><th scope="col">Key</th><th scope="col">What the TMS did</th><th scope="col">What we saw</th></tr></thead><tbody>{r.calls.map((c: any, i: number) => <tr key={i}><td>{i + 1}</td><td>{c.key}</td><td>{c.tms}</td><td>{c.we_saw}</td></tr>)}</tbody></table>
      <h4>TMS record for {r.awb}</h4><ol className="timeline">{r.timeline.map((e: any, i: number) => <li key={i}><time>{clockSec(e.at)}</time><span>{e.event.replaceAll('_', ' ').toLowerCase()}, {e.detail}</span></li>)}</ol>
      {r.conversation_id && <button onClick={() => openChat(r.conversation_id)}>Open this chat</button>}</>}</article>; })}</div>
  </section>;
}
function TryIt({ openChat }: { openChat: (id: string) => void }) {
  const [reason, setReason] = useState('ADDRESS_ISSUE'), [language, setLanguage] = useState('hi'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <section><h2>Try it as a customer</h2><p>Creates a failed delivery in the sandbox and starts a chat. Open it, then choose "Write as the customer".</p>
    <form className="do" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { openChat((await api('/demo', { reason, language })).id); } catch (x) { setError((x as Error).message); setBusy(false); } }}>
      <label>Why it failed<select value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REASON).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label>Language on file<select value={language} onChange={(e) => setLanguage(e.target.value)}>{Object.entries(LANG).filter(([v]) => v !== 'unknown').map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <button className="primary" disabled={busy}>Start a test chat</button></form>{error && <p className="error" role="alert">{error}</p>}</section>;
}
function Play() {
  const { data: p, reload } = useLive<any>('/play', 2000), [error, setError] = useState('');
  return <section><h2>Play sample customers</h2><p>Picks 12 of the supplied sample chats at random and plays them on the sandbox. They appear under Test chats, never as customers. This takes a couple of minutes, because the TMS allows 30 calls a minute.</p>
    <button className="primary" disabled={p?.running} onClick={async () => { setError(''); try { await api('/play', {}); await reload(); } catch (e) { setError((e as Error).message); } }}>{p?.running ? `Played ${p.done} of ${p.total}` : 'Play 12 customers'}</button>
    {p && !p.running && p.total > 0 && <p>{p.done - p.failed} of {p.total} played{p.failed ? `; ${p.failed} stopped because the TMS did not answer` : ''}. Open Numbers and pick Test chats.</p>}{error && <p className="error" role="alert">{error}</p>}</section>;
}
function Report() {
  const { data: r } = useLive<any>('/report');
  if (!r) return null;
  if (r.missing) return <section><h2>Test report</h2><p>No report yet. Run the eval to create one.</p></section>;
  return <section><h2>Test report</h2><p>{r.total} conversations played against a copy of the TMS that loses 20% of its answers and fails 10% of requests. A pass means the final TMS record is right, nothing was written twice, and no money was promised. {r.llm ? `Read by ${r.llm}, with rules as backup.` : 'This run used rules only, with the LLM off.'}</p>
    <table><thead><tr><th scope="col">Set</th><th scope="col">Passed</th><th scope="col">Rate</th><th scope="col">First run</th></tr></thead><tbody>{r.sets.map((s: any) => <tr key={s.name}><th scope="row">{s.name}</th><td>{s.passed} of {s.total}</td><td>{((100 * s.passed) / s.total).toFixed(1)}%</td><td>{s.first == null ? '' : `${s.first} of ${s.total}`}</td></tr>)}</tbody></table>
    <p className="fine">We wrote the harder sets ourselves. The first run shows how the agent did on wording it had never seen: about 88% with rules only. Each set was used to improve it afterwards.</p>
    <h3>What still fails</h3>{r.failures.length ? <ul className="fails">{r.failures.map((f: any, i: number) => <li key={i}><p>{f.turns.map((t: string) => `“${t}”`).join(', then ')}</p><p className="fine">{f.wrong}</p></li>)}</ul> : <p>Nothing in these sets.</p>}</section>;
}
