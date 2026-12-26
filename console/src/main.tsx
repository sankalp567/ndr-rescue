import '@fontsource-variable/hanken-grotesk/index.css'; import '@fontsource-variable/anek-devanagari/index.css'; import '@fontsource-variable/anek-tamil/index.css';
import './style.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api.ts';
import { Face, Icon, Mark } from './bits.tsx';
import { Brands } from './Brands.tsx';
import { Chats } from './Chats.tsx';
import { Numbers } from './Numbers.tsx';
import { Proof } from './Proof.tsx';
import { Try } from './Try.tsx';

export interface Me { name: string; guest: boolean; days: string[]; llm: string | null }
export type Source = 'chat' | 'eval';
const PAGES = { try: 'Try it', chats: 'Chats', numbers: 'Numbers', proof: 'Proof', brands: 'Brands' } as const;
type Page = keyof typeof PAGES;
const route = (): { page: Page; id: string | null } => { const [p, id] = location.hash.slice(2).split('/'); return { page: p && p in PAGES ? (p as Page) : 'try', id: id || null }; };
export const go = (page: Page, id?: string | null) => { location.hash = `/${page}${id ? `/${id}` : ''}`; };

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined), [at, setAt] = useState(route), [source, setSource] = useState<Source>('chat');
  useEffect(() => {
    const out = () => setMe(null), move = () => setAt(route());
    addEventListener('signed-out', out); addEventListener('hashchange', move);
    api<Me>('/me').then(setMe, () => setMe((m) => m ?? null)); // they may have signed in while this was on its way
    return () => { removeEventListener('signed-out', out); removeEventListener('hashchange', move); };
  }, []);
  useEffect(() => { if (me !== undefined) localStorage.setItem('been', me ? 'in' : 'out'); }, [me]);
  // A sleeping server can take seconds to answer. New visitors get the front page at once, never a blank one.
  if (me === undefined && localStorage.getItem('been') === 'in') return <main className="opening" role="status"><Mark /><p>Opening the console</p></main>;
  if (!me) return <SignIn done={setMe} />;
  const leave = () => api('/logout', {}).finally(() => setMe(null)), from: Source = me.guest ? 'eval' : source; // the server gives visitors demo chats only
  const pick = (to: Source) => { setSource(to); if (at.id) go('chats'); };
  return <div className="app">
    <header className="menu">
      <Mark />
      <nav aria-label="Pages">{(Object.keys(PAGES) as Page[]).map((p) => <a key={p} href={`#/${p}`} aria-current={at.page === p ? 'page' : undefined}><Icon name={p} />{PAGES[p]}</a>)}</nav>
      <div className="who"><Face name={me.name} /><div><strong>{me.name}</strong><button className="link" onClick={leave}>{me.guest ? 'Sign in' : 'Sign out'}</button></div></div>
    </header>
    {at.page === 'try' && <Try me={me} />}
    {at.page === 'chats' && <Chats source={from} setSource={setSource} pick={pick} id={at.id} me={me} />}
    {at.page === 'numbers' && <Numbers source={from} me={me} pick={pick} />}
    {at.page === 'proof' && <Proof me={me} openChat={(id) => { setSource('eval'); go('chats', id); }} />}
    {at.page === 'brands' && <Brands readOnly={me.guest} />}
  </div>;
}
function SignIn({ done }: { done: (m: Me) => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const enter = async (path: string, body: object) => {
    setBusy(true); setError('');
    try { await api(path, body); done(await api<Me>('/me')); } catch (x) { setError((x as Error).message); }
    setBusy(false);
  };
  return <main className="signin">
    <section className="pitch"><Mark /><div>
      <h1>Failed deliveries, fixed in the customer’s own language.</h1>
      <div className="sample" role="img" aria-label="Example: a customer asks in Hinglish for delivery tomorrow evening, says yes, and it is booked in the TMS once.">
        <p className="them">kal shaam ko bhejna</p><p className="us">Toh delivery kal shaam ko karte hain. Kya yeh sahi hai?</p><p className="them">haan</p>
        <p className="saved"><Icon name="check" size={18} />Booked in the TMS, exactly once</p>
      </div></div></section>
    <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void enter('/login', { name: f.get('name'), password: f.get('password') }); }}>
    <div className="open"><h2>See it work</h2><p>Be the customer, watch the agent fix a failed delivery, then step in as staff.</p><button type="button" className="go" disabled={busy} onClick={() => enter('/guest', {})}>{busy ? 'Opening' : 'Try the demo'}</button><p className="fine">No password needed.</p></div>
    <div><h2>Staff sign in</h2><p>Customers’ chats and numbers, and changes to brand settings.</p></div>
    <label>Your name<input name="name" autoComplete="name" required maxLength={40} /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>Sign in</button>
  </form></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
