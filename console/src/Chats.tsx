import { useEffect, useRef, useState } from 'react';
import { api, ApiError, useLive } from './api.ts';
import { Face, Which } from './bits.tsx';
import { go, type Me, type Source } from './main.tsx';
import { Why } from './Why.tsx';
import { address, ago, clock, clockSec, date, event, LANG, opsReason, REASON, status } from './words.ts';

const VIEWS = { needs: 'Needs a person', staff: 'With staff', waiting: 'Waiting', silent: 'No reply', booked: 'Booked', returned: 'Returned', opted_out: 'Opted out', all: 'All' };
type View = keyof typeof VIEWS;

export function Chats({ source, setSource, pick, id, me }: { source: Source; setSource: (s: Source) => void; pick: (s: Source) => void; id: string | null; me: Me }) {
  const [view, setView] = useState<View>('all'), [f, setF] = useState({ q: '', reason: '', brand: '', language: '' }), [page, setPage] = useState(0), [more, setMore] = useState(false);
  const query = new URLSearchParams({ source, view, offset: String(page * 50), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
  const { data, error, reload } = useLive<any>(`/conversations?${query}`, 4000);
  const change = (part: Partial<typeof f>) => { setF({ ...f, ...part }); setPage(0); };
  const select = (key: 'reason' | 'brand' | 'language', label: string, options: [string, string][]) =>
    <select aria-label={label} value={f[key]} onChange={(e) => change({ [key]: e.target.value })}><option value="">{label}</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
  const total = data?.counts[view] ?? 0, show = (v: View) => { setView(v); setPage(0); }, narrowed = [f.reason, f.brand, f.language].filter(Boolean).length;
  return <main className={`chats ${id ? 'has-open' : ''}`}>
    <section className="queue" aria-label="Chats">
      <div className="filters">
        <div className="row"><h1>{me.guest ? 'Demo chats' : 'Chats'}</h1>{!me.guest && <Which source={source} pick={pick} />}</div>
        <input type="search" aria-label="Search by name, phone or AWB" placeholder="Name, phone or AWB" value={f.q} onChange={(e) => change({ q: e.target.value })} />
        <div className="pickers">
          <select aria-label="Show" value={view} onChange={(e) => show(e.target.value as View)}>{(Object.keys(VIEWS) as View[]).map((v) => <option key={v} value={v}>{VIEWS[v]}{data ? ` (${data.counts[v]})` : ''}</option>)}</select>
          <button aria-expanded={more} aria-controls="narrow" onClick={() => setMore(!more)}>Filter{narrowed ? ` (${narrowed})` : ''}</button>
        </div>
        {more && <div className="selects" id="narrow">{select('reason', 'All reasons', Object.entries(REASON))}{select('brand', 'All brands', (data?.brands ?? []).map((b: string) => [b, b]))}{select('language', 'All languages', Object.entries(LANG))}</div>}
        {data?.counts.needs > 0 && view !== 'needs' && <button className="asking" onClick={() => show('needs')}><span>Needs a person</span><b>{data.counts.needs}</b></button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul>{data?.rows.map((c: any) => { const s = status(c); return <li key={c.id}>
        <a href={`#/chats/${c.id}`} aria-current={c.id === id ? 'true' : undefined}><Face name={c.customer_name} /><div>
          <span className="row"><strong>{c.customer_name ?? 'Unknown name'}</strong><time dateTime={c.last_at}>{ago(c.last_at ?? c.created_at)}</time></span>
          <span className="row sub"><span>{c.brand}, {REASON[c.reason_code] ?? c.reason_code}</span><span className={`tag ${s.kind}`}>{s.text}</span></span>
          <span className="last">{c.needs_ops ? opsReason(c.ops_reason) : <>{c.last_author === 'customer' ? '' : c.last_author === 'ops' ? 'Staff: ' : 'Agent: '}{c.last_body}</>}</span>
        </div></a></li>; })}</ul>
      {data && !data.rows.length && <p className="empty">{Object.values(f).some(Boolean) || view !== 'all' ? 'No chats match. Clear a filter to see more.' : source === 'eval' ? 'No test chats yet. Start one under Try it.' : 'No customers yet. Failed deliveries appear here as soon as the TMS reports them.'}</p>}
      {total > 50 && <div className="pager"><button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><span>{page * 50 + 1} to {Math.min(total, page * 50 + 50)} of {total}</span><button disabled={(page + 1) * 50 >= total} onClick={() => setPage(page + 1)}>Next</button></div>}
    </section>
    {id ? <Chat key={id} id={id} me={me} changed={reload} setSource={setSource} /> : <Waiting counts={data?.counts} show={show} />}
  </main>;
}

/** What needs a human, when no chat is open. */
function Waiting({ counts, show }: { counts?: any; show: (v: View) => void }) {
  if (!counts) return <section className="pick" />;
  const n = counts.needs, quiet = counts.silent, num = (x: number) => x.toLocaleString('en-IN');
  return <section className="pick"><div>
    <h2>{n ? `${num(n)} ${n === 1 ? 'customer needs' : 'customers need'} a person` : 'Nobody is asking for a person'}</h2>
    {n > 0 && <><p>They asked for someone, or the agent could not help.</p><button className="primary" onClick={() => show('needs')}>Show them</button></>}
    {quiet > 0 && <p>{num(quiet)} never answered the reminder. The agent won’t message them again, so call them when you have time. <button className="link" onClick={() => show('silent')}>Show them</button></p>}
    {!n && !quiet && <p>Pick any chat to read it.</p>}
  </div></section>;
}

function Chat({ id, me, changed, setSource }: { id: string; me: Me; changed: () => void; setSource: (s: Source) => void }) {
  const { data: c, error, reload } = useLive<any>(`/conversations/${id}`, 2500);
  const [tab, setTab] = useState<'chat' | 'why' | 'timeline' | 'parcel'>('why'), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null), count = c?.messages.length;
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [count]);
  useEffect(() => { if (c) setSource(c.channel); }, [c?.channel]); // a chat opened by link shows its own list
  if (!c) return <section className="pick"><p>{error ?? 'Opening the chat'}</p></section>;
  const act = async (path: string, body: unknown = {}) => {
    setBusy(true); setProblem('');
    try { return await api(`/conversations/${id}/${path}`, body); } catch (e) { if ((e as ApiError).warning) throw e; setProblem((e as Error).message); } finally { setBusy(false); await reload(); changed(); }
  };
  const s = status(c), human = c.status === 'human', out = c.status === 'opted_out';
  const side = { why: 'Why', timeline: 'Timeline', parcel: 'Parcel' } as const;
  return <>
    <section className={`chat ${tab === 'chat' ? 'show' : ''}`} aria-label={`Chat with ${c.customer_name}`}>
      <header>
        <button className="link back" onClick={() => go('chats')}>All chats</button>
        <Face name={c.customer_name} /><div><h1>{c.customer_name} <span className={`tag ${s.kind}`}>{s.text}</span></h1><p>{c.brand}, {REASON[c.reason_code]}, {LANG[c.language ?? 'unknown']}</p></div>
        {c.mine && <div className="actions">
          {c.needs_ops && !human && <button disabled={busy} onClick={() => act('handled')}>Mark as handled</button>}
          {c.can_call && <button disabled={busy} onClick={() => act('call')}>Call the customer</button>}
          {c.can_remind && !c.needs_ops && <button disabled={busy} onClick={() => act('remind')}>Send the reminder</button>}
          {!out && (human ? <button className="primary" disabled={busy} onClick={() => act('handback')}>Hand back to agent</button> : <button className="primary" disabled={busy} onClick={() => act('takeover')}>Take over</button>)}
        </div>}
      </header>
      {c.needs_ops && !human && <p className={c.ops_reason === 'no_reply' ? 'notice calm' : 'notice'}>{opsReason(c.ops_reason)}.{c.mine && ' Take over to reply yourself.'}</p>}
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="messages" tabIndex={0} aria-label="Messages" aria-live="polite">{c.messages.map((m: any) => <div key={m.id} className={`msg ${m.author}`}><p>{m.body}</p><time dateTime={m.created_at}>{m.author === 'ops' ? 'Staff, ' : m.author === 'agent' ? 'Agent, ' : ''}{clock(m.created_at)}</time></div>)}<div ref={end} /></div>
      {out ? <p className="foot">This customer opted out. Nobody can message them again.</p> : !c.mine ? <p className="foot">Another visitor started this chat, so you can only read it. <a href="#/try">Start your own</a> to step in.</p> : human ? <Composer days={me.days} act={act} busy={busy} /> : <p className="foot">The agent is answering this chat. {c.channel === 'eval' && <a href={`/c/${id}`} target="_blank" rel="noreferrer">Write as the customer</a>}</p>}
    </section>
    <aside aria-label="Details">
      <div className="tabs" role="tablist">
        <button role="tab" className="only-small" aria-selected={tab === 'chat'} onClick={() => setTab('chat')}>Chat</button>
        {(Object.keys(side) as (keyof typeof side)[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{side[t]}</button>)}
      </div>
      <div className={`panel ${tab === 'chat' ? 'hide-small' : ''}`} role="tabpanel" tabIndex={0}>
        {(tab === 'why' || tab === 'chat') && <Why c={c} />}
        {tab === 'timeline' && <ol className="timeline">{everything(c).map((x) => <li key={x.key} className={x.tone}><time dateTime={x.at}>{clockSec(x.at)}</time><span>{x.text}</span></li>)}</ol>}
        {tab === 'parcel' && <Parcel c={c} />}
      </div>
    </aside>
  </>;
}

function Composer({ days, act, busy }: { days: string[]; act: (p: string, b?: unknown) => Promise<unknown>; busy: boolean }) {
  const [text, setText] = useState(''), [warning, setWarning] = useState(''), [open, setOpen] = useState<'book' | 'return' | null>(null), [day, setDay] = useState(days.at(-1) ?? ''), [slot, setSlot] = useState('morning');
  const send = async (sure = false) => {
    if (!text.trim()) return;
    try { if (await act('reply', { text, sure })) { setText(''); setWarning(''); } } catch (e) { setWarning((e as Error).message); }
  };
  return <div className="composer">
    {warning && <div className="notice" role="alert"><p>{warning}</p><button onClick={() => setWarning('')}>Edit the message</button><button className="danger" onClick={() => send(true)}>Send anyway</button></div>}
    <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea aria-label="Reply to the customer" placeholder="Reply to the customer" rows={2} maxLength={2000} value={text} onChange={(e) => { setText(e.target.value); setWarning(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      <button className="primary" disabled={busy || !text.trim()}>Send</button>
    </form>
    {open === 'book' ? <div className="do"><select aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)}>{days.map((d) => <option key={d} value={d}>{date(d)}</option>)}</select><select aria-label="Time" value={slot} onChange={(e) => setSlot(e.target.value)}>{['morning', 'afternoon', 'evening'].map((s) => <option key={s}>{s}</option>)}</select><button className="primary" disabled={busy} onClick={async () => { await act('action', { action: 'reattempt', date: day, slot }); setOpen(null); }}>Book delivery</button><button onClick={() => setOpen(null)}>Cancel</button></div>
      : open === 'return' ? <div className="do"><span>Send this parcel back to the seller?</span><button className="danger" disabled={busy} onClick={async () => { await act('action', { action: 'rto' }); setOpen(null); }}>Return to seller</button><button onClick={() => setOpen(null)}>Cancel</button></div>
      : <div className="do"><button onClick={() => setOpen('book')}>Book delivery</button><button onClick={() => setOpen('return')}>Return to seller</button></div>}
  </div>;
}

/** Our events and every message, in one list by time. */
function everything(c: any): { key: string; at: string; text: string; tone?: string }[] {
  const from = { customer: 'Customer wrote', agent: 'Agent wrote', ops: 'Staff wrote' } as Record<string, string>;
  const said = c.messages.map((m: any) => ({ key: `m${m.id}`, at: m.created_at, text: `${from[m.author]}: “${m.body.length > 90 ? `${m.body.slice(0, 90).trim()}…` : m.body}”` }));
  return [...c.timeline.map((e: any) => ({ key: `e${e.id}`, at: e.at, ...event(e) })), ...said].sort((a, b) => a.at.localeCompare(b.at));
}
function Parcel({ c }: { c: any }) {
  const [phone, setPhone] = useState(false), s = c.shipment;
  const rows: [string, React.ReactNode][] = [
    ['AWB', c.practice ? `${c.awb} (on our own copy of the TMS)` : c.awb], ['Item', c.ndr.items?.map((i: any) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ''}`).join(', ')], ['To collect', `₹${c.ndr.amount}, ${s.payment_mode === 'COD' ? 'cash' : 'online'}`],
    ['Next delivery', s.next_attempt ? `${date(s.next_attempt.date)}, ${s.next_attempt.slot}` : 'None booked'], ['Address', address(s.address)],
    ['Phone', c.phone ? <>{phone ? c.phone : `••••••${c.phone.slice(-4)}`} <button className="link" onClick={() => setPhone(!phone)}>{phone ? 'Hide' : 'Show'}</button></> : 'None'],
    ['Failed attempts', c.ndr.attempt_no], ['Courier note', c.ndr.remark],
  ];
  return <dl className="parcel">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
