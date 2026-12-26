import type { Source } from './main.tsx';

/** Line icons, drawn on a 20-unit grid. */
const PATHS = {
  try: 'M6.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 16V4a1.5 1.5 0 0 1 1.5-1.5ZM8.8 15h2.4',
  chats: 'M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v5a2.5 2.5 0 0 1-2.5 2.5H9l-4 3.5V13A2 2 0 0 1 3 11Z',
  numbers: 'M4 16.5v-5M10 16.5v-13M16 16.5v-8.5',
  proof: 'M10 2.5l6 2.2v4.6c0 3.8-2.5 6.7-6 8.2-3.5-1.5-6-4.4-6-8.2V4.7ZM7.3 9.8l2 2 3.5-3.8',
  brands: 'M3 6h8.5M15.5 6H17M3 14h1.5M8.5 14H17M13.5 4v4M6.5 12v4',
  check: 'M4.5 10.5l3.6 3.6 7.4-8',
} as const;
export const Icon = ({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) =>
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;

/** A parcel whose tape is a tick: it got there in the end. */
export const Mark = () => <div className="mark"><svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><rect x="2" y="2" width="26" height="26" rx="7" fill="#ffb526" /><path d="M8.5 15.6l4.4 4.4 8.8-10" fill="none" stroke="#0c3b34" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg><span>NDR Rescue</span></div>;

/** Initials on a colour that stays the same for the same person. */
export function Face({ name }: { name?: string | null }) {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean), initials = words.length ? [words[0]!, ...(words.length > 1 ? [words.at(-1)!] : [])].map((w) => [...w][0]!.toUpperCase()).join('') : '?';
  const tone = ['', 'b', 'c', 'd'][[...(name ?? '')].reduce((n, ch) => n + ch.codePointAt(0)!, 0) % 4];
  return <span className={`face ${tone}`} aria-hidden="true">{initials}</span>;
}

/** Real customers, or the chats made while testing. */
export const Which = ({ source, pick }: { source: Source; pick: (s: Source) => void }) => <div className="switch" role="group" aria-label="Which chats">
  <button aria-pressed={source === 'chat'} onClick={() => pick('chat')}>Customers</button>
  <button aria-pressed={source === 'eval'} onClick={() => pick('eval')}>Test chats</button>
</div>;
