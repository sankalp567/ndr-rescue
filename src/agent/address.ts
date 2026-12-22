import { normalise, words } from './text.ts';
import type { AddressParts } from './types.ts';

const PIN_WORD = String.raw`(?:pin\s*code|pincode|pin|zip|पिन\s*कोड|पिन|பின்\s*கோடு|பின்கோடு|பின்)`;
const FILL = String.raw`(?:\s*(?:is|no\.?|number|hai|है|:|-|=))*\s*`;
const PHONE = /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

const PLACE = words('flat', 'house', 'h\\.?\\s?no\\.?', 'plot', 'door', 'block', 'sector', 'phase', 'lane', 'street', 'road', 'rd', 'cross', 'nagar', 'colony', 'layout', 'apartments?', 'apts?', 'society', 'tower', 'building', 'bldg', 'floor', 'villa', 'extension', 'extn', 'enclave', 'vihar', 'marg', 'gali', 'mohalla', 'chowk', 'baza+r', 'village', 'gaon', 'ward', 'stage', 'residency', 'heights', 'park', 'garden', 'complex', 'hostel', 'makaa?n', 'theru', 'salai', 'veedu', 'kothi', 'quarters?',
  'फ्लैट', 'मकान', 'गली', 'सेक्टर', 'कॉलोनी', 'कालोनी', 'नगर', 'मोहल्ला', 'रोड', 'सड़क', 'प्लॉट', 'अपार्टमेंट', 'मार्ग', 'घर नंबर', 'ब्लॉक', 'विहार', 'தெரு', 'நகர்', 'வீடு', 'வீட்டு எண்', 'சாலை', 'பிளாட்', 'குறுக்கு', 'காலனி', 'அபார்ட்மெண்ட்', 'கதவு எண்', 'மனை');

const TIME = words('today', 'tomorrow', 'tmrw', 'tomm?orr?ow', 'morning', 'evening', 'afternoon', 'deliver(?:y|ed)?', 'kal', 'parson?', 'aaj', 'subah', 'sha+m', 'dopahar', 'bhej', 'bhejo', 'aana', 'baje', 'din', 'days?', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'cash', 'upi', 'online',
  'आज', 'कल', 'परसों', 'सुबह', 'शाम', 'दोपहर', 'भेज', 'डिलीवर', 'இன்று', 'நாளை', 'காலை', 'மாலை', 'மதியம்', 'அனுப்ப', 'வாருங்கள்');

/** Talk that is never part of an address, even next to one. */
const CHATTER = words('not', 'nahi', 'नहीं', 'discounts?', 'off', 'refund', 'price', 'pay', 'paise', 'paisa', 'waste', 'karo', 'kar do', 'give me', 'i want', 'please', 'why', 'kyun?', 'chahiye', 'bekaa?r', 'idiots?', 'useless', 'message', 'link', 'cancel', 'return', 'wapa?s', 'order', 'parcel', 'छूट', 'चाहिए', 'वापस', 'रद्द', 'ஆர்டர்', 'வேண்டாம்', 'தள்ளுபடி');

const ADDR = String.raw`(?:address|addr|adress|pata|पता|முகவரி|அட்ரஸ்|mugavari)`;
const LEAD_IN = [
  new RegExp(`${ADDR}.*(?:wrong|galat|incorrect|change|missing|incomplete|गलत|अधूरा|தவறு|மாற்ற)`, 'iu'),
  new RegExp(`(?:wrong|incorrect|galat|गलत|தவறான)\\s+${ADDR}`, 'iu'),
  /(?:house|ghar|flat|door|मकान|घर|வீட்டு).*(?:missing|nahi tha|नहीं था|छूट|இல்லை)/iu,
  /^(?:sorry|hi|hello|hey|yes|yeah|haa?n|ok(?:ay)?|please|pls|no|nahi|ji|thanks?|thank you|namaste|maa?f k.*|माफ.*|हां|जी|नहीं|மன்னிக்கவும்|ஆம்|वணக்கம்|வணக்கம்)$/iu,
];
const PREFIX = new RegExp(
  `^(?:.*?${ADDR}\\s*(?:is|hai|है|to|:|-|=)\\s*|(?:sorry|yes|haa?n|please|no|हां|ஆம்)\\s+(?=\\S+\\s+\\S)|(?:it is|it's|its|this is|that is|yeh hai|ye hai|i live (?:at|in)|i am at|correct (?:one )?is|new (?:one )?is|change (?:it )?to|update (?:it )?to|full|new|correct|use|send (?:it )?to|deliver (?:it )?to|to|at|is|${ADDR})\\s*:?\\s+|[:\\-\\s]+)`, 'iu');

export const CITIES: Record<string, string> = { mumbai: 'Mumbai', pune: 'Pune', delhi: 'Delhi', 'new delhi': 'Delhi', lucknow: 'Lucknow', hyderabad: 'Hyderabad', bengaluru: 'Bengaluru', bangalore: 'Bengaluru', chennai: 'Chennai', coimbatore: 'Coimbatore', patna: 'Patna', jaipur: 'Jaipur', 'मुंबई': 'Mumbai', 'पुणे': 'Pune', 'दिल्ली': 'Delhi', 'लखनऊ': 'Lucknow', 'पटना': 'Patna', 'जयपुर': 'Jaipur', 'சென்னை': 'Chennai', 'கோயம்புத்தூர்': 'Coimbatore', 'கோவை': 'Coimbatore', 'பெங்களூரு': 'Bengaluru' };
const NOISE = /^(?:india|maharashtra|karnataka|tamil ?nadu|bihar|uttar pradesh|u\.?p\.?|rajasthan|telangana)$/iu;
/** First three digits of the pincode, for the pilot's ten cities. */
const CITY_BY_PIN: Record<string, string> = { '400': 'Mumbai', '411': 'Pune', '110': 'Delhi', '226': 'Lucknow', '500': 'Hyderabad', '560': 'Bengaluru', '600': 'Chennai', '641': 'Coimbatore', '800': 'Patna', '302': 'Jaipur' };
export const cityForPincode = (pin: string): string | undefined => CITY_BY_PIN[pin.slice(0, 3)];

const clean = (s: string) => s.replace(/^[\s:,.\-]+|[\s:,\-.।]+$/gu, '').replace(/\s+(?:hai|है|please|pls|ok)$/iu, '').trim();

const LANDMARKS = [
  /(?<![\p{L}\p{M}])landmark(?:\s*(?:is|hai|:|-))*\s*([^,.।;\n]+)/iu,
  /(?:लैंडमार्क|லேண்ட்மார்க்)(?:\s*(?:है|:|-))*\s*([^,.।;\n]+)/iu,
  /(?<![\p{L}\p{M}])(?:near(?:by)?(?: to)?|next to|opposite(?: to)?|opp\.?|behind|beside|in front of|close to)\s+([^,.।;\n]+)/iu,
  /([^,.।;\n]+?)\s+ke?\s+(?:pa+s+|sa+mne|pee?ch+e|pich+e|bagal|ba+ju)(?:\s+(?:mein|me|hai|wala))?(?![\p{L}])/iu,
  /([^,.।;\n]+?)\s+के\s+(?:पास|सामने|पीछे|बगल|नजदीक)(?:\s*में)?/iu,
  /([^,.।;\n]+?)\s+(?:அருகில்|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்|அருகே)/iu,
];

/**
 * Finds address parts using rules only, because addresses may not be sent to the LLM.
 * `expecting` relaxes the rules when we have just asked for an address.
 */
export function parseAddress(raw: string, asked: boolean | 'landmark' = false): AddressParts {
  const expecting = asked === true;
  const out: AddressParts = {};
  let s = normalise(raw).replace(PHONE, ' ');

  const pins = [...s.matchAll(/(?<!\d)(\d{3})[ -]?(\d{3})(?!\d)/g)].filter((m) => !/^\s*(?:rs|rupees|₹)/i.test(s.slice(m.index! + m[0].length)));
  const wanted = pins.filter((m) => !/^\s*(?:nahi|nahin|नहीं|is wrong|galat|गलत|இல்லை)/iu.test(s.slice(m.index! + m[0].length)) && !/(?:not|old|purana|wrong)\s*$/i.test(s.slice(0, m.index)));
  const pin = (wanted.length ? wanted : pins).at(-1);
  if (pin) out.pincode = pin[1]! + pin[2]!;
  for (const m of pins) s = s.replace(m[0], ' , ');
  if (!pin) {
    const bad = s.match(new RegExp(`${PIN_WORD}${FILL}(\\d[\\d ]{0,8}\\d|\\d)(?!\\d)`, 'iu'))
      ?? s.match(/(?:,|\.|^)\s*(\d{4,5}|\d{7,8})\s*[.!]?\s*$/) ?? (expecting ? s.match(/^\D{0,20}(\d{4,5}|\d{7,8})\D{0,8}$/) : null);
    if (bad) { out.badPincode = bad[1]!.replace(/\s/g, ''); s = s.replace(bad[0], ' , '); }
  }
  s = s.replace(new RegExp(`(?<![\\p{L}\\p{M}])${PIN_WORD}(?![\\p{L}])${FILL}`, 'giu'), ' , ');

  for (const r of LANDMARKS) {
    const m = s.match(r);
    if (!m) continue;
    const value = clean(m[1]!);
    if (!value || /^(?:is|hai|no|none|nahi|नहीं)?$/i.test(value) || TIME.test(value)) { if (/landmark/i.test(m[0])) s = s.replace(m[0], ' , '); continue; }
    const swallowed = PLACE.test(value) && /\d/.test(value);
    if (!swallowed) { out.landmark = value.replace(/^(?:the|a)\s+/i, ''); s = s.replace(m[0], ' , '); }
    break;
  }

  const kept: string[] = [];
  let started = false;
  for (let seg of s.split(/(?<=\p{L}{3,})(?<!\b(?:apt|opp|sec|blk|bldg|flt))\.\s+|(?<=[\p{M}\d]|\d(?:st|nd|rd|th))\.\s+|[,;\n।]+/iu)) {
    seg = clean(seg);
    if (!seg || LEAD_IN.some((r) => r.test(seg)) && !/\d/.test(seg)) continue;
    for (let prev = ''; prev !== seg; ) { prev = seg; seg = clean(seg.replace(PREFIX, '')); }
    if (!seg || TIME.test(seg) && !PLACE.test(seg) || LEAD_IN.some((r) => r.test(seg))) continue;
    const city = CITIES[seg.toLowerCase()];
    if (city) { out.city = city; continue; }
    if (NOISE.test(seg)) continue;
    if (CHATTER.test(seg) && (!(PLACE.test(seg) && /\d/.test(seg)) || /\bnot\b|\bnahi\b|नहीं/iu.test(seg))) continue;
    const signal = PLACE.test(seg) || /\d/.test(seg);
    if (!started && !signal && !(expecting && out.pincode && seg.split(' ').length <= 6)) continue;
    started = true;
    kept.push(seg);
  }
  const line1 = kept.join(', ');
  const strong = Boolean(out.pincode || out.badPincode || out.landmark);
  if (line1.length >= 3 && (PLACE.test(line1) ? /\d/.test(line1) || strong || (expecting && kept.length > 1) : /\d/.test(line1) && /\p{L}{3}/u.test(line1) && (strong || expecting))) out.line1 = line1;
  // A landmark or city on its own is only meaningful once we are talking about the address.
  if (!out.line1 && !out.pincode && !out.badPincode && !asked && !/landmark|लैंडमार्क/i.test(raw)) { delete out.landmark; delete out.city; }
  if (!out.line1 && !out.pincode && !out.landmark && !expecting) delete out.city;
  return out;
}

/** "I've moved to Koramangala": names a place without looking like an address. */
const MOVED = words('moved', 'shifted', 'shift ho', 'relocated', 'staying', 'living', 'i live', 'i stay', 'reht[aie]', 'my office', 'office mein', 'my area', 'शिफ्ट', 'रहता', 'रहती', 'रहते', 'ऑफिस', 'குடியிருக்', 'வசிக்', 'மாறிவிட்ட', 'ஆபீஸ்', 'அலுவலக');

/** True when text might hold an address, even if we couldn't parse it. Such text never goes to the LLM. */
export function mayHoldAddress(raw: string, expecting: boolean): boolean {
  const s = normalise(raw);
  if (MOVED.test(s)) return true;
  const p = parseAddress(s, expecting);
  if (p.line1 || p.landmark) return true;
  return (PLACE.test(s) && /\d/.test(s)) || (expecting && (/\d/.test(s) || PLACE.test(s))) || LANDMARKS.some((r) => r.test(s)) || new RegExp(`${ADDR}\\s*(?:is|hai|है|:)`, 'iu').test(s);
}
