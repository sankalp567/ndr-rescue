import { words } from './text.ts';

/** Questions and problems customers raise that aren't an outcome. Each has one approved, honest answer in templates.ts. */
export const TOPICS = ['complaint', 'charge', 'safe', 'price', 'forgot', 'pickup', 'neighbour', 'open_box', 'call_first', 'link_problem', 'pay_at_door', 'part_pay', 'address_on_file', 'order_number', 'late_hours', 'hold', 'same_address', 'new_address', 'no_cash'] as const;
export type Topic = (typeof TOPICS)[number];

/** We can't answer these ourselves, so the customer is told so and staff are alerted. */
export const FOR_STAFF: readonly Topic[] = ['charge', 'price', 'pickup', 'neighbour', 'open_box', 'call_first', 'link_problem', 'hold'];
/** Asking about something isn't asking for it: "will I be charged if I return it?" must not start a return. */
export const ONLY_ASKING: readonly Topic[] = ['charge', 'safe', 'price', 'forgot', 'pay_at_door', 'part_pay', 'link_problem'];

const TABLE: [Topic, RegExp[]][] = [
  ['charge', [/\b(?:will|do|am|would|is there|any)\b.{0,25}\b(?:charged?|fees?|penalty|deduct\w*|fine)\b/iu, /\b(?:charge|paisa|paise)\s+(?:lagega|lagenge|katega|katenge|kat\w*)\b/iu, /(?:चार्ज|पैसे|शुल्क)\s*(?:लगेगा|लगेंगे|कटेगा|कटेंगे)/u, /கட்டணம்\s*(?:வருமா|உண்டா|இருக்கா)|(?:பணம்|காசு)\s*(?:போகுமா|பிடிப்ப)/u]],
  ['link_problem', [/\blink\b.{0,20}\b(?:not|isn'?t|doesn'?t|won'?t|nahi)\b/iu, /\blink\b.{0,15}\b(?:broken|expired|invalid|fail\w*)\b/iu, /\bpayment\b.{0,12}\b(?:fail\w*|stuck|nahi ho)/iu, /(?:लिंक|पेमेंट|भुगतान).{0,15}(?:नहीं (?:हो|चल|खुल|काम|कर रहा)|काम नहीं)/u, /(?:லிங்க்|இணைப்பு).{0,20}(?:வேலை செய்யவில்லை|வேலை செய்யல|இல்லை|வரவில்லை)/u]],
  ['safe', [/\b(?:is|are)\b.{0,20}\b(?:safe|secure|genuine|legit|trusted)\b/iu, /\bprove\b/iu, /\b(?:fraud|scam|fake|asli|genuine)\s+(?:to|toh|hai|h)\b.{0,10}\b(?:nahi|kya|na)\b/iu, /\bis (?:this|it) (?:a )?(?:scam|fraud|fake|spam)\b/iu, /(?:फ्रॉड|फर्जी|असली|नकली)\s*(?:तो|है)/u, /\bhow (?:do|can) i (?:know|trust|believe)/iu, /\b(?:safe|surakshit)\s+hai\b/iu, /सुरक्षित है|भरोसा कैसे/u, /பாதுகாப்பான|எப்படி நம்ப/u]],
  ['pay_at_door', [/\b(?:ghar|darwaz\w*|door)\s+(?:pe|par)\s+.{0,10}\b(?:card|upi|online|gpay)\b/iu, /\b(?:card|upi|gpay|phonepe|online|qr)\b.{0,20}\b(?:at (?:the )?(?:door|home|delivery)|on delivery|when (?:you|he|it) comes?|while delivering)\b/iu, /\bdelivery (?:ke )?(?:time|samay)\s+(?:pe|par)?.{0,12}\b(?:upi|card|online)\b/iu, /(?:डिलीवरी (?:के समय|पर)|दरवाजे पर).{0,12}(?:यूपीआई|कार्ड|ऑनलाइन)/u, /டெலிவரி (?:நேரத்தில்|போது).{0,15}(?:UPI|கார்டு|ஆன்லைன்)/iu]],
  ['part_pay', [/\b(?:half|part(?:ial)?|some|instal+ments?|emi)\b.{0,15}\b(?:pay\w*|now|amount|money)\b/iu, /\bpay\b.{0,10}\b(?:half|part|later|emi|instal+ments?)\b/iu, /\b(?:aadha|adha)\b/iu, /\b(?:baaki|baki|rest|remaining)\b.{0,12}\b(?:baad|later|after)\b/iu, /आधा/u, /பாதி/u]],
  ['price', [/\b(?:more|higher|extra)\s+than\b.{0,15}\b(?:price|website|paid|amount)\b/iu, /\b(?:website|site|app)\s+(?:pe|par|mein|me)\b.{0,15}\b(?:price|rate|kam|sasta|\d{2,5})\b/iu, /\b(?:price|amount|rate)\b.{0,15}\b(?:wrong|different|incorrect|more|high|galat|zyada|jyada)\b/iu, /\b(?:wrong|different|incorrect)\s+(?:price|amount)\b/iu, /\b(?:showed|was|said)\b.{0,10}(?:₹|rs\.?\s*)?\d{2,5}\s+(?:on|in)\s+(?:the\s+)?(?:website|app|site|ad)\b/iu, /(?:कीमत|दाम|रेट).{0,10}(?:गलत|ज्यादा|अलग)/u, /விலை.{0,10}(?:தவறு|அதிகம்|வேற)/u]],
  ['forgot', [/\b(?:don'?t|do not|can'?t)\s+(?:remember|recall|recogni[sz]e)\b/iu, /\byaa?d\s+nahi\b/iu, /\bno idea\b.{0,12}\b(?:what|which|this)\b/iu, /याद नहीं/u, /(?:ஞாபகம்|நினைவு|நினைவில்)\s*இல்ல/u]],
  ['pickup', [/\b(?:come|go)\s+to\s+(?:your|the)\s+(?:office|hub|branch|cent(?:re|er)|warehouse|store)\b/iu, /\b(?:pick\s?(?:it\s)?up|collect)\b.{0,30}\b(?:office|hub|branch|centre|center|store|warehouse|myself|from you)\b/iu, /\bself\s?pick\s?up\b/iu, /\b(?:office|hub|branch)\s+(?:se|aa ?kar|aake)\b/iu, /(?:ऑफिस|दफ्तर|हब|ब्रांच)\s*(?:से|आकर)/u, /(?:ஆபீஸ்|அலுவலக|ஹப்).{0,12}(?:வாங்கிக்|எடுத்துக்)/u]],
  ['neighbour', [/\b(?:neighbou?rs?|guard|watchman|security|reception|padosi|pados)\b/iu, /पड़ोसी|पडोसी|गार्ड|चौकीदार/u, /பக்கத்து வீட்ட|காவலாளி|வாட்ச்மேன்/u]],
  ['open_box', [/\bopen[\s-]?box\b/iu, /\b(?:open|check|see)\b.{0,15}\b(?:before|first|and then)\b.{0,10}\b(?:pay\w*|accept\w*)\b/iu, /\b(?:khol\s?kar|khol\s?ke|check karke)\b/iu, /खोलकर|खोल के|चेक करके|(?:पहले\s*)?देखकर/u, /\bdekh\s?(?:kar|ke)\b/iu, /திறந்து பார்/u]],
  ['call_first', [/\bcall\b.{0,20}\b(?:before|first|when)\b/iu, /\bse pehle\b.{0,12}\b(?:call|phone|fon)\b|\bpehle (?:call|phone)\b/iu, /(?:आने से )?पहले (?:कॉल|फोन)/u, /வரும் முன்.{0,12}(?:கால்|போன்|அழை)/u]],
  ['address_on_file', [/\bwhere\s+(?:are|will|were)\s+(?:you|it|they)\b.{0,20}\b(?:deliver\w*|send\w*|bring\w*)\b/iu, /\b(?:address|pata)\s+(?:kya|kaunsa|konsa)\b/iu, /\b(?:what|which)\b.{0,12}\baddress\b.{0,20}\b(?:have|given|there|file|is it|written|got)\b/iu, /\b(?:kaunsa|konsa|kya)\s+(?:address|pata)\b/iu, /कौन सा पता|क्या पता है/u, /எந்த முகவரி|என்ன முகவரி/u]],
  ['order_number', [/\b(?:order|tracking|awb)\s*(?:number|no\b|id)\b/iu, /ऑर्डर नंबर|ट्रैकिंग नंबर/u, /ஆர்டர் (?:எண்|நம்பர்)|ட்ராக்கிங்/u]],
  ['late_hours', [/\b(?:after|at|by|around|post)?\s*(?:8:[1-5]\d|9|10|11)(?::\d\d)?\s*p\.?m\b/iu, /\braat\s*(?:ko\s*)?(?:9|10|11)\b|\b(?:late night|midnight)\b/iu, /रात\s*(?:को\s*)?(?:9|10|11)/u, /இரவு\s*(?:9|10|11)/u]],
  ['hold', [/\b(?:[4-9]|[1-9]\d)\s*(?:days?|din)\s*(?:baad|later|ke baad)\b/iu, /(?:[4-9]|[1-9]\d)\s*दिन\s*(?:बाद|के बाद)/u, /\b(?:hold|keep)\s+(?:it|the|my|this|on to)\b/iu, /\bafter\s+(?:new year|diwali|christmas|pongal|holi|(?:a|one|two|2|1)\s+weeks?|(?:a|one)\s+month)\b/iu, /\bnext\s+(?:week|month)\b/iu, /\b(?:agle|agla)\s+(?:hafte|hafta|mahine|mahina)\b/iu, /अगले\s*(?:हफ्ते|सप्ताह|महीने)/u, /அடுத்த\s*(?:வாரம்|மாதம்)/u]],
  ['same_address', [/\b(?:same|old|existing|previous)\s+(?:address|one)\b/iu, /\baddress\b.{0,10}\b(?:is\s+)?(?:correct|right|same|fine|ok|sahi|theek|wahi)\b/iu, /पता.{0,6}(?:सही|ठीक|वही)/u, /முகவரி.{0,6}(?:சரி|அதே)|அதே முகவரி/u]],
  ['new_address', [/\b(?:ghar|house)\s+(?:badal|change|shift)\w*/iu, /(?:घर|मकान)\s*बदल/u, /\baddress\b.{0,15}\b(?:changed?|new|badal\w*|different)\b/iu, /\b(?:new|different)\s+address\b/iu, /पता.{0,8}बदल/u, /முகவரி.{0,8}மாற/u]],
  ['no_cash', [/\b(?:no|don'?t have|not enough|without|out of)\s+(?:any\s+)?(?:cash|money)\b/iu, /\b(?:cash|paise|paisa)\s+(?:nahi|nhi|ready nahi)\b/iu, /(?:नकद|कैश|पैसे|पैसा)\s*नहीं/u, /(?:பணம்|காசு|கேஷ்)\s*(?:இல்ல|ரெடி இல்ல)/u]],
  ['complaint', [/\b(?:never|didn'?t|did not|nobody|no one)\b.{0,15}\b(?:came|come|showed? up|visit\w*|called|call|ring|rang|knock\w*|try|tried)\b/iu, /\b(?:was|were)\s+(?:at\s+)?home\b/iu, /\b(?:lying|liar|lied|fake attempt|rude|misbehav\w*)\b/iu, /\bghar\s+(?:pe|par)\s+hi\s+(?:tha|thi|the)\b/iu, /\bkoi\s+(?:nahi\s+)?(?:aaya|aya)\b|\baaya\s+hi\s+nahi\b|\bjhooth\b|\bbadtameezi\b/iu, /\bkitni\s+baar\b/iu, /कोई नहीं आया|आया ही नहीं|घर पर ही (?:था|थी|थे)|झूठ|बदतमीजी|कितनी बार/u, /யாரும் வர(?:வில்லை|ல)|வீட்டில்தான் இருந்|பொய்|எத்தனை (?:முறை|தடவை)/u]],
];
const NOT_HOME = words('not at home', 'wasn\'?t (?:at )?home', 'not home');

/** The first topic that fits, in order of how much a wrong answer would hurt. */
export function findTopic(s: string): Topic | null {
  const hit = TABLE.find(([, list]) => list.some((r) => r.test(s)))?.[0] ?? null;
  return hit === 'complaint' && NOT_HOME.test(s) && !/never|lying|liar|rude/i.test(s) ? null : hit;
}
