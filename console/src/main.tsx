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
/** What a visitor without the password can open. The server enforces the same list. */
const OPEN: Page[] = ['try', 'proof'];
const route = (): { page: Page; id: string | null } => { const [p, id] = location.hash.slice(2).split('/'); return { page: p && p in PAGES ? (p as Page) : 'try', id: id || null }; };
export const go = (page: Page, id?: string | null) => { location.hash = `/${page}${id ? `/${id}` : ''}`; };

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined), [at, setAt] = useState(route), [source, setSource] = useState<Source>('chat');
  useEffect(() => {
    const out = () => setMe(null), move = () => setAt(route());
    addEventListener('signed-out', out); addEventListener('hashchange', move);
    api<Me>('/me').then(setMe, () => setMe(null));
    return () => { removeEventListener('signed-out', out); removeEventListener('hashchange', move); };
  }, []);
  if (me === undefined) return null;
  if (!me) return <SignIn done={setMe} />;
  const pages = me.guest ? OPEN : (Object.keys(PAGES) as Page[]), page = pages.includes(at.page) ? at.page : 'try', leave = () => api('/logout', {}).finally(() => setMe(null));
  const pick = (to: Source) => { setSource(to); if (at.id) go('chats'); };
  return <div className="app">
    <header className="menu">
      <Mark />
      <nav aria-label="Pages">{pages.map((p) => <a key={p} href={`#/${p}`} aria-current={page === p ? 'page' : undefined}><Icon name={p} />{PAGES[p]}</a>)}</nav>
      <div className="who"><Face name={me.name} /><div><strong>{me.name}</strong><button className="link" onClick={leave}>{me.guest ? 'Sign in' : 'Sign out'}</button></div></div>
    </header>
    {page === 'try' && <Try me={me} />}
    {page === 'chats' && <Chats source={source} setSource={setSource} pick={pick} id={at.id} me={me} />}
    {page === 'numbers' && <Numbers source={source} me={me} pick={pick} />}
    {page === 'proof' && <Proof me={me} openChat={(id) => { setSource('eval'); go('chats', id); }} />}
    {page === 'brands' && <Brands />}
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
    <div className="open"><h2>See it work</h2><p>Be the customer, and watch the agent fix a failed delivery.</p><button type="button" className="go" disabled={busy} onClick={() => enter('/guest', {})}>Try the demo</button><p className="fine">No password needed.</p></div>
    <div><h2>Staff sign in</h2><p>Every chat, takeover, numbers and brand settings.</p></div>
    <label>Your name<input name="name" autoComplete="name" required maxLength={40} /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>Sign in</button>
  </form></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
