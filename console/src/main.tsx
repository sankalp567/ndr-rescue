import '@fontsource/mukta/400.css'; import '@fontsource/mukta/500.css'; import '@fontsource/mukta/600.css'; import '@fontsource/mukta/700.css';
import '@fontsource/mukta-malar/400.css'; import '@fontsource/mukta-malar/600.css';
import './style.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api.ts';
import { Brands } from './Brands.tsx';
import { Chats } from './Chats.tsx';
import { Numbers } from './Numbers.tsx';
import { Proof } from './Proof.tsx';
import { Try } from './Try.tsx';

export interface Me { name: string; days: string[]; llm: string | null; sandbox: boolean }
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
    api<Me>('/me').then(setMe, () => setMe(null));
    return () => { removeEventListener('signed-out', out); removeEventListener('hashchange', move); };
  }, []);
  if (me === undefined) return null;
  if (!me) return <SignIn done={setMe} />;
  return <div className="app">
    <header className="top">
      <strong className="mark">NDR desk</strong>
      <nav aria-label="Pages">{(Object.keys(PAGES) as Page[]).map((p) => <a key={p} href={`#/${p}`} aria-current={at.page === p ? 'page' : undefined}>{PAGES[p]}</a>)}</nav>
      {(at.page === 'chats' || at.page === 'numbers') && <div className="switch" role="group" aria-label="Which chats">
        <button aria-pressed={source === 'chat'} onClick={() => { setSource('chat'); if (at.id) go('chats'); }}>Customers</button>
        <button aria-pressed={source === 'eval'} onClick={() => { setSource('eval'); if (at.id) go('chats'); }}>Test chats</button>
      </div>}
      <span className="who">{me.name} <button className="link" onClick={() => api('/logout', {}).finally(() => setMe(null))}>Sign out</button></span>
    </header>
    {at.page === 'try' && <Try me={me} />}
    {at.page === 'chats' && <Chats source={source} setSource={setSource} id={at.id} me={me} />}
    {at.page === 'numbers' && <Numbers source={source} me={me} showTests={() => setSource('eval')} />}
    {at.page === 'proof' && <Proof me={me} openChat={(id) => { setSource('eval'); go('chats', id); }} />}
    {at.page === 'brands' && <Brands />}
  </div>;
}
function SignIn({ done }: { done: (m: Me) => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  return <main className="signin"><form onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    const f = new FormData(e.currentTarget);
    try { await api('/login', { name: f.get('name'), password: f.get('password') }); done(await api<Me>('/me')); } catch (x) { setError((x as Error).message); }
    setBusy(false);
  }}>
    <h1>NDR desk</h1><p>See every customer chat, step in when needed, and check why each change was made.</p>
    <label>Your name<input name="name" autoComplete="name" required maxLength={40} /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>Sign in</button>
  </form></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
