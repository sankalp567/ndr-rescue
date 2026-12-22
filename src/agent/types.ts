import type { DayRef, Slot } from '../time.ts';
import type { Topic } from './topics.ts';

export const LANGS = ['en', 'hinglish', 'hi', 'ta'] as const;
export type Lang = (typeof LANGS)[number];

export const INTENTS = [
  'opt_out', 'abuse', 'cancel', 'not_ordered', 'want', 'reschedule', 'address', 'prepaid', 'discount', 'confirm', 'deny',
  'human', 'ask_who', 'ask_item', 'ask_amount', 'ask_status', 'off_topic', 'thanks', 'greeting', 'anytime', 'no_landmark', 'already_done',
] as const;
export type Intent = (typeof INTENTS)[number];

/** What one customer message means. Produced by the rules, the LLM, or both. */
export interface Reading {
  intents: Set<Intent>;
  lang: Lang | null;
  day: DayRef | null;
  slot: Slot | null;
  address: AddressParts;
  topic?: Topic | null;
  /** It reads like a question, whether or not we know the answer. */
  question?: boolean;
  /** Sounds fed up with messages, but we aren't sure: the reply repeats how to opt out. */
  maybeStop?: boolean;
  /** Only the LLM thinks this is about a return, so it can't count as insisting on one. */
  unsure?: boolean;
  source: 'rules' | 'llm' | 'keypad';
}
export interface AddressParts { line1?: string; landmark?: string; city?: string; pincode?: string; badPincode?: string }
export const hasAddress = (a: AddressParts) => Boolean(a.line1 || a.landmark || a.pincode || a.badPincode);
