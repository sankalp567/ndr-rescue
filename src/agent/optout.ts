/**
 * Has the customer asked us to stop messaging? Legal's rule is absolute, so this looks for the idea rather than set phrases:
 * a word for messages or contact, plus a word for stopping, in the same clause.
 */
const w = (list: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, 'iu');

const CONTACT = [
  w(String.raw`messag\w*|msgs?|msgs?ing|sms|text(?:s|ing)?|whats\s?app\w*|chat(?:s|ting)?|contact(?:ing|ed)?|notifications?|updates?|spam\w*|ping(?:ing)?|sampark`),
  /मैसेज|मेसेज|मेसज|संदेश|व्हाट्सएप|वॉट्सऐप|वाट्सएप|चैट|संपर्क/u, /மெசேஜ|செய்தி|வாட்ஸ்அப்|வாட்ஸப்|சாட்|தொடர்பு/u,
];
const CEASE = [
  w(String.raw`stop+\w*|quit|end|cease|halt|no more|enough|don'?t|do not|never|not interested|block|unsubscribe|without|mat|na|nahi+n? chahiye|nhi chahiye|nahi+n? chaiye|band|bandh|bnd|chh?od\w*|rok\w*|bas|vend[aā]+m|ven[aā]+m|vendaam|venda`),
  /\bno\s+(?:more\s+)?(?:texts?|messages?|msgs?|sms|whats\s?app|updates?|calls)\b/iu,
  /(?<![\u0900-\u097f])(?:मत|न|ना|बंद|बन्द|छोड़|छोड|रोक|नहीं चाहिए|नहीं भेज|बस)/u, /வேண்டாம்|வேணாம்|வேணா|நிறுத்|நிப்பாட்|(?:ாதீ|ாதே|ாதிங்|ாதீங்)/u, /\b\w+(?:a|aa)(?:dh?|th?)ee?i?ng?[ae]?l?\b/iu,
];
/** Talk about messages that isn't a request to stop them. */
const ABOUT = [
  w(String.raw`aaya|aya|mila|milta|received|came|got|getting|read|saw|padh\w*|dekh\w*|before|pehle|why|kyun?|only|just|instead of|so many|forget|bh[uo]+l\w*|courier|rider|delivery boy`),
  /आया|मिला|पढ़|पढ|देखा|पहले|क्यों|भूल/u, /வரவில்லை|வரல|கிடைக்க|படித்த|முன்|ஏன்|மறக்க/u, /\bnever\s+(?:\w+\s+)?(?:messaged|texted|contacted)\b|\b(?:didn'?t|did not)\s+(?:\w+\s+)?(?:messag|text|contact|get|receive)/iu, /\b(?:don'?t|do not)\s+(?:have|use|see|know)\b/iu,
];
/** A delivery request in the same clause means "don't" is about the delivery. */
const DELIVERY = /\b(?:deliver\w*|parcel|courier|package|order|address|location)\b|डिलीवर|पार्सल|ऑर्डर|டெலிவரி|பார்சல்|ஆர்டர்/iu;

const DIRECT = [
  /^\W*(?:(?:please|pls|plz|just|ok(?:ay)?|i said|bhai|sir|now)\W+)*(?:sto+p+\W*)+(?:it|now|please|pls|plz|this|all|karo|kar do|kariye|yaar|bhai|ok)?\W*$/iu,
  /^\W*(?:(?:கொஞ்சம்|தயவுசெய்து|प्लीज|कृपया)\s*)?(?:स्टॉप|स्टाप|ஸ்டாப்|நிறுத்து\S*|நிப்பாட்டு\S*)\W*$/iu,
  /\bunsubscribe\b|\bopt(?:ing|ed)?[\s-]?(?:me\s+)?out\b/iu, /\bleave me alone\b/iu,
  /\bstop\s+(?:\w+\s+)?(?:sending|bhej\w*)(?!.{0,20}\b(?:order|parcel|package|courier)\b)/iu,
  // my number or me, off your list
  /\b(?:take|remove|delete|drop|block|get|erase)\s+(?:me|my (?:number|no\b\.?|contact|details|phone)|this number)\b.{0,30}?(?:\b(?:off|from|out)\b|\W*$)/iu,
  /\b(?:number|no\.?|contact)\s+(?:ko\s+)?(?:\w+\s+){0,3}?(?:hata\w*|delete|remove|nikal\w*|block|mita\w*)/iu,
  /(?:नंबर|नम्बर)\s*(?:को\s*)?(?:\S+\s+){0,3}?(?:हटा|मिटा|डिलीट|निकाल|ब्लॉक)/u, /(?:நம்பர|எண்ண)\S*\s*(?:\S+\s+){0,3}?(?:நீக்|எடுத்து|அழி|டெலிட்)/u,
  /\b(?:don'?t|do not|never)\s+(?:ever\s+)?(?:send|write)\s+(?:me\s+|to me\s*)?(?:anything|any ?more|again)\b/iu, /\b(?:don'?t|do not|never)\s+(?:write to|disturb|bother|call)\s+me\s*(?:again|any ?more|ever)?\W*$/iu,
];

/**
 * The second net. No list of phrases is ever complete, so when someone sounds fed up with messages but we aren't sure,
 * the reply also tells them how to stop. They are never stuck, even if we misread them.
 */
export const maybeStop = (s: string): boolean =>
  /\bsto+p+\b|\benough\b|\b(?:too many|so many|keep (?:getting|sending)|again and again|baa?r baa?r|spam\w*|irritat\w*|annoy\w*|harass\w*|pareshan|disturb\w*|tang)\b|बार बार|परेशान|तंग|बंद करो|தொல்லை|நிறுத்|திரும்ப திரும்ப/iu.test(s);

export function wantsNoMessages(s: string): boolean {
  if (DIRECT.some((r) => r.test(s))) return true;
  return s.split(/[.!?।;\n]|,/u).some((part) => {
    if (DIRECT.some((r) => r.test(part))) return true; // "who gave you my number? stop it"
    const has = (list: RegExp[]) => list.some((r) => r.test(part));
    if (!has(CONTACT) || !has(CEASE) || has(ABOUT) || DELIVERY.test(part)) return false;
    // "message me, don't call": the stopping word has to be about the messages.
    return !/\b(?:message|msg|text|whats\s?app)\s+me\b/iu.test(part) || /\b(?:don'?t|do not|never|stop|no)\b.{0,16}\b(?:message|msg|text|whats\s?app)/iu.test(part);
  });
}
