import { daysFromToday, SLOT_HOURS, type Slot, validDays } from '../time.ts';
import type { Address } from '../tms/client.ts';
import type { Lang } from './types.ts';

/**
 * Every sentence a customer can receive. The LLM never writes to customers, so what isn't here can't be said:
 * that is how "never promise a refund, discount or free delivery" is enforced.
 */
export interface Vars {
  name?: string; brand: string; item?: string; amount?: number; contact: string;
  date?: string; slot?: Slot; days?: string[]; now: Date; address?: Address; link?: string; pin?: string; hasLandmark?: boolean; awb?: string;
}
type Say = (v: Vars) => string;
type T = Record<Lang, Say>;

const LOCALE: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };
const REL: Record<Lang, [string, string, string]> = { en: ['today', 'tomorrow', 'day after tomorrow'], hinglish: ['aaj', 'kal', 'parson'], hi: ['आज', 'कल', 'परसों'], ta: ['இன்று', 'நாளை', 'நாளை மறுநாள்'] };
export const SLOT_NAMES: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
export function dayName(date: string, lang: Lang, now: Date): string {
  const text = new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
  const rel = REL[lang][daysFromToday(date, now)];
  return rel ? `${rel}, ${text}` : text;
}
const hour = (h: number) => `${h > 12 ? h - 12 : h}${h < 12 ? 'am' : 'pm'}`;
const slotName = (s: Slot, l: Lang) => `${SLOT_NAMES[l][s]} (${hour(SLOT_HOURS[s][0])}-${hour(SLOT_HOURS[s][1])})`;
const when = (v: Vars, l: Lang) => `${dayName(v.date!, l, v.now)}, ${slotName(v.slot!, l)}`;
const list = (v: Vars, l: Lang) => (v.days ?? []).map((d) => `• ${dayName(d, l, v.now)}`).join('\n');
const slots = (l: Lang) => (['morning', 'afternoon', 'evening'] as Slot[]).map((s) => slotName(s, l)).join(', ');
const order = (v: Vars) => `${v.brand}${v.item ? ` (${v.item})` : ''}`;
const NEAR: Record<Lang, (x: string) => string> = { en: (x) => `near ${x}`, hinglish: (x) => `${x} ke paas`, hi: (x) => `${x} के पास`, ta: (x) => `${x} அருகில்` };
const addr = (a: Address, l: Lang) => [a.line1, a.landmark && NEAR[l](a.landmark), a.city, a.pincode].filter(Boolean).join(', ');
const lastDay = (v: Vars, l: Lang) => dayName(validDays(v.now).at(-1)!, l, v.now);
const hi = (v: Vars, w: string) => `${w}${v.name ? ` ${v.name}` : ''}`;

const cap = (x: string) => x[0]!.toUpperCase() + x.slice(1);
const t = (en: Say, hinglish: Say, hindi: Say, ta: Say): T => ({ en, hinglish, hi: hindi, ta });

export const TEMPLATES = {
  // --- openers, one for each failure reason
  open_CUSTOMER_NOT_REACHABLE: t(
    (v) => `${hi(v, 'Hi')}, this is Dellivery. We tried to deliver your ${order(v)} order but couldn't reach you. Which day and time should we come again: ${slots('en')}?`,
    (v) => `${hi(v, 'Namaste')}, Dellivery se. Aapka ${order(v)} order deliver karne aaye the, par aapse baat nahi ho payi. Dobara kis din aur kis time aayein: ${slots('hinglish')}?`,
    (v) => `${hi(v, 'नमस्ते')}, Dellivery से। हम आपका ${order(v)} ऑर्डर देने आए थे, पर आपसे संपर्क नहीं हो पाया। दोबारा किस दिन और किस समय आएं: ${slots('hi')}?`,
    (v) => `${hi(v, 'வணக்கம்')}, Dellivery இலிருந்து. உங்கள் ${order(v)} ஆர்டரை டெலிவரி செய்ய வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எந்த நாள், எந்த நேரம் வரலாம்: ${slots('ta')}?`),
  open_FUTURE_DELIVERY_REQUESTED: t(
    (v) => `${hi(v, 'Hi')}, this is Dellivery. You asked us to deliver your ${order(v)} order later. Which day and time suits you: ${slots('en')}?`,
    (v) => `${hi(v, 'Namaste')}, Dellivery se. Aapne ${order(v)} order baad mein deliver karne ko kaha tha. Kaunsa din aur time theek rahega: ${slots('hinglish')}?`,
    (v) => `${hi(v, 'नमस्ते')}, Dellivery से। आपने ${order(v)} ऑर्डर बाद में देने को कहा था। कौन सा दिन और समय ठीक रहेगा: ${slots('hi')}?`,
    (v) => `${hi(v, 'வணக்கம்')}, Dellivery இலிருந்து. உங்கள் ${order(v)} ஆர்டரைப் பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: ${slots('ta')}?`),
  open_ADDRESS_ISSUE: t(
    (v) => `${hi(v, 'Hi')}, this is Dellivery. We couldn't find the address for your ${order(v)} order. Please send the full address: house number and street, a landmark, and the 6-digit pincode.`,
    (v) => `${hi(v, 'Namaste')}, Dellivery se. Aapke ${order(v)} order ka address nahi mil paya. Kripya pura address bhejein: ghar number aur gali, landmark, aur 6 digit ka pincode.`,
    (v) => `${hi(v, 'नमस्ते')}, Dellivery से। आपके ${order(v)} ऑर्डर का पता नहीं मिल पाया। कृपया पूरा पता भेजें: मकान नंबर और गली, लैंडमार्क, और 6 अंकों का पिनकोड।`,
    (v) => `${hi(v, 'வணக்கம்')}, Dellivery இலிருந்து. உங்கள் ${order(v)} ஆர்டரின் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.`),
  open_COD_NOT_READY: t(
    (v) => `${hi(v, 'Hi')}, this is Dellivery. Cash wasn't ready for your ${order(v)} order (₹${v.amount}). Would you like to pay online instead, or keep cash ready and pick a new day and time?`,
    (v) => `${hi(v, 'Namaste')}, Dellivery se. Aapke ${order(v)} order (₹${v.amount}) ke liye cash ready nahi tha. Online pay karna chahenge, ya cash ready rakhkar naya din aur time batayenge?`,
    (v) => `${hi(v, 'नमस्ते')}, Dellivery से। आपके ${order(v)} ऑर्डर (₹${v.amount}) के लिए नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या नकद तैयार रखकर नया दिन और समय बताएंगे?`,
    (v) => `${hi(v, 'வணக்கம்')}, Dellivery இலிருந்து. உங்கள் ${order(v)} ஆர்டருக்கு (₹${v.amount}) பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது பணத்தைத் தயாராக வைத்து புதிய நாள், நேரம் சொல்கிறீர்களா?`),
  open_CUSTOMER_REFUSED: t(
    (v) => `${hi(v, 'Hi')}, this is Dellivery. Your ${order(v)} order wasn't accepted at the door. Would you like us to deliver it again, or return it to the seller?`,
    (v) => `${hi(v, 'Namaste')}, Dellivery se. Aapka ${order(v)} order darwaze par accept nahi hua. Dobara deliver karein, ya seller ko wapas bhej dein?`,
    (v) => `${hi(v, 'नमस्ते')}, Dellivery से। आपका ${order(v)} ऑर्डर दरवाज़े पर स्वीकार नहीं हुआ। इसे दोबारा भेजें, या विक्रेता को वापस कर दें?`,
    (v) => `${hi(v, 'வணக்கம்')}, Dellivery இலிருந்து. உங்கள் ${order(v)} ஆர்டர் வாசலில் ஏற்கப்படவில்லை. மீண்டும் டெலிவரி செய்யவா, அல்லது விற்பனையாளருக்கே திருப்பி அனுப்பவா?`),
  stop_hint: t(() => 'Reply STOP to opt out.', () => 'Messages band karne ke liye STOP likhein.', () => 'संदेश बंद करने के लिए STOP लिखें।', () => 'செய்திகளை நிறுத்த STOP என்று அனுப்பவும்.'),

  // --- questions
  ask_when: t(
    (v) => `Which day and time should we deliver?\n${list(v, 'en')}\nTimes: ${slots('en')}`,
    (v) => `Kis din aur kis time deliver karein?\n${list(v, 'hinglish')}\nTime: ${slots('hinglish')}`,
    (v) => `किस दिन और किस समय भेजें?\n${list(v, 'hi')}\nसमय: ${slots('hi')}`,
    (v) => `எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்?\n${list(v, 'ta')}\nநேரம்: ${slots('ta')}`),
  ask_when_short: t(() => 'Which day suits you, and morning, afternoon or evening?', () => 'Kaunsa din theek rahega, aur subah, dopahar ya shaam?', () => 'कौन सा दिन ठीक रहेगा, और सुबह, दोपहर या शाम?', () => 'எந்த நாள் வசதி? காலை, மதியம், அல்லது மாலை?'),
  ask_slot: t(
    (v) => `${cap(dayName(v.date!, 'en', v.now))} works. What time: ${slots('en')}?`,
    (v) => `${dayName(v.date!, 'hinglish', v.now)} ko kis time aayein: ${slots('hinglish')}?`,
    (v) => `${dayName(v.date!, 'hi', v.now)} को किस समय आएं: ${slots('hi')}?`,
    (v) => `${dayName(v.date!, 'ta', v.now)} அன்று எந்த நேரம் வரலாம்: ${slots('ta')}?`),
  ask_day: t(
    (v) => `Which day in the ${SLOT_NAMES.en[v.slot!]}?\n${list(v, 'en')}`,
    (v) => `${SLOT_NAMES.hinglish[v.slot!]} mein kis din aayein?\n${list(v, 'hinglish')}`,
    (v) => `${SLOT_NAMES.hi[v.slot!]} में किस दिन आएं?\n${list(v, 'hi')}`,
    (v) => `${SLOT_NAMES.ta[v.slot!]} நேரத்தில் எந்த நாள் வரலாம்?\n${list(v, 'ta')}`),
  ask_address: t(
    () => 'Please send the full address: house number and street, a landmark, and the 6-digit pincode.',
    () => 'Kripya pura address bhejein: ghar number aur gali, landmark, aur 6 digit ka pincode.',
    () => 'कृपया पूरा पता भेजें: मकान नंबर और गली, लैंडमार्क, और 6 अंकों का पिनकोड।',
    () => 'முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.'),
  ask_line1: t(
    () => 'What is the house or flat number and the street?', () => 'Ghar ya flat number aur gali ka naam bata dijiye.', () => 'मकान या फ्लैट नंबर और गली का नाम बताइए।', () => 'வீட்டு எண் மற்றும் தெருவின் பெயரைச் சொல்லுங்கள்.'),
  ask_pincode: t(
    () => 'What is the 6-digit pincode for this address?', () => 'Is address ka 6 digit ka pincode kya hai?', () => 'इस पते का 6 अंकों का पिनकोड क्या है?', () => 'இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?'),
  ask_choice: t(
    () => 'Should we deliver it again, or return it to the seller?', () => 'Dobara deliver karein, ya seller ko wapas bhej dein?', () => 'इसे दोबारा भेजें, या विक्रेता को वापस कर दें?', () => 'மீண்டும் டெலிவரி செய்யவா, அல்லது விற்பனையாளருக்கே திருப்பி அனுப்பவா?'),
  ask_payment: t(
    () => 'Would you like to pay online, or keep cash ready and pick a new day and time?', () => 'Online pay karenge, ya cash ready rakhkar naya din aur time batayenge?', () => 'ऑनलाइन भुगतान करेंगे, या नकद तैयार रखकर नया दिन और समय बताएंगे?', () => 'ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது பணத்தைத் தயாராக வைத்து புதிய நாள், நேரம் சொல்கிறீர்களா?'),
  ask_change: t(
    () => 'No problem. What should I change?', () => 'Koi baat nahi. Kya badalna hai?', () => 'कोई बात नहीं। क्या बदलना है?', () => 'பரவாயில்லை. எதை மாற்ற வேண்டும்?'),

  // --- problems with what was given
  bad_pincode: t(
    (v) => `"${v.pin}" isn't a valid pincode. A pincode has 6 digits. Please send it again.`, (v) => `"${v.pin}" sahi pincode nahi hai. Pincode 6 digit ka hota hai. Kripya dobara bhejein.`, (v) => `"${v.pin}" सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया दोबारा भेजें।`, (v) => `"${v.pin}" சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள் கொண்டது. மீண்டும் அனுப்புங்கள்.`),
  not_served: t(
    (v) => `Sorry, we don't deliver to pincode ${v.pin}. Please share another address we can deliver to, or tell me to return the order. You can also ask to talk to our team.`,
    (v) => `Maaf kijiye, hum pincode ${v.pin} par deliver nahi karte. Koi doosra address bhejein, ya order wapas karne ko bolein. Aap hamari team se bhi baat kar sakte hain.`,
    (v) => `माफ़ कीजिए, हम पिनकोड ${v.pin} पर डिलीवरी नहीं करते। कोई दूसरा पता भेजें, या ऑर्डर वापस करने को कहें। आप हमारी टीम से भी बात कर सकते हैं।`,
    (v) => `மன்னிக்கவும், ${v.pin} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. வேறு முகவரி அனுப்புங்கள், அல்லது ஆர்டரைத் திருப்பி அனுப்பச் சொல்லுங்கள். எங்கள் குழுவுடனும் பேசலாம்.`),
  day_sunday: t(() => "We don't deliver on Sundays.", () => 'Sunday ko delivery nahi hoti.', () => 'रविवार को डिलीवरी नहीं होती।', () => 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.'),
  day_too_far: t(
    (v) => `The latest day I can book is ${lastDay(v, 'en')}. If that's too soon, I can return the order, or our team can help.`,
    (v) => `Main zyada se zyada ${lastDay(v, 'hinglish')} tak book kar sakta hoon. Agar yeh jaldi hai, to order wapas kar sakte hain, ya hamari team madad kar sakti hai.`,
    (v) => `मैं ज़्यादा से ज़्यादा ${lastDay(v, 'hi')} तक बुक कर सकता हूं। अगर यह जल्दी है, तो ऑर्डर वापस कर सकते हैं, या हमारी टीम मदद कर सकती है।`,
    (v) => `${lastDay(v, 'ta')} வரை மட்டுமே என்னால் பதிவு செய்ய முடியும். அது சீக்கிரம் என்றால், ஆர்டரைத் திருப்பி அனுப்பலாம், அல்லது எங்கள் குழு உதவும்.`),
  day_past: t(() => 'That time has already passed.', () => 'Woh time nikal chuka hai.', () => 'वह समय निकल चुका है।', () => 'அந்த நேரம் கடந்துவிட்டது.'),

  // --- confirmations: always repeat the details
  confirm_address: t(
    (v) => `New address: ${addr(v.address!, 'en')}.${v.hasLandmark ? '' : ' If there is a landmark, please send it.'}`,
    (v) => `Naya address: ${addr(v.address!, 'hinglish')}.${v.hasLandmark ? '' : ' Koi landmark ho to bhej dijiye.'}`,
    (v) => `नया पता: ${addr(v.address!, 'hi')}।${v.hasLandmark ? '' : ' कोई लैंडमार्क हो तो भेज दीजिए।'}`,
    (v) => `புதிய முகவரி: ${addr(v.address!, 'ta')}.${v.hasLandmark ? '' : ' அருகிலுள்ள அடையாளம் இருந்தால் அனுப்புங்கள்.'}`),
  confirm_prepaid: t(
    (v) => `I'll switch this order to online payment of ₹${v.amount} and send you a payment link.`, (v) => `Main is order ko ₹${v.amount} ke online payment par badal kar payment link bhej dunga.`, (v) => `मैं इस ऑर्डर को ₹${v.amount} के ऑनलाइन भुगतान पर बदलकर भुगतान लिंक भेज दूंगा।`, (v) => `இந்த ஆர்டரை ₹${v.amount} ஆன்லைன் கட்டணத்திற்கு மாற்றுகிறோம். கட்டண இணைப்பை அனுப்புவோம்.`),
  confirm_reattempt: t(
    (v) => `So we'll deliver ${when(v, 'en')}.`, (v) => `To delivery ${when(v, 'hinglish')} ko karte hain.`, (v) => `तो डिलीवरी ${when(v, 'hi')} को करते हैं।`, (v) => `சரி, ${when(v, 'ta')} டெலிவரி செய்கிறோம்.`),
  confirm_rto: t(
    (v) => `We'll cancel the delivery and return your ${order(v)} order to the seller.`, (v) => `Delivery cancel karke aapka ${order(v)} order seller ko wapas bhej denge.`, (v) => `डिलीवरी रद्द करके आपका ${order(v)} ऑर्डर विक्रेता को वापस भेज देंगे।`, (v) => `டெலிவரியை ரத்து செய்து, உங்கள் ${order(v)} ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்புவோம்.`),
  confirm_not_ordered: t(
    (v) => `Sorry about that. Someone at home may have ordered this ${order(v)} parcel. If not, we'll cancel it and return it to the seller.`, (v) => `Maaf kijiye. Ho sakta hai ghar mein kisi ne ${order(v)} parcel order kiya ho. Agar nahi, to hum ise cancel karke seller ko wapas bhej denge.`, (v) => `माफ़ कीजिए। हो सकता है घर में किसी ने ${order(v)} पार्सल ऑर्डर किया हो। अगर नहीं, तो हम इसे रद्द करके विक्रेता को वापस भेज देंगे।`, (v) => `மன்னிக்கவும். வீட்டில் யாராவது ${order(v)} பார்சலை ஆர்டர் செய்திருக்கலாம். இல்லையென்றால், ரத்து செய்து விற்பனையாளருக்குத் திருப்பி அனுப்புவோம்.`),
  reply_yes: t(() => 'Is this correct? Reply YES to confirm.', () => 'Kya yeh sahi hai? Confirm karne ke liye HAAN likhein.', () => 'क्या यह सही है? पुष्टि के लिए हाँ लिखें।', () => 'இது சரியா? உறுதிப்படுத்த ஆம் என்று அனுப்பவும்.'),

  // --- results: sent only after the TMS shows the change
  done_address: t(() => 'Done, your address is updated.', () => 'Ho gaya, aapka address update ho gaya hai.', () => 'हो गया, आपका पता अपडेट हो गया है।', () => 'முடிந்தது, உங்கள் முகவரி புதுப்பிக்கப்பட்டது.'),
  done_prepaid: t(
    (v) => `Done, this order is now online payment.${v.link ? ` Pay ₹${v.amount} here: ${v.link}` : ' The payment link will be sent to you.'}`, (v) => `Ho gaya, order ab online payment par hai.${v.link ? ` ₹${v.amount} yahan pay karein: ${v.link}` : ' Payment link aapko bhej diya jayega.'}`, (v) => `हो गया, ऑर्डर अब ऑनलाइन भुगतान पर है।${v.link ? ` ₹${v.amount} यहां भुगतान करें: ${v.link}` : ' भुगतान लिंक आपको भेज दिया जाएगा।'}`, (v) => `முடிந்தது, ஆர்டர் இப்போது ஆன்லைன் கட்டணத்தில் உள்ளது.${v.link ? ` ₹${v.amount} இங்கே செலுத்துங்கள்: ${v.link}` : ' கட்டண இணைப்பு உங்களுக்கு அனுப்பப்படும்.'}`),
  done_reattempt: t(
    (v) => `Booked. We'll deliver ${when(v, 'en')}. Please keep your phone on.`, (v) => `Book ho gaya. Delivery ${when(v, 'hinglish')} ko hogi. Kripya phone on rakhein.`, (v) => `बुक हो गया। डिलीवरी ${when(v, 'hi')} को होगी। कृपया फ़ोन चालू रखें।`, (v) => `பதிவு செய்யப்பட்டது. ${when(v, 'ta')} டெலிவரி செய்வோம். உங்கள் போனை ஆன் செய்து வையுங்கள்.`),
  done_rto: t(() => "Done. The delivery is cancelled and the order will go back to the seller. You don't need to do anything else.", () => 'Ho gaya. Delivery cancel ho gayi hai aur order seller ko wapas jayega. Aapko aur kuch nahi karna hai.', () => 'हो गया। डिलीवरी रद्द हो गई है और ऑर्डर विक्रेता को वापस जाएगा। आपको और कुछ नहीं करना है।', () => 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, ஆர்டர் விற்பனையாளருக்குத் திரும்பும். நீங்கள் வேறு எதுவும் செய்ய வேண்டியதில்லை.'),
  opted_out: t(() => "Done. You won't get any more messages from us.", () => 'Ho gaya. Ab aapko hamari taraf se koi message nahi aayega.', () => 'हो गया। अब आपको हमारी ओर से कोई संदेश नहीं आएगा।', () => 'முடிந்தது. இனி எங்களிடமிருந்து உங்களுக்குச் செய்திகள் வராது.'),
  still_saving: t(() => "I've noted this, but our system is slow right now, so it isn't confirmed yet. We'll message you once it is.", () => 'Maine note kar liya hai, par system abhi slow hai, isliye confirm nahi hua. Confirm hote hi hum aapko message karenge.', () => 'मैंने नोट कर लिया है, पर सिस्टम अभी धीमा है, इसलिए पुष्टि नहीं हुई है। पुष्टि होते ही हम आपको संदेश भेजेंगे।', () => 'குறித்துக்கொண்டேன், ஆனால் எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளதால் இன்னும் உறுதியாகவில்லை. உறுதியானதும் செய்தி அனுப்புவோம்.'),
  save_failed: t((v) => `Sorry, I couldn't save that. Our team will check and contact you. You can also write to ${v.contact}.`, (v) => `Maaf kijiye, yeh save nahi ho paya. Hamari team check karke aapse sampark karegi. Aap ${v.contact} par bhi likh sakte hain.`, (v) => `माफ़ कीजिए, यह सेव नहीं हो पाया। हमारी टीम जांच करके आपसे संपर्क करेगी। आप ${v.contact} पर भी लिख सकते हैं।`, (v) => `மன்னிக்கவும், இதைச் சேமிக்க முடியவில்லை. எங்கள் குழு சரிபார்த்து உங்களைத் தொடர்பு கொள்ளும். ${v.contact} என்ற முகவரிக்கும் எழுதலாம்.`),

  // --- boundaries and small talk
  no_promise: t(() => "I can't offer any discount or refund on this order.", () => 'Main is order par koi discount ya refund nahi de sakta.', () => 'मैं इस ऑर्डर पर कोई छूट या रिफंड नहीं दे सकता।', () => 'இந்த ஆர்டருக்கு என்னால் தள்ளுபடியோ பணத்தைத் திரும்பவோ வழங்க முடியாது.'),
  close_abuse: t((v) => `I'm sorry for the trouble. I won't trouble you further on this. If you need help, our team is at ${v.contact}.`, (v) => `Pareshani ke liye maaf kijiye. Main is baare mein aapko aur pareshan nahi karunga. Madad chahiye ho to hamari team ${v.contact} par hai.`, (v) => `परेशानी के लिए माफ़ कीजिए। मैं इस बारे में आपको और परेशान नहीं करूंगा। मदद चाहिए हो तो हमारी टीम ${v.contact} पर है।`, (v) => `சிரமத்திற்கு மன்னிக்கவும். இது பற்றி மேலும் தொந்தரவு செய்ய மாட்டேன். உதவி தேவைப்பட்டால் எங்கள் குழு ${v.contact} இல் உள்ளது.`),
  redirect: t(() => 'I can only help with your delivery.', () => 'Main sirf aapki delivery mein madad kar sakta hoon.', () => 'मैं सिर्फ़ आपकी डिलीवरी में मदद कर सकता हूं।', () => 'உங்கள் டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.'),
  unclear: t(() => "Sorry, I didn't understand that.", () => 'Maaf kijiye, main samajh nahi paya.', () => 'माफ़ कीजिए, मैं समझ नहीं पाया।', () => 'மன்னிக்கவும், எனக்குப் புரியவில்லை.'),
  no_answer: t(() => "I don't have an answer to that. I can help with this delivery, or you can ask to talk to a person.", () => 'Iska jawab mere paas nahi hai. Main is delivery mein madad kar sakta hoon, ya aap kisi vyakti se baat karne ko keh sakte hain.', () => 'इसका जवाब मेरे पास नहीं है। मैं इस डिलीवरी में मदद कर सकता हूं, या आप किसी व्यक्ति से बात करने को कह सकते हैं।', () => 'இதற்கான பதில் என்னிடம் இல்லை. இந்த டெலிவரியில் உதவ முடியும், அல்லது ஒருவருடன் பேச வேண்டும் என்று சொல்லலாம்.'),
  later_choice: t(() => "I can't hold it any longer than that. I've told our team you need more time. If you'd rather, I can return the order now.", () => 'Isse zyada main ise nahi rok sakta. Maine hamari team ko bata diya hai ki aapko aur samay chahiye. Aap chahein to main order abhi wapas kar sakta hoon.', () => 'इससे ज़्यादा मैं इसे नहीं रोक सकता। मैंने हमारी टीम को बता दिया है कि आपको और समय चाहिए। आप चाहें तो मैं ऑर्डर अभी वापस कर सकता हूं।', () => 'இதற்கு மேல் என்னால் வைத்திருக்க முடியாது. உங்களுக்கு கூடுதல் நேரம் தேவை என்று எங்கள் குழுவிடம் தெரிவித்துள்ளேன். விரும்பினால் ஆர்டரை இப்போதே திருப்பி அனுப்புகிறேன்.'),
  unclear_again: t(() => 'Sorry, I still didn\'t get that. You can write something like "tomorrow evening", "return it" or "talk to a person".', () => 'Maaf kijiye, main ab bhi samajh nahi paya. Aap likh sakte hain: "kal shaam", "wapas kar do" ya "kisi se baat karni hai".', () => 'माफ़ कीजिए, मैं अब भी समझ नहीं पाया। आप लिख सकते हैं: "कल शाम", "वापस कर दो" या "किसी से बात करनी है"।', () => 'மன்னிக்கவும், இன்னும் புரியவில்லை. "நாளை மாலை", "திருப்பி அனுப்புங்கள்" அல்லது "ஒருவருடன் பேச வேண்டும்" என்று எழுதலாம்.'),

  // --- answers to common questions. If we don't know, we say so and staff are told.
  faq_complaint: t(() => "I'm sorry, that shouldn't have happened. I've put your complaint on record for this delivery.", () => 'Maaf kijiye, aisa nahi hona chahiye tha. Maine aapki shikayat is delivery ke record mein likh di hai.', () => 'माफ़ कीजिए, ऐसा नहीं होना चाहिए था। मैंने आपकी शिकायत इस डिलीवरी के रिकॉर्ड में लिख दी है।', () => 'மன்னிக்கவும், அப்படி நடந்திருக்கக் கூடாது. உங்கள் புகாரை இந்த டெலிவரியின் பதிவில் சேர்த்துள்ளேன்.'),
  faq_complaint_again: t(() => "I understand, and I'm sorry.", () => 'Main samajhta hoon, maaf kijiye.', () => 'मैं समझता हूं, माफ़ कीजिए।', () => 'புரிகிறது, மன்னிக்கவும்.'),
  faq_charge: t(() => "I don't know whether a return has any charge, so I won't guess. I've asked our team to tell you.", () => 'Wapas karne par koi charge hai ya nahi, yeh mujhe pata nahi, isliye andaza nahi lagaunga. Maine hamari team se aapko batane ko kaha hai.', () => 'वापस करने पर कोई शुल्क है या नहीं, यह मुझे पता नहीं, इसलिए अंदाज़ा नहीं लगाऊंगा। मैंने हमारी टीम से आपको बताने को कहा है।', () => 'திருப்பி அனுப்பினால் கட்டணம் உண்டா என்று எனக்குத் தெரியாது, அதனால் ஊகிக்க மாட்டேன். உங்களுக்குச் சொல்லும்படி எங்கள் குழுவிடம் கேட்டுள்ளேன்.'),
  faq_safe: t((v) => `This is Dellivery's assistant, about your ${order(v)} order, tracking number ${v.awb}. I'll never ask for an OTP, PIN or card number here. If you're unsure, write to ${v.contact}.`, (v) => `Yeh Dellivery ka assistant hai, aapke ${order(v)} order ke liye, tracking number ${v.awb}. Main yahan kabhi OTP, PIN ya card number nahi maangunga. Shak ho to ${v.contact} par likhein.`, (v) => `यह Dellivery का असिस्टेंट है, आपके ${order(v)} ऑर्डर के लिए, ट्रैकिंग नंबर ${v.awb}। मैं यहां कभी OTP, PIN या कार्ड नंबर नहीं मांगूंगा। शक हो तो ${v.contact} पर लिखें।`, (v) => `இது Dellivery இன் உதவியாளர், உங்கள் ${order(v)} ஆர்டர் பற்றி, டிராக்கிங் எண் ${v.awb}. OTP, PIN அல்லது கார்டு எண்ணை இங்கே ஒருபோதும் கேட்க மாட்டேன். சந்தேகம் இருந்தால் ${v.contact} க்கு எழுதுங்கள்.`),
  faq_price: t((v) => `Our record shows ₹${v.amount}. I can't change the price, but I've passed this to our team.`, (v) => `Hamare record mein ₹${v.amount} hai. Main price nahi badal sakta, par maine yeh hamari team ko bata diya hai.`, (v) => `हमारे रिकॉर्ड में ₹${v.amount} है। मैं कीमत नहीं बदल सकता, पर मैंने यह हमारी टीम को बता दिया है।`, (v) => `எங்கள் பதிவில் ₹${v.amount} உள்ளது. விலையை என்னால் மாற்ற முடியாது, ஆனால் எங்கள் குழுவிடம் தெரிவித்துள்ளேன்.`),
  faq_forgot: t((v) => `It's from ${v.brand}${v.item ? `: ${v.item}` : ''}, for ₹${v.amount}. Someone at home may have ordered it.`, (v) => `Yeh ${v.brand} se hai${v.item ? `: ${v.item}` : ''}, ₹${v.amount} ka. Ho sakta hai ghar mein kisi ne order kiya ho.`, (v) => `यह ${v.brand} से है${v.item ? `: ${v.item}` : ''}, ₹${v.amount} का। हो सकता है घर में किसी ने ऑर्डर किया हो।`, (v) => `இது ${v.brand} இலிருந்து${v.item ? `: ${v.item}` : ''}, ₹${v.amount}. வீட்டில் யாராவது ஆர்டர் செய்திருக்கலாம்.`),
  faq_pickup: t(() => "I can't arrange a pickup from here. I've passed your request to our team.", () => 'Main yahan se pickup arrange nahi kar sakta. Maine aapki request hamari team ko bhej di hai.', () => 'मैं यहां से पिकअप की व्यवस्था नहीं कर सकता। मैंने आपका अनुरोध हमारी टीम को भेज दिया है।', () => 'நேரில் வாங்கிக்கொள்ள என்னால் ஏற்பாடு செய்ய முடியாது. உங்கள் கோரிக்கையை எங்கள் குழுவிடம் அனுப்பியுள்ளேன்.'),
  faq_neighbour: t(() => "I can't promise the courier will leave it with someone else, but I've told our team you asked.", () => 'Courier kisi aur ko dega, yeh main pakka nahi keh sakta, par maine hamari team ko bata diya hai.', () => 'कूरियर किसी और को देगा, यह मैं पक्का नहीं कह सकता, पर मैंने हमारी टीम को बता दिया है।', () => 'கூரியர் வேறொருவரிடம் கொடுப்பார் என்று உறுதியளிக்க முடியாது, ஆனால் எங்கள் குழுவிடம் தெரிவித்துள்ளேன்.'),
  faq_open_box: t(() => "I don't know if you can open this parcel before paying. I've asked our team to tell you.", () => 'Payment se pehle parcel khol sakte hain ya nahi, yeh mujhe pata nahi. Maine hamari team se aapko batane ko kaha hai.', () => 'भुगतान से पहले पार्सल खोल सकते हैं या नहीं, यह मुझे पता नहीं। मैंने हमारी टीम से आपको बताने को कहा है।', () => 'பணம் செலுத்தும் முன் பார்சலைத் திறக்கலாமா என்று எனக்குத் தெரியாது. உங்களுக்குச் சொல்லும்படி எங்கள் குழுவிடம் கேட்டுள்ளேன்.'),
  faq_call_first: t(() => "I've told our team you'd like a call before the delivery. I can't promise it from here.", () => 'Maine hamari team ko bata diya hai ki delivery se pehle aapko call chahiye. Yahan se main iska vaada nahi kar sakta.', () => 'मैंने हमारी टीम को बता दिया है कि डिलीवरी से पहले आपको कॉल चाहिए। यहां से मैं इसका वादा नहीं कर सकता।', () => 'டெலிவரிக்கு முன் அழைப்பு வேண்டும் என்று எங்கள் குழுவிடம் தெரிவித்துள்ளேன். இங்கிருந்து என்னால் உறுதியளிக்க முடியாது.'),
  faq_link_problem: t(() => "Sorry about the payment link. I've told our team so they can fix it.", () => 'Payment link ke liye maaf kijiye. Maine hamari team ko bata diya hai taaki woh ise theek karein.', () => 'भुगतान लिंक के लिए माफ़ कीजिए। मैंने हमारी टीम को बता दिया है ताकि वे इसे ठीक करें।', () => 'கட்டண இணைப்புக்கு மன்னிக்கவும். அதைச் சரிசெய்ய எங்கள் குழுவிடம் தெரிவித்துள்ளேன்.'),
  faq_pay_at_door: t((v) => `This order is set to ₹${v.amount} in cash at the door. I can switch it to online payment now if you prefer.`, (v) => `Is order mein darwaze par ₹${v.amount} cash dena hai. Aap chahein to main ise abhi online payment par badal sakta hoon.`, (v) => `इस ऑर्डर में दरवाज़े पर ₹${v.amount} नकद देने हैं। आप चाहें तो मैं इसे अभी ऑनलाइन भुगतान पर बदल सकता हूं।`, (v) => `இந்த ஆர்டருக்கு வாசலில் ₹${v.amount} பணமாகச் செலுத்த வேண்டும். விரும்பினால் இப்போதே ஆன்லைன் கட்டணத்திற்கு மாற்றுகிறேன்.`),
  faq_part_pay: t((v) => `I can only take the full ₹${v.amount}, in cash at the door or online.`, (v) => `Poore ₹${v.amount} hi dene honge, darwaze par cash ya online.`, (v) => `पूरे ₹${v.amount} ही देने होंगे, दरवाज़े पर नकद या ऑनलाइन।`, (v) => `முழு ₹${v.amount} மட்டுமே செலுத்த முடியும், வாசலில் பணமாக அல்லது ஆன்லைனில்.`),
  faq_address_on_file: t((v) => `For your privacy I'll only show part of it: ${v.address?.city ?? ''}, pincode ${v.address?.pincode ?? ''}.`, (v) => `Aapki privacy ke liye main sirf thoda hissa bata raha hoon: ${v.address?.city ?? ''}, pincode ${v.address?.pincode ?? ''}.`, (v) => `आपकी निजता के लिए मैं सिर्फ़ थोड़ा हिस्सा बता रहा हूं: ${v.address?.city ?? ''}, पिनकोड ${v.address?.pincode ?? ''}।`, (v) => `உங்கள் தனியுரிமைக்காக ஒரு பகுதியை மட்டும் சொல்கிறேன்: ${v.address?.city ?? ''}, பின்கோடு ${v.address?.pincode ?? ''}.`),
  faq_order_number: t((v) => `Your tracking number is ${v.awb}, for ${order(v)}.`, (v) => `Aapka tracking number ${v.awb} hai, ${order(v)} ke liye.`, (v) => `आपका ट्रैकिंग नंबर ${v.awb} है, ${order(v)} के लिए।`, (v) => `உங்கள் டிராக்கிங் எண் ${v.awb}, ${order(v)} க்கானது.`),
  faq_late_hours: t(() => `Our last delivery slot is the evening, ${hour(SLOT_HOURS.evening[0])} to ${hour(SLOT_HOURS.evening[1])}.`, () => `Hamara aakhri slot shaam ka hai, ${hour(SLOT_HOURS.evening[0])} se ${hour(SLOT_HOURS.evening[1])}.`, () => `हमारा आख़िरी स्लॉट शाम का है, ${hour(SLOT_HOURS.evening[0])} से ${hour(SLOT_HOURS.evening[1])}।`, () => `எங்கள் கடைசி நேரம் மாலை, ${hour(SLOT_HOURS.evening[0])} முதல் ${hour(SLOT_HOURS.evening[1])} வரை.`),
  faq_same_address: t(() => "Good, we'll keep the address we have.", () => 'Theek hai, jo address hai wahi rakhte hain.', () => 'ठीक है, जो पता है वही रखते हैं।', () => 'சரி, இருக்கும் முகவரியையே வைத்துக்கொள்கிறோம்.'),
  handoff: t((v) => `I'm passing this to our team. A person will contact you. You can also write to ${v.contact}.`, (v) => `Main yeh hamari team ko bhej raha hoon. Koi aapse sampark karega. Aap ${v.contact} par bhi likh sakte hain.`, (v) => `मैं यह हमारी टीम को भेज रहा हूं। कोई आपसे संपर्क करेगा। आप ${v.contact} पर भी लिख सकते हैं।`, (v) => `இதை எங்கள் குழுவிடம் அனுப்புகிறேன். ஒருவர் உங்களைத் தொடர்பு கொள்வார். ${v.contact} என்ற முகவரிக்கும் எழுதலாம்.`),
  handoff_again: t((v) => `Our team already has your chat and will contact you. For anything urgent, write to ${v.contact}.`, (v) => `Hamari team ke paas aapki chat pahunch chuki hai, woh aapse sampark karegi. Zaroori ho to ${v.contact} par likhein.`, (v) => `हमारी टीम के पास आपकी चैट पहुंच चुकी है, वे आपसे संपर्क करेंगे। ज़रूरी हो तो ${v.contact} पर लिखें।`, (v) => `உங்கள் சாட் ஏற்கனவே எங்கள் குழுவிடம் உள்ளது, அவர்கள் தொடர்பு கொள்வார்கள். அவசரம் என்றால் ${v.contact} க்கு எழுதுங்கள்.`),
  about_us: t((v) => `I'm Dellivery's automated delivery assistant, messaging about your ${order(v)} order.`, (v) => `Main Dellivery ka automated delivery assistant hoon, aapke ${order(v)} order ke baare mein message kar raha hoon.`, (v) => `मैं Dellivery का ऑटोमेटेड डिलीवरी असिस्टेंट हूं, आपके ${order(v)} ऑर्डर के बारे में संदेश कर रहा हूं।`, (v) => `நான் Dellivery இன் தானியங்கி டெலிவரி உதவியாளர், உங்கள் ${order(v)} ஆர்டர் பற்றிச் செய்தி அனுப்புகிறேன்.`),
  about_item: t((v) => `This is your ${v.brand} order${v.item ? `: ${v.item}` : ''}.`, (v) => `Yeh aapka ${v.brand} ka order hai${v.item ? `: ${v.item}` : ''}.`, (v) => `यह आपका ${v.brand} का ऑर्डर है${v.item ? `: ${v.item}` : ''}।`, (v) => `இது உங்கள் ${v.brand} ஆர்டர்${v.item ? `: ${v.item}` : ''}.`),
  about_amount: t((v) => `The amount to pay is ₹${v.amount}.`, (v) => `Aapko ₹${v.amount} dena hai.`, (v) => `आपको ₹${v.amount} देने हैं।`, (v) => `செலுத்த வேண்டிய தொகை ₹${v.amount}.`),
  about_status: t(() => 'Your parcel is with us and waiting for a new delivery time.', () => 'Aapka parcel hamare paas hai, naye delivery time ka intezaar hai.', () => 'आपका पार्सल हमारे पास है और नए डिलीवरी समय का इंतज़ार है।', () => 'உங்கள் பார்சல் எங்களிடம் உள்ளது, புதிய டெலிவரி நேரத்திற்காகக் காத்திருக்கிறது.'),
  booked_note: t((v) => `Your delivery is booked for ${when(v, 'en')}.`, (v) => `Aapki delivery ${when(v, 'hinglish')} ke liye book hai.`, (v) => `आपकी डिलीवरी ${when(v, 'hi')} के लिए बुक है।`, (v) => `உங்கள் டெலிவரி ${when(v, 'ta')} பதிவாகியுள்ளது.`),
  returned_note: t(() => 'This order is already going back to the seller.', () => 'Yeh order pehle se seller ko wapas ja raha hai.', () => 'यह ऑर्डर पहले से विक्रेता को वापस जा रहा है।', () => 'இந்த ஆர்டர் ஏற்கனவே விற்பனையாளருக்குத் திரும்பிக்கொண்டிருக்கிறது.'),
  welcome: t(() => "You're welcome.", () => 'Dhanyavaad.', () => 'धन्यवाद।', () => 'நன்றி.'),
  // --- keypad call: short sentences, because they are heard
  call_hello: t((v) => `Hello, this is Dellivery's automated call about your ${v.brand} order.`, (v) => `Namaste, yeh Dellivery ki automated call hai, aapke ${v.brand} order ke baare mein.`, (v) => `नमस्ते, यह Dellivery की ऑटोमेटेड कॉल है, आपके ${v.brand} ऑर्डर के बारे में।`, (v) => `வணக்கம், இது உங்கள் ${v.brand} ஆர்டர் பற்றிய Dellivery இன் தானியங்கி அழைப்பு.`),
  call_menu: t(() => 'We could not deliver it. For a new delivery, press 1. To return it, press 2. To talk to a person, press 3. To stop all messages, press 9.', () => 'Hum ise deliver nahi kar paye. Dobara delivery ke liye 1 dabayein. Wapas karne ke liye 2. Kisi vyakti se baat ke liye 3. Sabhi message band karne ke liye 9.', () => 'हम इसे डिलीवर नहीं कर पाए। दोबारा डिलीवरी के लिए 1 दबाएं। वापस करने के लिए 2। किसी व्यक्ति से बात के लिए 3। सभी संदेश बंद करने के लिए 9।', () => 'டெலிவரி செய்ய முடியவில்லை. மீண்டும் டெலிவரிக்கு 1 அழுத்தவும். திருப்பி அனுப்ப 2. ஒருவருடன் பேச 3. எல்லா செய்திகளையும் நிறுத்த 9.'),
  call_day: t(() => 'Which day should we come?', () => 'Kis din aayein?', () => 'किस दिन आएं?', () => 'எந்த நாள் வரலாம்?'),
  call_slot: t(() => 'What time of day?', () => 'Kis time aayein?', () => 'किस समय आएं?', () => 'எந்த நேரம் வரலாம்?'),
  call_type_address: t(() => 'Please also type your full address in this chat.', () => 'Kripya apna pura address is chat mein likh dein.', () => 'कृपया अपना पूरा पता इस चैट में लिख दें।', () => 'உங்கள் முழு முகவரியை இந்த சாட்டில் எழுதவும்.'),
  call_bye: t(() => 'Goodbye.', () => 'Namaste.', () => 'नमस्ते।', () => 'நன்றி, வணக்கம்.'),
  call_opt_deliver: t(() => 'New delivery', () => 'Dobara delivery', () => 'दोबारा डिलीवरी', () => 'மீண்டும் டெலிவரி'),
  call_opt_return: t(() => 'Return the order', () => 'Order wapas karein', () => 'ऑर्डर वापस करें', () => 'ஆர்டரைத் திருப்பி அனுப்பு'),
  call_opt_person: t(() => 'Talk to a person', () => 'Kisi se baat karein', () => 'किसी से बात करें', () => 'ஒருவருடன் பேச'),
  call_opt_stop: t(() => 'Stop all messages', () => 'Message band karein', () => 'संदेश बंद करें', () => 'செய்திகளை நிறுத்து'),
  call_opt_yes: t(() => 'Yes, correct', () => 'Haan, sahi hai', () => 'हाँ, सही है', () => 'ஆம், சரி'),
  call_opt_change: t(() => 'Change it', () => 'Badlein', () => 'बदलें', () => 'மாற்று'),
  reminder: t((v) => `A quick reminder about your ${order(v)} order.`, (v) => `Aapke ${order(v)} order ke baare mein ek reminder.`, (v) => `आपके ${order(v)} ऑर्डर के बारे में एक रिमाइंडर।`, (v) => `உங்கள் ${order(v)} ஆர்டர் பற்றிய நினைவூட்டல்.`),
} satisfies Record<string, T>;

export type Key = keyof typeof TEMPLATES;
export const say = (key: Key, lang: Lang, v: Vars): string => TEMPLATES[key][lang](v);
