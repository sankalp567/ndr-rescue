import { useState } from 'react';
import { useLive } from './api.ts';
import { Which } from './bits.tsx';
import type { Me, Source } from './main.tsx';
import { duration, LANG, opsReason, REASON } from './words.ts';

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(a && a / b < 0.1 ? 1 : 0)}%` : 'n/a');
const inr = (n: number) => `₹${n.toFixed(2)}`;

export function Numbers({ source, me, pick }: { source: Source; me: Me; pick: (s: Source) => void }) {
  const { data: d, error } = useLive<any>(`/metrics?source=${source}`, 10_000);
  if (!d) return <main className="page"><p>{error ?? 'Adding it up'}</p></main>;
  const kind = me.guest ? 'demo chats' : 'test chats', t = d.total, n = (x: number) => x.toLocaleString('en-IN');
  const steps: [string, number, string][] = [['Contacted', t.contacted, 'got our first message'], ['Replied', t.replied, 'wrote back at least once'], ['Resolved', t.resolved, 'booked, returned or opted out'], ['Rescued', t.rescued, 'have a new delivery booked']];
  return <main className="page numbers">
    <header className="top"><div><h1>{t.contacted ? <>{pct(t.rescued, t.contacted)} of {n(t.contacted)} {source === 'chat' ? 'customers' : kind} rescued</> : source === 'chat' ? 'No customers contacted yet' : `No ${kind} yet`}</h1>
    <p className="lead">{source === 'eval' && `These are ${kind}, not customers. `}Rescued means a new delivery is booked. The sandbox does not report whether it later succeeds.</p></div>{!me.guest && <Which source={source} pick={pick} />}</header>
    {source === 'chat' && t.contacted > 0 && !t.replied && <p className="notice calm">Nobody has replied, because the sandbox’s customers aren’t real people. <button className="link" onClick={() => pick('eval')}>See the numbers for test chats</button></p>}
    <section aria-label="From contact to rescue" className="funnel">{steps.map(([name, v, what]) => <div key={name} title={`${name}: ${n(v)} of ${n(t.contacted)}, ${pct(v, t.contacted)}`}>
      <span className="name"><b>{name}</b> {what}</span><span className="track"><i style={{ width: `${t.contacted ? (100 * v) / t.contacted : 0}%` }} /></span><span className="value"><b>{n(v)}</b> {pct(v, t.contacted)}</span></div>)}</section>
    <div className="pair">
      <section><h2>Time to resolve</h2><p className="figure">{duration(t.median_seconds)}</p><p>Median, from our first message to a confirmed outcome in the TMS. The target is under 2 hours.</p></section>
      <section><h2>Needs a person now</h2><p className="figure">{n(t.needs_ops)}</p><p>{t.needs_ops ? 'Open Chats and pick "Needs a person".' : 'The queue is clear.'}</p></section>
    </div>
    <Cost d={d} me={me} />
    <div className="pair">
      <Table title="By reason" rows={d.byReason} label={(x) => REASON[x] ?? x} /><Table title="By language" rows={d.byLanguage} label={(x) => LANG[x] ?? x} />
    </div>
    <section><h2>Why chats went to staff</h2>{d.handovers.length ? <table><tbody>{d.handovers.map((h: any) => <tr key={h.name}><th scope="row">{opsReason(h.name)}</th><td>{n(h.n)}</td></tr>)}</tbody></table> : <p>None so far.</p>}</section>
  </main>;
}
function Table({ title, rows, label }: { title: string; rows: any[]; label: (x: string) => string }) {
  return <section><h2>{title}</h2><table><thead><tr><th scope="col">{title.slice(3)}</th><th scope="col">Contacted</th><th scope="col">Replied</th><th scope="col">Rescued</th></tr></thead><tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{label(r.name)}</th><td>{r.contacted.toLocaleString('en-IN')}</td><td>{pct(r.replied, r.contacted)}</td><td>{pct(r.rescued, r.contacted)}</td></tr>)}</tbody></table></section>;
}
function Cost({ d, me }: { d: any; me: Me }) {
  const [rate, setRate] = useState(String(d.cost.usd_inr)), [fee, setFee] = useState(String(d.cost.message_fee_inr));
  const llm = d.cost.llm_usd * (Number(rate) || 0), chat = d.cost.messages * (Number(fee) || 0), each = d.total.rescued ? (llm + chat) / d.total.rescued : null, LIMIT = 10;
  return <section className="cost"><h2>Cost per rescued parcel</h2>
    <p className="figure">{each === null ? 'No rescues yet' : inr(each)}</p>
    {each !== null && <><p>{each <= LIMIT ? `Under the ₹${LIMIT} limit.` : `Over the ₹${LIMIT} limit.`} Each return costs the brand ₹150 to ₹200.</p>
      <div className="gauge" role="img" aria-label={`${inr(each)} against a limit of ₹${LIMIT}`}><i className={each > LIMIT ? 'over' : ''} style={{ width: `${Math.min(100, (each / (LIMIT * 1.5)) * 100)}%` }} /><s style={{ left: `${100 / 1.5}%` }}><span>₹{LIMIT} limit</span></s></div></>}
    <table><tbody>
      <tr><th scope="row">LLM, {d.cost.llm_calls.toLocaleString('en-IN')} calls{me.llm ? '' : ' (LLM is off, rules only)'}</th><td>{inr(llm)}</td></tr>
      <tr><th scope="row">Chat fees, {d.cost.messages.toLocaleString('en-IN')} messages sent</th><td>{inr(chat)}</td></tr></tbody></table>
    <div className="assume"><p>Our assumptions. Change them to match your contract:</p><label>Rupees per US dollar<input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></label><label>Fee per message sent, in rupees<input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></label></div>
    <p className="fine">Staff time and hosting are not included.</p>
  </section>;
}
