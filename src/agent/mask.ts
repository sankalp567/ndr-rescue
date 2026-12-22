import { CITIES, mayHoldAddress } from './address.ts';
import { normalise } from './text.ts';

export interface Known { name?: string | null; phone?: string | null; line1?: string | null; landmark?: string | null; city?: string | null }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes personal data. Used for LLM prompts and for logs. */
export function redact(raw: string, known: Known = {}): string {
  let s = normalise(raw)
    .replace(/https?:\/\/\S+/gi, '[LINK]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g, '[EMAIL_OR_UPI]')
    .replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9](?:[\s-]?\d){9}(?!\d)/g, '[PHONE]')
    .replace(/\bDLV\w+/gi, '[AWB]')
    .replace(/(?<!\d)\d{3}[ -]?\d{3}(?!\d)/g, '[PINCODE]')
    .replace(/\d{4,}/g, '[NUMBER]');
  // People quote only part of their address, so each part of the one on file is masked separately.
  const parts = [known.line1, known.landmark].flatMap((v) => (v ? [v, ...v.split(',')] : [])).map((v) => normalise(v)).filter((v) => /\p{L}{4}/u.test(v)).sort((a, b) => b.length - a.length);
  for (const v of parts) s = s.replace(new RegExp(esc(v), 'giu'), '[ADDRESS]');
  for (const v of [known.city, ...Object.keys(CITIES)]) if (v) s = s.replace(new RegExp(`(?<!\\p{L})${esc(normalise(v))}`, 'giu'), '[CITY]');
  for (const part of (known.name ?? '').split(/\s+/)) if (part.length >= 3) s = s.replace(new RegExp(`(?<!\\p{L})${esc(normalise(part))}(?!\\p{L})`, 'giu'), '[NAME]');
  return s;
}

/** Fails closed: if the text might hold an address, `safe` is false and the LLM must not see it at all. */
export function maskForLlm(raw: string, known: Known, expectingAddress: boolean): { text: string; safe: boolean } {
  return { text: redact(raw, known), safe: !mayHoldAddress(raw, expectingAddress) };
}
