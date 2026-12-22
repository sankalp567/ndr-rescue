import { ACTION, address, clockSec, date, dayRef, intents, LANG, payload } from './words.ts';

/** Three sheets for each decision, like a carbon-copy waybill: what was said, what was understood, what was recorded. */
export function Why({ c }: { c: any }) {
  const readings = new Map<number, any>(c.timeline.filter((e: any) => e.kind === 'message_understood').map((e: any) => [e.detail.message_id, e.detail]));
  const prompts = new Map<number, any>(c.llm.filter((l: any) => l.message_id).map((l: any) => [l.message_id, l]));
  if (!c.decisions.length) {
    const last = [...c.messages].reverse().find((m: any) => m.author === 'customer');
    return <div className="why"><p className="lead">Nothing has been changed for this parcel yet.</p>
      {last && <Set key="last"><Said messages={[last]} /><Read messages={[last]} readings={readings} prompts={prompts} /></Set>}</div>;
  }
  let from = 0;
  return <div className="why">{c.decisions.map((d: any) => {
    const staff = !d.message_id && d.detail.by;
    const upTo = c.messages.filter((m: any) => d.message_id && m.id > from && m.id <= d.message_id);
    from = d.message_id ?? from;
    const customer = upTo.filter((m: any) => m.author === 'customer');
    const retries = c.timeline.filter((e: any) => e.kind === 'tms_write_retry' && e.at >= d.created_at && (!d.done_at || e.at <= d.done_at));
    return <article key={d.id}>
      <h2>{d.writes.map((w: any) => ACTION[w.action]).join(', then ')}</h2>
      <p className="lead">{clockSec(d.created_at)}. {d.status === 'done' ? 'Confirmed by the TMS.' : d.status === 'open' ? 'Not confirmed by the TMS yet.' : 'The TMS did not accept this.'}</p>
      <Set>
        {staff ? <div className="sheet white"><h3>Decided by</h3><p>{String(d.detail.by).replace('staff: ', '')}, from the desk</p></div> : <Said messages={upTo.filter((m: any) => m.author === 'customer' || m === upTo.findLast((x: any) => x.author !== 'customer')).slice(-6)} />}
        {!staff && <Read messages={customer} readings={readings} prompts={prompts} />}
        <div className="sheet pink"><h3>TMS recorded</h3>{d.writes.map((w: any, i: number) => <div key={i} className="write">
          <p><b>{ACTION[w.action]}</b>{payload(w.action, w.payload) && `: ${payload(w.action, w.payload)}`}</p>
          <p>{w.status === 'done' ? `Checked: the shipment now shows ${shows(w)}.` : w.status === 'skipped' ? 'The shipment already showed this, so nothing was sent.' : w.status === 'rejected' ? `Refused: ${w.last_error}.` : `Still trying. Last problem: ${w.last_error ?? 'none'}.`}</p>
          {w.status !== 'skipped' && <p className="fine">Sent {w.attempts} {w.attempts === 1 ? 'time' : 'times'}{w.attempts > 1 ? ', always with the same key' : ''} (key {w.key})</p>}
        </div>)}
        {retries.length > 0 && <p className="fine">Problems on the way: {retries.map((r: any) => r.detail.error).join(', ')}</p>}</div>
      </Set>
    </article>;
  })}</div>;
}
const Set = ({ children }: { children: React.ReactNode }) => <div className="set">{children}</div>;
const Said = ({ messages }: { messages: any[] }) => <div className="sheet white"><h3>What was said</h3>{messages.map((m) => <p key={m.id} className={m.author === 'customer' ? 'quote' : 'ours'}><span>{m.author === 'customer' ? 'Customer' : m.author === 'ops' ? 'Staff' : 'Agent'}</span>{m.body}</p>)}</div>;
function Read({ messages, readings, prompts }: { messages: any[]; readings: Map<number, any>; prompts: Map<number, any> }) {
  const known = messages.filter((m) => readings.has(m.id));
  if (!known.length) return null;
  return <div className="sheet yellow"><h3>What the agent understood</h3>{known.map((m) => {
    const r = readings.get(m.id), l = prompts.get(m.id), when = [dayRef(r.day), r.slot].filter(Boolean).join(', ');
    return <div key={m.id} className="read"><p>Customer {intents(r.intents)}{when && `: ${when}`}{r.language && ` (${LANG[r.language]})`}</p>
      {r.by === 'keypad' ? <p className="fine">Pressed on the call. Nothing went to the LLM.</p> : l ? <details><summary>What the LLM saw</summary><pre>{l.prompt}</pre></details> : <p className="fine">{r.has_address ? 'Read by our own rules. Addresses never go to the LLM.' : 'Read by our own rules. Nothing went to the LLM.'}</p>}</div>;
  })}</div>;
}
function shows(w: any): string {
  const t = w.tms ?? {};
  if (w.action === 'reattempt') return t.next_attempt ? `${date(t.next_attempt.date)}, ${t.next_attempt.slot}` : 'the booking';
  if (w.action === 'address') return address(t.address);
  return ({ prepaid: 'online payment', rto: 'a confirmed return', opt_out: 'the opt-out' } as any)[w.action];
}
