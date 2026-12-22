import { validDays } from './time.ts';
import { dayName, type Key, say, SLOT_NAMES } from './agent/templates.ts';
import type { Lang, Reading } from './agent/types.ts';
import { SLOTS, type Slot, slotProblem } from './time.ts';

/**
 * A keypad call, like the phone menus customers already know. There is no speech recognition, so no voice leaves the
 * customer's device, and it never says a name, address or phone number aloud.
 * Today it rings in the customer's chat page. A telephony provider can drive the same menu: it is only text and keys.
 */
export type CallStep = 'menu' | 'day' | 'slot' | 'confirm' | 'over';
export interface CallState { step: CallStep; date?: string }
export interface Option { key: string; label: string }
export interface Screen { say: string; options: Option[]; over: boolean }

/** What pressing a key means. `reading` goes through the same policy, confirmation and write queue as a chat message. */
export type Press = { next: CallState } | { reading: Reading; label: string } | { unknown: true };

const reading = (lang: Lang, r: Partial<Reading> & { is: Parameters<Reading['intents']['add']>[0][] }): Reading =>
  ({ intents: new Set(r.is), lang, day: r.day ?? null, slot: r.slot ?? null, address: {}, source: 'keypad' });
const monthday = (date: string) => ({ kind: 'monthday' as const, day: Number(date.slice(8)), month: Number(date.slice(5, 7)) });
const openSlots = (date: string, now: Date) => SLOTS.filter((s) => !slotProblem(date, s, now));

const MENU: [string, Key][] = [['1', 'call_opt_deliver'], ['2', 'call_opt_return'], ['3', 'call_opt_person'], ['9', 'call_opt_stop']];

export function screen(s: CallState, lang: Lang, o: { now: Date; brand: string; intro: boolean; needsAddress: boolean; spoken?: string }): Screen {
  const v = { brand: o.brand, contact: '', now: o.now }, t = (k: Key) => say(k, lang, v);
  if (s.step === 'menu') return { say: `${o.intro ? `${t('call_hello')} ` : ''}${t('call_menu')}`, options: MENU.map(([key, k]) => ({ key, label: t(k) })), over: false };
  if (s.step === 'day') return { say: t('call_day'), options: validDays(o.now).map((d, i) => ({ key: String(i + 1), label: dayName(d, lang, o.now) })), over: false };
  if (s.step === 'slot') return { say: t('call_slot'), options: openSlots(s.date!, o.now).map((x) => ({ key: String(SLOTS.indexOf(x) + 1), label: SLOT_NAMES[lang][x] })), over: false };
  if (s.step === 'confirm') return { say: o.spoken ?? '', options: [{ key: '1', label: t('call_opt_yes') }, { key: '2', label: t('call_opt_change') }], over: false };
  return { say: [o.spoken, o.needsAddress ? t('call_type_address') : '', t('call_bye')].filter(Boolean).join(' '), options: [], over: true };
}

export function press(s: CallState, key: string, lang: Lang, now: Date): Press {
  if (s.step === 'menu') {
    if (key === '1') return { next: { step: 'day' } };
    if (key === '2') return { reading: reading(lang, { is: ['cancel'] }), label: say('call_opt_return', lang, { brand: '', contact: '', now }) };
    if (key === '3') return { reading: reading(lang, { is: ['human'] }), label: say('call_opt_person', lang, { brand: '', contact: '', now }) };
    if (key === '9') return { reading: reading(lang, { is: ['opt_out'] }), label: 'STOP' };
  }
  if (s.step === 'day') {
    const date = validDays(now)[Number(key) - 1];
    if (date) return { next: { step: 'slot', date } };
  }
  if (s.step === 'slot') {
    const slot = SLOTS[Number(key) - 1] as Slot | undefined;
    if (slot && openSlots(s.date!, now).includes(slot))
      return { reading: reading(lang, { is: ['reschedule'], day: monthday(s.date!), slot }), label: `${dayName(s.date!, lang, now)}, ${SLOT_NAMES[lang][slot]}` };
  }
  if (s.step === 'confirm') {
    if (key === '1') return { reading: reading(lang, { is: ['confirm'] }), label: say('call_opt_yes', lang, { brand: '', contact: '', now }) };
    if (key === '2') return { next: { step: 'menu' } };
  }
  return { unknown: true };
}
