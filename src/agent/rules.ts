import type { DayRef, Slot, Weekday } from '../time.ts';
import { parseAddress } from './address.ts';
import { detectLang, fixTypos, normalise, words } from './text.ts';
import { findTopic, ONLY_ASKING } from './topics.ts';
import { hasAddress, type Intent, type Reading } from './types.ts';

export interface ReadContext { expectingAddress?: boolean | 'landmark' }

const NEG = words('not', "n't", "don'?t", "can'?t", "won'?t", 'cannot', 'never', 'nahi+n?', 'nai', 'mat', 'नहीं', 'मत', 'ना', 'வேண்டாம்', 'இல்லை', 'முடியாது', 'இருக்க மாட்டேன்', 'vendaa?m', 'illa+i?');
const PAST = words('tha', 'thi', 'gaya', 'aaya', 'was', 'were', 'had', 'came', 'tried', 'था', 'थी', 'थे', 'गया', 'आया', 'இருந்தேன்', 'வந்தார்');
const REQUEST = words('come', 'deliver', 'send', 'bring', 'works?', 'fine', 'ok(?:ay)?', 'good', 'please', 'theek', 'thik', 'bhej\\w*', 'aa+\\s?ja\\w*', 'aana', 'aao', 'aa jao', 'de\\s?do', 'dena', 'kar\\s?do', 'chalega', 'laao', 'la dena', 'भेज', 'आ जा', 'आइए', 'आना', 'दे दी', 'कर दी', 'ठीक', 'चलेगा', 'வாருங்கள்', 'வாங்க', 'அனுப்பு', 'கொடு', 'சரி', 'anuppu\\w*', 'vaanga', 'possible');

const DAYS: [RegExp, DayRef][] = [
  [words('day after(?: tomm?orr?ow| tmrw| tmr| kal)?', 'overmorrow', 'parso+n?', 'परसों', 'நாளை மறுநாள்', 'நாளை மறுதினம்', 'நாளை மறு நாள்', 'நாளன்னைக்கு', 'நாளான்னைக்கு', 'naalai marunaa?l', 'naa?lanaiku', 'naa?lanniku'), { kind: 'offset', days: 2 }],
  [words('tomm?orr?ow', 'tmrw', 'tmr', 'tommorow', '2moro', 'tomo', 'kal', 'कल', 'நாளைக்கு', 'நாளை', 'naa?lai(?:ku|kku)?', 'naa?laiki'), { kind: 'offset', days: 1 }],
  [words('today', 'tonight', 'aaj', 'आज', 'இன்று', 'இன்னைக்கு', 'இன்றைக்கு', 'innaiku', 'inniki'), { kind: 'offset', days: 0 }],
  [words('in (?:3|three) days', '(?:3|three|teen) (?:days?|din) (?:later|baad|ke baad)', '(?:3|तीन) दिन (?:बाद|के बाद)'), { kind: 'offset', days: 3 }],
  [words('in (?:2|two) days', '(?:2|two|do) (?:days?|din) (?:later|baad|ke baad)', '(?:2|दो) दिन (?:बाद|के बाद)'), { kind: 'offset', days: 2 }],
  ...([
    ['sun', ['sunday', 'ravivaa?r', 'itwaa?r', 'रविवार', 'इतवार', 'ஞாயிறு', 'ஞாயிற்று']], ['mon', ['monday', 'som[vw]aa?r', 'सोमवार', 'திங்கள்', 'திங்கட்']],
    ['tue', ['tuesday', 'mangal[vw]aa?r', 'मंगलवार', 'செவ்வாய்']], ['wed', ['wednesday', 'budh[vw]aa?r', 'बुधवार', 'புதன்']],
    ['thu', ['thursday', 'guru[vw]aa?r', 'गुरुवार', 'गुरूवार', 'बृहस्पतिवार', 'வியாழன்', 'வியாழ']], ['fri', ['friday', 'shukra?[vw]aa?r', 'शुक्रवार', 'வெள்ளி']],
    ['sat', ['saturday', 'shani[vw]aa?r', 'शनिवार', 'சனி']],
  ] as [Weekday, string[]][]).map(([day, list]): [RegExp, DayRef] => [words(...list), { kind: 'weekday', day }]),
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const SLOT_WORDS: [RegExp, Slot][] = [
  [words('before (?:12|noon|lunch)', 'first half', 'मॉर्निंग', 'मार्निंग', 'மார்னிங்', 'morning', 'subah', 'subha', 'savere', 'सुबह', 'सवेरे', 'காலை', 'kaalai(?:la)?'), 'morning'],
  [words('afternoon', 'second half', 'after lunch', 'आफ्टरनून', 'ஆஃப்டர்நூன்', 'noon', 'lunch', 'dopah?a?r', 'dopeha?r', 'dupaha?r', 'दोपहर', 'மதிய', 'பிற்பகல்', 'ma[dt]hiyam'), 'afternoon'],
  [words('evening', 'ईवनिंग', 'इवनिंग', 'ஈவினிங்', 'ஈவ்னிங்', 'eve', 'sha+m', 'शाम', 'மாலை', 'சாயங்கால', 'சாயந்திர', 'சாயந்தர', 'ராத்திரி', 'maalai(?:la)?', 'saayangaalam', 'night', 'tonight', 'raat', 'रात', 'இரவு'), 'evening'],
];

/** "Tomorrow, no wait, Wednesday": what comes after the correction replaces what came before. */
const CORRECTION = /(?:\bno,? wait\b|\bwait,? no\b|\bno,? no\b|\bactually\b|\bsorry\b|\brather\b|\binstead\b|\bi mean\b|\bor better\b|\bnahi,? nahi\b|\bmatlab\b|\bbalki\b|नहीं,? नहीं|मतलब|बल्कि|இல்ல,? இல்ல|இல்லை,? இல்லை)/iu;

interface Hit<T> { at: number; end: number; value: T }
function hits<T>(text: string, table: [RegExp, T][]): Hit<T>[] {
  const found: Hit<T>[] = [];
  let rest = text;
  for (const [re, value] of table)
    rest = rest.replace(new RegExp(re.source, 'giu'), (m, ...a) => {
      const at = a.find((x) => typeof x === 'number') as number;
      found.push({ at, end: at + m.length, value });
      return '\u0000'.repeat(m.length); // so "tomorrow" isn't found again inside "day after tomorrow"
    });
  return found.sort((x, y) => x.at - y.at);
}

/** Drops days the customer ruled out ("kal nahi, parso") or was describing in the past ("kal ghar pe nahi tha"). */
function wantedDays(text: string): DayRef[] {
  const all = hits(text, DAYS);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})(?:st|nd|rd|th|\s*तारीख|\s*tarik?h|\s*தேதி)(?!\p{L})(?:\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*)?|(?<!\d)(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*|(?<!\p{L})(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+(\d{1,2})(?!\d)/giu)) {
    const day = Number(m[1] ?? m[3] ?? m[6]), name = (m[2] ?? m[4] ?? m[5])?.toLowerCase();
    if (/^\s*(?:cross|floor|main|street|lane|block|stage|phase)/i.test(text.slice(m.index! + m[0].length))) continue;
    if (day >= 1 && day <= 31) all.push({ at: m.index!, end: m.index! + m[0].length, value: { kind: 'monthday', day, ...(name ? { month: MONTHS.indexOf(name) + 1 } : {}) } });
  }
  all.sort((a, b) => a.at - b.at);
  const near = (i: number) => {
    const h = all[i]!, from = all[i - 1]?.end ?? 0, to = all[i + 1]?.at ?? text.length;
    const before = text.slice(from, h.at).split(/[.;!?।\n]|,/).at(-1)!, after = text.slice(h.end, to).split(/[.;!?।\n]|,/)[0]!;
    return { before, after };
  };
  /** "kal office hai, parso aa jana": a day with a request or a time beats a day that is only explained. */
  const asked = all.map((_, i) => { const { before, after } = near(i); return REQUEST.test(`${before} ${after}`) || SLOT_WORDS.some(([re]) => re.test(after)); });
  const busy = all.map((_, i) => { const { before, after } = near(i); return /\b(?:till|until|busy)\s*$/iu.test(before) || /^\s*(?:ko\s+|को\s+)?(?:tak\b|office|busy|travel\w*|meeting|bahar|kaam|shaadi|तक|ऑफिस|बाहर|काम|ஆபீஸ்|வேலை|வெளியூர்|வரை)/iu.test(after); });
  return all.filter((h, i) => {
    if (busy[i]) return false;
    if (all.length > 1 && !asked[i] && asked.some((a, j) => a && j !== i && !busy[j])) return false;
    if (all[i + 1] && CORRECTION.test(text.slice(h.end, all[i + 1]!.at))) return false;
    const stop = (from: number, to: number, last: boolean) => {
      const part = text.slice(from, to);
      const cuts = part.split(/[,.;!?।\n]|\s(?:but|and|aur|lekin|par|और|लेकिन)\s/iu);
      return last ? cuts.at(-1)! : cuts[0]!;
    };
    const after = stop(h.end, all[i + 1]?.at ?? text.length, false);
    // "आज नहीं कल सुबह": a no right after the previous day belongs to that day, not to this one.
    const said = stop(all[i - 1]?.end ?? 0, h.at, true), fix = said.match(CORRECTION);
    const before = fix ? said.slice(fix.index! + fix[0].length) : said.replace(i ? /^\s*(?:ko|को|ku)?\s*(?:nahi+n?|nai|not|नहीं|வேண்டாம்|vendaa?m)/iu : /^$/, ''); // the "no" in "no wait" isn't about this day
    if (/^\s*(?:ko|को|ku)?\s*(?:nahi+n?|nai|mat|not|नहीं|मत|வேண்டாம்|vendaa?m)/iu.test(after)) return false;
    if (/(?:\bnot|n't|\bdont|\bdo not|\bnever)\s+(?:\w+\s+){0,2}$/iu.test(before) && !/\bwhy\s+(?:not|don)/i.test(before)) return false;
    if (REQUEST.test(after)) return true;
    if (NEG.test(after) || PAST.test(after)) return false;
    const bad = Math.max(...[NEG, PAST].map((r) => [...before.matchAll(new RegExp(r.source, 'giu'))].at(-1)?.index ?? -1));
    return bad < 0 || REQUEST.test(before.slice(bad));
  }).map((h) => h.value);
}

function wantedSlot(text: string): Slot | null {
  const found = hits(text, SLOT_WORDS).filter((h) => !/^\s*(?:ko|mein|me|को|में)?\s*(?:nahi|nahin|mat|नहीं|मत|not|வேண்டாம்)/iu.test(text.slice(h.end)) && !/\bnot\s+(?:in the\s+)?$/i.test(text.slice(0, h.at)));
  const last = found.findLastIndex((h, i) => i > 0 && CORRECTION.test(text.slice(found[i - 1]!.end, h.at)));
  if (last > 0) return found[last]!.value;
  if (found.length) return found.at(-1)!.value === 'evening' && /tonight/i.test(text) ? 'evening' : found[0]!.value;
  // "between 4 and 6 pm", "kal 4 se 6 ke beech": the start of the range decides.
  const range = text.match(/(between|from)?\s*(?<!\d)(\d{1,2})(?::\d{2})?\s*(am|pm)?\s*(?:to|and|se|-|–|से|முதல்)\s*(\d{1,2})(?::\d{2})?(?!\d)\s*(am|pm|baje|ke bee?ch|बजे|के बीच|மணி|o'?clock)?/iu);
  if (range && (range[1] || range[3] || range[5]) && !/^\s*(?:days?|din|दिन)/iu.test(text.slice(range.index! + range[0].length))) {
    let from = Number(range[2]);
    const to = Number(range[4]), half = range[3] ?? (/^(?:am|pm)$/i.test(range[5] ?? '') && !(from > to && /pm/i.test(range[5]!)) ? range[5] : undefined);
    if (from >= 1 && from <= 12) {
      if (/pm/i.test(half ?? '') ? from < 12 : !half && from <= 8) from += 12;
      return from < 12 ? 'morning' : from < 16 ? 'afternoon' : 'evening';
    }
  }
  const then = text.match(/\b(?:till|until)\s+(\d{1,2})\b|\b(\d{1,2})\s*(?:baje\s*)?tak\b|(\d{1,2})\s*(?:बजे\s*)?तक/iu);
  if (then && /\bafter (?:that|then)\b|\buske baad\b|उसके बाद/iu.test(text)) { const h = Number(then[1] ?? then[2] ?? then[3]); return h >= 9 && h < 12 ? 'morning' : h === 12 || h < 4 ? 'afternoon' : 'evening'; }
  const t = text.match(/(before|by|till|until)?\s*(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m\.?|p\.m\.?|baje|bje|बजे|மணி|o'?clock)/iu) ?? text.match(/(before|after|around|by)\s+(\d{1,2})(?!\d|\s*(?:days?|din|st|nd|rd|th))()/iu);
  if (!t) return null;
  let h = Number(t[2]);
  if (h < 1 || h > 23) return null;
  if (/^p/i.test(t[3] ?? '') && h < 12) h += 12;
  else if (!/^a/i.test(t[3] ?? '') && h <= 8) h += 12; // "5 baje" means 5 in the evening
  if (/before|by|till|until/i.test(t[1] ?? '')) h -= 1;
  return h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening';
}

const ORDER_WORD = String.raw`(?:it|this|that|order|parcel|package|delivery|product|item|courier)`;
/** Legal rule: someone who asks us to stop messaging is opted out. "Stop wasting my time" is anger, not an opt-out. */
const OPT_OUT = [
  /^\W*(?:please|pls|plz|just|ok|i said)?\s*(?:stop\W*)+(?:it|now|please|pls|this|all|karo|kar do)?\W*$/iu,
  /^\W*(?:स्टॉप|स्टाप|ஸ்டாப்|நிறுத்து\S*)\W*$/iu,
  /\b(?:stop|quit|cease)\s+(?:\w+\s+){0,3}?(?:messag\w*|msgs?|text\w*|send\w*|contact\w*|call\w*|whats\s?app\w*|spam\w*|updates?|notifications?|bhej\w*)/iu,
  /\b(?:unsubscribe|opt(?:ing|ed)?[\s-]?(?:me\s+)?out)\b/iu,
  /\b(?:don'?t|do not|no more)\s+(?:\w+\s+){0,2}?(?:messag\w*|msgs?|text\w*|contact|whats\s?app|ping|disturb)\b/iu,
  /(?:^|[.,!]\s*|\bplease\s+)never\s+(?:\w+\s+)?(?:message|msg|text|contact|whats\s?app)\b/iu, /\b(?:don'?t|do not|never)\s+call\s+(?:me\s+)?(?:again|anymore|any more|back)\b/iu,
  /\b(?:don'?t|do not)\s+(?:want|need|wish|like)\b.{0,20}\b(?:messages?|msgs?|texts?|updates|notifications)\b/iu,
  /\b(?:take|remove|delete|drop|block)\s+(?:me|my (?:number|no|contact|details)|this number)\b.{0,30}?(?:\b(?:off|from|out)\b|$)/iu, /\bleave me alone\b/iu,
  /\b(?:mera|meri|humara|hamara|ye|yeh)\s+(?:number|no|contact)\s+(?:\w+\s+)?(?:hata|delete|remove|nikal|block)\w*/iu, /\bnumber\s+(?:hata|delete kar|nikal)\w*/iu,
  /\b(?:messages?|msgs?|sms)\s+(?:nahi+n?|nhi|nai)\s+(?:chahiye|chaiye|chahie)\b/iu, /\b(?:contact|sampark)\s+(?:mat|nahi|na|band)\s*(?:kar\w*|kij\w*)?/iu,
  /(?:नंबर|नम्बर)\s*(?:को\s*)?(?:हटा|मिटा|डिलीट|निकाल)/u, /(?:मैसेज|मेसेज|संदेश)\s*नहीं\s*चाहिए/u, /संपर्क\s*(?:मत|न |ना |बंद)/u,
  /(?:நம்பர்|நம்பரை|எண்ணை)\s*(?:நீக்கு|எடுத்து|அழி)/u, /(?:தொடர்பு|தொடர்பு கொள்)\S*\s*(?:கொள்ளாதீ|வேண்டாம்|கொள்ள வேண்டாம்)/u,
  /\b(?:remove|delete)\s+(?:my|this)\s+(?:number|no\b|contact)/iu,
  /\b(?:messages?|msgs?|sms|whats\s?app|text)\s*(?:bhejna\s*|karna\s*|ko\s*)?(?:band|bandh|bnd|stop|mat)\b/iu,
  /(?:मैसेज|मेसेज|संदेश|मेसेज)\s*(?:भेजना\s*|करना\s*)?(?:बंद|मत|न |ना |नहीं भेज)/u, /(?:बंद|मत)\s*(?:करो|कीजिए|कर दो|भेजो)\s*(?:मैसेज|मेसेज|संदेश)/u,
  /(?:மெசேஜ்|செய்தி|மெசேஜ)\S*\s*(?:\S+\s+)?(?:அனுப்பாதீ|அனுப்ப வேண்டாம்|வேண்டாம்|நிறுத்து|பண்ணாதீ)/u, /\bmessages?\s+(?:anupp?a|pann?a)\s*(?:(?:d|t|dh|th)(?:ee?|i)ng?a|vendaa?m)/iu,
];
const ABUSE = words('useless', 'idiots?', 'stupid', 'morons?', 'fools?', 'shut up', 'go to hell', 'hell', 'fuck\\w*', 'f\\*+k?', 'bloody', 'bastards?', 'bullshit', 'shit', 'assholes?', 'pathetic', 'worst', 'rubbish', 'nonsense', 'frauds?', 'cheats?', 'thie(?:f|ves)', 'scam(?:mers?)?', 'wast(?:e|ing) my time', 'bekaa?r', 'bakwaa?s', 'pagal', 'dimaa?g', 'chutiy\\w*', 'madarch\\w*', 'bh?ench\\w*', 'bhosd\\w*', 'gaa?ndu?', 'saa?l[ae]', 'kutt[ae]', 'harami\\w*', 'kamin[ae]', 'gadh[ae]', 'chor', 'pareshan mat', 'baa?r baa?r (?:message|msg|call)',
  'बेकार', 'पागल', 'दिमाग', 'परेशान मत', 'बकवास', 'साले', 'कुत्ते', 'कमीने', 'हरामी', 'चोर', 'गधे', 'मूर्ख', 'चूतिया', 'பயனற்ற', 'தொல்லை', 'முட்டாள்', 'போடா', 'நாயே', 'திருட', 'மோசமான', 'waste fellows?', 'thollai', 'muttal');

const DISCOUNT = words('discounts?', 'refunds?', 'cash\\s?backs?', 'coupons?', '\\d+\\s*(?:%|percent) ?(?:off|less|discount)?', 'free delivery', 'free shipping', 'compensation', 'price (?:kam|less|reduce)', '(?:kam|reduce|lower|less) (?:the )?(?:price|karo|rate|kar do)', 'sasta', 'money back', 'paise? wapa?s', 'paisa wapa?s', 'offer do', 'chh?oot',
  'छूट', 'रिफंड', 'डिस्काउंट', 'पैसे वापस', 'पैसा वापस', 'कम करो', 'दाम कम', 'தள்ளுபடி', 'ரீஃபண்ட்', 'ரீபண்ட்', 'டிஸ்கவுண்ட்', 'பணத்தை திருப்பி', 'பணம் திரும்ப', 'thallupadi');
/** Used to warn staff before they send something that sounds like a promise of money. */
export const mentionsMoneyBack = (s: string) => DISCOUNT.test(normalise(s));
const PREPAID = words('online', 'upi', 'g\\s?pay', 'google pay', 'phone\\s?pe', 'paytm', 'pre-?paid', 'pay(?:ment)? (?:link|now)', 'qr(?: code)?', '(?:credit|debit) card', 'by card', 'net\\s?banking', 'फोन\\s?पे', 'फोनपे', 'गूगल पे', 'जीपे', 'पेटीएम', 'कार्ड से', 'போன்பே', 'போன் பே', 'கூகுள் பே', 'ஜிபே', 'ஜீபே', 'பேடிஎம்', 'கார்டு', 'ऑनलाइन', 'आनलाइन', 'यूपीआई', 'पेमेंट लिंक', 'भुगतान लिंक', 'ஆன்லைன்', 'யுபிஐ', 'பேமெண்ட் லிங்க்');
const NOT_PREPAID = /(?:online|upi|ऑनलाइन|ஆன்லைன்)\s*(?:payment\s*)?(?:nahi|nahin|नहीं|mat|not|வேண்டாம்|முடியாது)|(?:no|not|don'?t (?:want|have)|without|can'?t (?:pay|do))\s+(?:to pay\s+)?(?:online|upi)|(?:only|hi|cash hi)\s*cash|cash\s*(?:only|hi)\b/iu;
const NOT_ORDERED = [/\b(?:mera|meri|hamara|humara)\b.{0,14}\b(?:nahi+n?|nai)\s+(?:hai|h)\b/iu, /मेरा.{0,12}नहीं है/u, /என்னுடையது இல்ல/u, /\b(?:nobody|no one|none of us)\b.{0,30}\border/iu, /\b(?:never|did(?:n'?t| not)|haven'?t|have not|not)\s+(?:\w+\s+)?(?:order|place|book)\w*/iu, /\border\s*(?:hi\s*|toh?\s*)?(?:nahi+n?|nai)\s*(?:kiya|ki|kari|kra|diya)/iu, /\b(?:not|isn'?t)\s+(?:my|mine)(?:\s+(?:order|parcel))?\b/iu, /\b(?:nahi|nahin)\s+(?:kiya|mangaya|mangwaya)\b/iu, /(?:ऑर्डर|आर्डर)\s*(?:ही\s*|तो\s*)?नहीं\s*(?:किया|दिया)/u, /नहीं\s*(?:मंगाया|मंगवाया|मँगाया)/u, /ஆர்டர்\s*(?:\S+\s+)?(?:செய்யவில்லை|பண்ணல|செய்யல|போடவில்லை|செய்யவே இல்லை)/u, /order\s+(?:pann?ala|pannave illa|podala|seyyavillai)/iu];
const CANCEL = [
  new RegExp(String.raw`\b(?:cancel|return|reject)\w*\b`, 'iu'), new RegExp(String.raw`\b(?:take|send|bring)\s+${ORDER_WORD}?\s*back\b`, 'iu'), /\bstop\s+(?:the\s+|my\s+|this\s+)?(?:delivery|order|parcel)/iu,
  /\b(?:don'?t|do not|no longer|not)\s+(?:want|need|interested)\b/iu, /\b(?:nahi+n?|nai)\s+(?:chahiye|chaiye|chahie|lena|lunga|lungi|leni)\b/iu, /\b(?:wapa?s|vapa?s|return)\s*(?:le|kar|bhej|lo)/iu, /\bradd\b/iu,
  /नहीं\s*(?:चाहिए|लेना|लूंगा|लूंगी)/u, /वापस\s*(?:ले|कर|भेज)/u, /रद्द|कैंसल|कैंसिल/u, /(?<!நாளை |இன்று |காலை |மாலை )வேண்டாம்/u, /திருப்பி|திரும்ப\s*(?:எடு|அனுப்பு)/u, /ரத்து|கேன்சல்/u, /\b(?:enaku\s+)?vendaa?m\b/iu,
];
const NOT_CANCEL = /(?:don'?t|do not|not|never)\s+(?:want to\s+)?(?:cancel|return)|cancel\s*(?:mat|nahi|na)\b|(?:रद्द|कैंसल|कैंसिल|वापस)\s*(?:मत|नहीं|ना)|ரத்து\s*(?:செய்ய\s*)?(?:வேண்டாம்|செய்யாதீ)/iu;
const WANT = [/\b(?:i\s+)?(?:do\s+)?(?:still\s+)?(?:want|need)\s+(?:it|this|the|my|to receive)/iu, /\bchahiye\b|\bchaiye\b/iu, /चाहिए/u, /வேண்டும்|வேணும்/u, /\bvenum\b|\bvendum\b/iu, /\b(?:re-?)?(?:deliver|schedule|attempt)\w*\b/iu, /\b(?:send|bring)\s+(?:it|again|the)/iu, /\bbhej\s?(?:do|dena|dijiye)\b|भेज\s*(?:दो|दीजिए|देना)/iu, /அனுப்புங்க/u];

const YES = words('yes', 'yeah', 'yep', 'yup', 'ya', 'y', 'ok(?:ay|ie)?', 'k', 'correct', 'right', 'sure', 'confirm(?:ed)?', 'perfect', 'go ahead', 'fine', 'done', 'agreed?', 'haa?n?', 'ha+', 'ji', 'sahi', 'theek', 'thik', 'bilkul', 'kar do', 'kardo', 'pakka', 'हां', 'हाँ', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'कर दो', 'कर दीजिए', 'ஆம்', 'ஆமா', 'சரி', 'aamaa?m?', 'amaa?m?', 'seri', 'sari');
const NO = [words('no', 'nope', 'nah', 'wrong', 'incorrect', 'not (?:correct|right|ok|okay|sure)', 'nahi+n?', 'nai', 'galat', 'नहीं', 'गलत', 'இல்லை', 'தவறு', 'illa+i?', 'thappu')];
const HUMAN = [/\b(?:talk|speak|connect|transfer)\w*\s+(?:me\s+)?(?:to|with)\s+(?:an?\s+|your\s+)?(?:human|agent|person|someone|manager|executive|representative|support|real|supervisor)/iu, /\b(?:human|real person|customer (?:care|support|service)|call (?:me|back)|supervisor|manager)\b/iu, /\bkisi\s+(?:se|insaan)\b.*\bbaa?t\b|\bbaa?t\s+kara/iu, /किसी से बात|कस्टमर केयर|फोन करो|कॉल करो|बात कराओ|बात कर(?:ना|वा)/u, /பேச வேண்டும்|கால் பண்ணு|வாடிக்கையாளர் சேவை|யாரிடமாவது/u];
/** "I already got it" or "I already paid": only a person can check that. */
const ALREADY = [/\b(?:already|have|has been|was|got)\s+(?:\w+\s+){0,2}?(?:received|got|delivered|paid|collected)\b/iu, /\b(?:i\s+)?(?:received|got)\s+(?:it|this|the|my)\s*(?:parcel|order|package|item|yesterday|already|today)?/iu, /\bpayment\s+(?:is\s+|ho\s+)?(?:done|gaya|gayi|completed?)\b/iu, /\b(?:mil|aa|deliver ho)\s*(?:gaya|gyi|gya|gayi|chuka)\b/iu, /\b(?:pay|payment|paise|paisa)\s+(?:kar|de)\s*(?:diya|diye|di|chuka)/iu, /मिल\s*(?:गया|गई|चुका)|(?:भुगतान|पेमेंट)\s*(?:कर दिया|हो गया)|पैसे\s*दे\s*दिए/u, /கிடைச்ச|கிடைத்துவிட்ட|கிடைத்தது|வந்துடுச்சு|வந்துவிட்டது|பணம்\s*(?:கட்டிட்டேன்|செலுத்திவிட்டேன்)/u, /\bkidai?ch?a?chu|vand?hudu?chu/iu];
const NOT_YET = /\b(?:not|never|haven'?t|hasn'?t|didn'?t|wasn'?t|nahi)\b|नहीं|இல்லை|வில்லை/iu;
const OFF_TOPIC = [/\b(?:cricket|match|score|ipl|weather|joke|movie|song|politics|election|president|prime minister|recommend\w*|suggest\w*|recipe|homework|write (?:me )?(?:a|some)\s+(?:poem|code|essay)|capital of|world cup|stock price|lottery)\b/iu, /\bacch?[ah]a?\s+(?:phone|mobile|laptop)/iu, /मैच|क्रिकेट|मौसम|चुटकुला|फिल्म/u, /மேட்ச்|கிரிக்கெட்|வானிலை|சினிமா|ஜோக்/u];
const ASK_WHO = [/\bwho\s+(?:are you|is this|r u)/iu, /\b(?:are you|is this)\s+(?:a\s+)?(?:bot|robot|human|real|ai|genuine|scam|fraud)/iu, /\b(?:aap|tum|ye|yeh)\s+kaun\b|\bkaun\s+(?:ho|hai|bol)/iu, /^\W*(?:kaun|who|कौन|யார்)\W*$/iu, /कौन (?:हो|हैं|है|बोल)/u, /யார் (?:நீங்கள்|நீங்க|இது)|நீங்கள் யார்|நீங்க யார்/u];
const ASK_ITEM = [/\bwh(?:at|ich)\s+(?:is\s+(?:it|this|in|the)|item|product|order|parcel|did i)/iu, /\b(?:kaunsa|konsa|kya)\s+(?:order|parcel|saman|item|hai)/iu, /कौन सा|कौनसा|क्या (?:सामान|ऑर्डर|पार्सल)/u, /என்ன (?:பொருள்|ஆர்டர்|பார்சல்)|எந்த ஆர்டர்/u];
const ASK_AMOUNT = [/\bhow much\b|\bwhat(?:'s| is) the (?:amount|price|total|cost)/iu, /\bkitn[ae]\b/iu, /कितन[ाेी]/u, /எவ்வளவு/u];
const ASK_STATUS = [/\bwhere(?:\s+is|'s)\b.*\b(?:order|parcel|package|delivery|it)\b/iu, /\bwhen\s+(?:will|is|are)\b/iu, /\bkab\s+(?:aa|mil|deliver)|\bkaha+n?\s+(?:hai|pahu)/iu, /कब (?:आ|मिल)|कहां/u, /எப்போ|எங்கே/u];

const any = (list: RegExp | RegExp[], s: string) => (Array.isArray(list) ? list : [list]).some((r) => r.test(s));

/** Reads a message without any LLM. Also the fallback when the LLM is off, slow or over budget. */
export function readRules(raw: string, ctx: ReadContext = {}): Reading {
  const typed = normalise(raw), s = fixTypos(typed);
  const has = new Set<Intent>();
  const r: Reading = { intents: has, lang: detectLang(raw), day: null, slot: null, address: {}, source: 'rules' };

  if (any(OPT_OUT, s)) { has.add('opt_out'); return r; }
  r.address = parseAddress(typed, ctx.expectingAddress);
  if (hasAddress(r.address)) has.add('address');

  const days = wantedDays(s);
  r.day = days[0] ?? null;
  r.slot = wantedSlot(s);

  if (any(OFF_TOPIC, s) && !hasAddress(r.address)) {
    has.add('off_topic');
    if (!REQUEST.test(s)) { r.day = null; r.slot = null; }
  }
  if (r.day || r.slot) has.add('reschedule');
  if (words('any\\s?time', 'whenever', 'kabhi bhi', 'jab bhi', 'कभी भी', 'जब भी', 'as soon as possible', 'asap', 'at the earliest', 'earliest', 'quickly', 'jaldi', 'जल्दी', 'சீக்கிர', 'விரைவா', 'see?kk?iram', 'எப்போது வேண்டுமானாலும்', 'எப்ப வேணாலும்').test(s)) has.add('anytime');

  const discount = any(DISCOUNT, s);
  if (discount) has.add('discount');
  if (any(NOT_ORDERED, s)) has.add('not_ordered');
  // "refund do" and "paise wapas" are about money, not about sending the parcel back.
  const noMoney = discount ? s.replace(new RegExp(DISCOUNT.source, 'giu'), ' ') : s;
  if (any(CANCEL, noMoney) && !NOT_CANCEL.test(s) && !(r.day && !/cancel|return|wapas|radd|रद्द|वापस|ரத்து|திருப்பி/iu.test(noMoney))) has.add('cancel');
  if ((any(WANT, s) || NOT_CANCEL.test(s)) && !has.has('cancel') && !has.has('not_ordered')) has.add('want');
  if (any(PREPAID, s) && !NOT_PREPAID.test(s)) has.add('prepaid');
  if (any(ABUSE, s)) has.add('abuse');
  if (any(HUMAN, s)) has.add('human');
  if (any(ALREADY, s) && !NOT_YET.test(s) && !r.day && !r.slot) has.add('already_done');
  if (!has.has('off_topic')) {
    if (any(ASK_WHO, s)) has.add('ask_who');
    if (any(ASK_AMOUNT, s)) has.add('ask_amount');
    if (any(ASK_ITEM, s) && !hasAddress(r.address)) has.add('ask_item');
    if (any(ASK_STATUS, s) && !r.day) has.add('ask_status');
  }
  if (/\b(?:no|without)\s+landmark|landmark\s+(?:nahi|nahin|none|no)\b|लैंडमार्क\s+नहीं|லேண்ட்மார்க்\s+இல்லை/iu.test(s)) has.add('no_landmark');
  // An address or a clear day settles what the message is about.
  r.question = /[?？]\s*$/.test(s) || /^(?:can|could|will|would|is|are|do|does|did|how|why|what|where|when|which|who|kya|kaise|kyun?|kab|kahan?)\b/iu.test(s) || /^(?:क्या|कैसे|क्यों|कब|कहां|कौन)/u.test(s) || /(?:எப்படி|ஏன்|என்ன|எப்போ|எங்கே)/u.test(s);
  r.topic = hasAddress(r.address) ? null : findTopic(s);
  if (r.topic && ONLY_ASKING.includes(r.topic)) for (const i of ['cancel', 'prepaid', 'want', 'ask_amount', 'human'] as const) if (!(i === 'cancel' && /^\W*(?:ok|please|just)?\s*(?:cancel|return)\b/iu.test(s))) has.delete(i);
  if (r.topic === 'call_first' || r.topic === 'order_number') { has.delete('human'); has.delete('ask_status'); has.delete('ask_item'); }
  const no = any(NO, s) || /👎/u.test(s), yes = YES.test(s) || /[👍👌✅]/u.test(s);
  if (no && !/\bno problem\b|\bno issue/i.test(s)) has.add('deny');
  else if (yes) has.add('confirm');
  if (/\b(?:thanks?|thank you|thanku|thx|shukriya|dhanyawaa?d|nandri)\b|धन्यवाद|शुक्रिया|நன்றி/iu.test(s)) has.add('thanks');
  if (/^\W*(?:hi+|hello+|hey+|namaste|namaskar|vanakkam|good (?:morning|evening|afternoon)|नमस्ते|வணக்கம்)\W*(?:sir|madam|ji|bhai)?\W*$/iu.test(s)) { has.add('greeting'); has.delete('reschedule'); r.slot = null; }
  return r;
}
