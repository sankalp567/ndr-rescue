import { useRef, useState } from 'react';
import { api, useLive } from './api.ts';
import { go, type Me } from './main.tsx';
import { Why } from './Why.tsx';
import { ACTION, address, date, LANG, PRACTICE, REASON } from './words.ts';

/** Things worth trying, in the customer's own words. Each shows something different. */
const IDEAS: Record<string, [what: string, text: string][]> = {
  ADDRESS_ISSUE: [['Hinglish, bad pincode', 'Address galat hai. B-17, Green Park, SBI ATM ke paas, pin 40002'], ['Fixes it and picks a time', 'sorry 400021, kal shaam ko bhejna'], ['A place we don’t serve', 'House 9, Lake Road, 110001']],
  CUSTOMER_NOT_REACHABLE: [['Angry, and right', 'Your delivery guy never came, I was home all day'], ['Changes their mind', 'kal nahi, parso shaam'], ['Tamil', 'நாளை மாலை வாருங்கள்']],
  CUSTOMER_REFUSED: [['A question, not a request', 'Will I be charged if I return it?'], ['Wants money off', 'Give me 20% discount and I will take it'], ['Insists', 'I never ordered this. Cancel it.']],
  COD_NOT_READY: [['No cash, in Hindi', 'नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?'], ['Is this safe?', 'Is this a scam?'], ['Broken link', 'the payment link is not working']],
  FUTURE_DELIVERY_REQUESTED: [['Too far away', 'I am back after new year'], ['A Sunday', 'sunday evening'], ['SMS spelling', '2mrw evng pls']],
};
const ALWAYS: [string, string][] = [['Says yes', 'yes'], ['Wants it to end', 'take me off your list']];

export function Try({ me }: { me: Me }) {
  const [reason, setReason] = useState('ADDRESS_ISSUE'), [language, setLanguage] = useState('hi'), [id, setId] = useState<string | null>(() => sessionStorage.getItem('try')), [busy, setBusy] = useState(false), [error, setError] = useState(''), [armed, setArmed] = useState(false);
  const { data: c, error: gone, reload } = useLive<any>(id ? `/conversations/${id}` : null, 1500), phone = useRef<HTMLIFrameElement>(null);
  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api('/demo', { reason, language }); sessionStorage.setItem('try', r.id); setArmed(false); setId(r.id); } catch (x) { setError((x as Error).message); }
    setBusy(false);
  };
  const type = (text: string) => { phone.current?.contentWindow?.postMessage({ say: text }, location.origin); setTimeout(reload, 900); };
  const staff = async (what: 'remind' | 'call') => { try { await api(`/conversations/${id}/${what}`, {}); await reload(); } catch (x) { setError((x as Error).message); } };
  const lose = async () => { try { await api(`/conversations/${id}/lose-next`, {}); setArmed(true); } catch (x) { setError((x as Error).message); } };
  const lost = c?.timeline.find((e: any) => e.kind === 'tms_write_retry' && /on purpose/.test(e.detail.error)), ideas = [...(IDEAS[c?.reason_code ?? reason] ?? []), ...ALWAYS];
  return <main className="page try">
    <div className="stage">
      <section className="phone" aria-label="The customer’s phone">{id && !gone ? <iframe ref={phone} key={id} src={`/c/${id}`} title="Customer chat" /> : <div className="asleep"><div className="bar"><svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="15" fill="#ffb526" /><path d="M8.5 15.6l4.4 4.4 8.8-10" fill="none" stroke="#0c3b34" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg><p><b>Dellivery</b><span>Automated delivery assistant</span></p></div><div><h2>You’re the customer</h2><p>The agent’s first message arrives here.</p><button className="primary" form="setup" disabled={busy}>{busy ? 'Creating the parcel' : 'Start a chat'}</button><p className="fine">Creates a test parcel in the TMS.</p></div></div>}</section>
    </div>
    <div className="behind">
      <header className="intro"><h1>Be the customer. Watch the desk.</h1>
        <p className="lead">A parcel couldn’t be delivered. Reply on the phone in English, Hindi, Hinglish or Tamil, and see what the agent understands and what reaches the TMS.</p></header>
      {me.guest && <p className="fine">Other visitors can read demo chats, so don’t type real names, numbers or addresses.</p>}
      {c?.practice && !gone && <p className="notice calm">{PRACTICE}</p>}
      <form className="do setup" id="setup" onSubmit={start}>
        <label>Why it failed<select value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REASON).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label>Language on file<select value={language} onChange={(e) => setLanguage(e.target.value)}>{Object.entries(LANG).filter(([v]) => v !== 'unknown').map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <button className="primary" disabled={busy}>{busy ? 'Creating the parcel' : id ? 'Start again' : 'Start'}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      {c && !gone ? <>
        <section className="ideas" aria-label="Things to say"><h2>Say something, or pick one</h2><div>{ideas.map(([what, text]) => <button key={what} title={text} onClick={() => type(text)} disabled={c.status === 'opted_out'}>{what}</button>)}</div>
          <p className="break">{lost ? <><b>The TMS saved “{(ACTION[lost.detail.action] ?? '').toLowerCase()}”, but we threw its answer away.</b> The agent asked again with the same key, so the TMS did it only once.</> : armed ? <><b>Ready.</b> The next change will reach the TMS, but its answer will be thrown away. Now confirm something.</> : <><button onClick={lose} disabled={c.status !== 'active' && c.status !== 'resolved'}>Break the TMS</button> Lose its next answer, and see if the agent books twice.</>}</p>
          {(c.can_remind || c.can_call) && <p className="quiet">{c.can_remind ? <><button onClick={() => staff('remind')}>Say nothing</button> Skip 30 minutes ahead to the one reminder.</> : <><button onClick={() => staff('call')}>Still say nothing</button> The phone rings with a voice call. Turn your sound on.</>}</p>}</section>
        <dl className="now" aria-label="The parcel in the TMS">{([['In the TMS', { NDR: 'Failed delivery', REATTEMPT_SCHEDULED: 'Delivery booked', RTO_CONFIRMED: 'Going back to seller' }[c.shipment.status as string] ?? c.shipment.status], ['Next delivery', c.shipment.next_attempt ? `${date(c.shipment.next_attempt.date)}, ${c.shipment.next_attempt.slot}` : 'None'], ['Payment', c.shipment.payment_mode === 'COD' ? 'Cash' : 'Online'], ['Address', address(c.shipment.address)]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd key={v}>{v}</dd></div>)}</dl>
        <Why c={c} />
        <button className="link" onClick={() => go('chats', c.id)}>Open this chat as staff</button>
      </> : <div className="blank"><h2>Every change leaves a trail you can check</h2><div className="set"><div className="sheet"><h3>What was said</h3><p>The customer’s own words, and our question before anything is changed.</p></div><div className="sheet read-by"><h3>What the agent understood</h3><p>The day, slot or address it read, and exactly what the LLM was shown.</p></div><div className="sheet recorded"><h3>What the TMS recorded</h3><p>Each attempt, its key, and whether the parcel really changed.</p></div></div><p className="lead">They fill in here as you chat. Then break the TMS and see what happens.</p></div>}
    </div>
  </main>;
}
