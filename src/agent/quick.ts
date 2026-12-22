import { istDate, slotProblem, validDays } from '../time.ts';
import type { State } from './policy.ts';
import { dayName, say, SLOT_NAMES } from './templates.ts';
import type { Lang } from './types.ts';

const TEXT: Record<Lang, { change: string; online: string; person: string }> = {
  en: { change: 'No, change it', online: 'Pay online', person: 'Talk to a person' },
  hinglish: { change: 'Nahi, badalna hai', online: 'Online pay karna hai', person: 'Kisi se baat karni hai' },
  hi: { change: 'नहीं, बदलना है', online: 'ऑनलाइन भुगतान करना है', person: 'किसी से बात करनी है' },
  ta: { change: 'இல்லை, மாற்ற வேண்டும்', online: 'ஆன்லைனில் செலுத்துகிறேன்', person: 'ஒருவருடன் பேச வேண்டும்' },
};

/** Reply buttons for the chat, like WhatsApp's. Each is only a shortcut for typing: the same words go through the same steps. */
export function quickReplies(s: State, lang: Lang, now: Date): string[] {
  const v = { brand: '', contact: '', now }, t = TEXT[lang];
  const next = validDays(now).find((d) => d > istDate(now)) ?? validDays(now)[0];
  const at = (slot: 'morning' | 'evening') => (next && !slotProblem(next, slot, now) ? `${dayName(next, lang, now).split(',')[0]} ${SLOT_NAMES[lang][slot]}` : null);
  const times = [at('morning'), at('evening')].filter((x): x is string => Boolean(x));
  if (s.pending && s.asked) return [say('call_opt_yes', lang, v), t.change];
  if (s.asking === 'when') return [...times, t.person];
  if (s.asking === 'choice') return [say('call_opt_deliver', lang, v), say('call_opt_return', lang, v)];
  if (s.asking === 'payment') return [t.online, ...times.slice(1)];
  return [];
}
