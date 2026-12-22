import type { Lang } from './types.ts';

const DIGIT_ZERO = [0x0966, 0x0be6]; // Devanagari, Tamil

/** One spelling for things people type many ways: digits, nukta, chandrabindu, quotes, spaces. */
export function normalise(s: string): string {
  return s.normalize('NFC')
    .replace(/[\u0966-\u096f\u0be6-\u0bef]/g, (c) => String(c.charCodeAt(0) - DIGIT_ZERO.find((z) => c.charCodeAt(0) >= z && c.charCodeAt(0) <= z + 9)!))
    .replace(/\u093c/g, '').replace(/\u0901/g, '\u0902')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').trim();
}

/** Matches whole words. For Hindi and Tamil only the start is anchored, because endings attach
 * to the word. A final Tamil virama is dropped for the same reason: ஆன்லைன் becomes ஆன்லைனில். */
export function words(...list: string[]): RegExp {
  const parts = list.map((w) => (/[\u0900-\u0dff]/.test(w) ? normalise(w).replace(/\u0bcd$/, '') : `(?:${w})(?![\\p{L}\\p{M}\\p{N}])`));
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${parts.join('|')})`, 'iu');
}

/** SMS spellings that no typo rule would catch. */
const SHORT: Record<string, string> = { '2mrw': 'tomorrow', tmrw: 'tomorrow', tmw: 'tomorrow', '2moro': 'tomorrow', '2morrow': 'tomorrow', evng: 'evening', evg: 'evening', mrng: 'morning', mrg: 'morning', mng: 'morning', aftn: 'afternoon', kl: 'kal', prso: 'parso', prsu: 'parso', sbh: 'subah', shm: 'shaam', nhi: 'nahi', nai: 'nahi', nahin: 'nahi', hn: 'haan', hnji: 'haan ji', yess: 'yes', yea: 'yes', chaiye: 'chahiye', chaye: 'chahiye', chahye: 'chahiye', thk: 'theek' };
const VOCAB = ['tomorrow', 'evening', 'morning', 'afternoon', 'today', 'wednesday', 'thursday', 'tuesday', 'saturday', 'monday', 'friday', 'deliver', 'cancel', 'return', 'dopahar', 'chahiye', 'discount', 'message'];
/** Real words that sit one letter away from a word above. */
const NOT_TYPOS = new Set(['evenings', 'mornings', 'returns', 'returned', 'delivers', 'delivery', 'messages', 'cancels', 'warning', 'moaning', 'money', 'toady']);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
/** Repairs typos in the few words that carry meaning for us. Never used on addresses, where odd spellings are real. */
export const fixTypos = (s: string): string => s.replace(/(?<![\p{L}\p{N}])[a-z0-9]+(?![\p{L}\p{N}])/giu, (w) => {
  const low = w.toLowerCase();
  if (SHORT[low]) return SHORT[low];
  if (low.length < 5 || NOT_TYPOS.has(low) || VOCAB.includes(low) || /\d/.test(low)) return w;
  const near = VOCAB.filter((v) => v[0] === low[0]).map((v) => ({ v, d: distance(low, v) })).filter(({ v, d }) => d <= (v.length >= 8 ? 2 : 1)).sort((x, y) => x.d - y.d);
  return near[0] && near[0].d !== near[1]?.d ? near[0].v : w; // a tie, as between Tuesday and Thursday, is left alone
});

const HINGLISH = words('haan?', 'haa', 'nahi+n?', 'nai', 'hai', 'hain', 'kal', 'parson?', 'aaj', 'mujhe', 'mera', 'mere', 'meri', 'main', 'mein', 'kya', 'kyun?', 'karo', 'kar', 'karna', 'bhej', 'bhejo', 'bhejna', 'chahiye', 'subah', 'shaam', 'sham', 'dopahar', 'dopeher', 'ghar', 'pe', 'ko', 'ka', 'ki', 'ke', 'theek', 'thik', 'sahi', 'galat', 'band', 'tha', 'thi', 'wapas', 'aap', 'tum', 'bhai', 'bhaiya', 'kaun', 'batao', 'abhi', 'paisa', 'paise', 'nahi', 'raat', 'baje', 'aana', 'aao', 'jao', 'dena', 'lunga', 'lungi', 'bekaa?r', 'yaar', 'ji', 'bilkul', 'pata', 'dimaag', 'somvaa?r', 'mangalvaa?r', 'mangalwaa?r', 'budhvaa?r', 'budhwaa?r', 'guruwaa?r', 'guruvaa?r', 'shukravaa?r', 'shukrawaa?r', 'shanivaa?r', 'shaniwaa?r');
const TANGLISH = words('naa?lai(?:ku|kku)?', 'naa?laiki', 'naalanaiku', 'innaiku', 'inniki', 'kaalai(?:la)?', 'maalai(?:la)?', 'madhiyam', 'mathiyam', 'venum', 'vendum', 'vendaa?m', 'illai?', 'aamaa?', 'seri', 'sari', 'anuppunga', 'anupunga', 'vaanga', 'enna', 'epp?o', 'yaaru', 'mugavari', 'panam', 'panunga', 'pannunga', 'irukku', 'enaku', 'naan', 'neenga', 'romba', 'marunaa?l');
const ENGLISH = words('the', 'is', 'my', 'please', 'tomorrow', 'deliver', 'want', 'i', "i'm", 'it', 'you', 'can', 'was', 'not', 'address', 'evening', 'morning', 'afternoon', 'yes', 'correct', 'send', 'today', 'this', 'what', 'and', 'order', 'cancel', 'return', 'no', 'house', 'near', 'day', 'after', 'sorry', 'pay', 'never', 'why', 'who', 'where');

/** Null means "can't tell" (STOP, a number, an emoji), so the conversation keeps its language. */
export function detectLang(raw: string): Lang | null {
  const s = fixTypos(normalise(raw));
  const ta = (s.match(/[\u0b80-\u0bff]/g) ?? []).length, hi = (s.match(/[\u0900-\u097f]/g) ?? []).length;
  if (ta || hi) return ta >= hi ? 'ta' : 'hi';
  if (/^\W*(stop|ok|okay)\W*$/i.test(s)) return null;
  const count = (r: RegExp) => (s.match(new RegExp(r.source, 'giu')) ?? []).length;
  const t = count(TANGLISH), h = count(HINGLISH), e = count(ENGLISH);
  if (t && t >= h && t >= e) return 'ta';
  if (h && h * 1.5 >= e) return 'hinglish';
  return e ? 'en' : null;
}
