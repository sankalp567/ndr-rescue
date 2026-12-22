import { expect, test } from 'vitest';
import { readRules } from '../src/agent/rules.ts';

/** Legal's rule: someone who asks us to stop is never messaged again. Missing one is worse than any booking mistake. */
export const STOP = [
  'STOP', 'Stop!!', 'stop it', 'pls stop', 'STOP STOP STOP', 'stop msging', 'stop these messages', 'stop sending this', 'stop contacting me', 'stop bothering me with messages', 'no more messages', 'no more texts please', "don't text me", 'do not message me again', "don't ever contact me again", 'never message me', 'unsubscribe', 'opt out', 'opt me out', 'take me off your list', 'remove me from this list', 'remove my number', 'delete my number from your system', 'block me from your messages', "I don't want to receive these messages", "I don't want any messages from you", 'leave me alone', 'quit messaging me', 'please cease all messages',
  'message mat karo', 'msg mat bhejo', 'mujhe message mat karna', 'message band karo', 'ye msg bhejna band karo', 'dobara msg mat karna', 'mera number hata do', 'mera number delete karo', 'mujhe message nahi chahiye', 'aage se contact mat karna',
  'स्टॉप', 'मैसेज बंद करो', 'मुझे मैसेज मत करो', 'मेरा नंबर हटा दो', 'मुझे मैसेज नहीं चाहिए', 'संपर्क मत करना',
  'ஸ்டாப்', 'மெசேஜ் அனுப்பாதீங்க', 'மெசேஜ் வேண்டாம்', 'என் நம்பரை நீக்குங்க', 'இனி தொடர்பு கொள்ளாதீங்க',
];
const NOT_STOP = [
  'stop wasting my time', 'stop this nonsense', 'stop the delivery', 'stop my order', "don't stop the delivery", 'the stop is near my house', 'near bus stop, 400021', 'my number has changed', 'I did not get any message from the courier', 'you never messaged me before coming', 'send me a message before you come', 'message me tomorrow', 'why so many messages', 'call me before coming', "don't call, just deliver tomorrow", 'take it back', 'remove this item and send again', 'delete the order',
  'message kar dena aane se pehle', 'koi message nahi aaya', 'mera number galat hai', 'order band karo', 'kal mat aana', 'मैसेज नहीं आया', 'आने से पहले मैसेज करना', 'மெசேஜ் வரவில்லை', 'நாளை வேண்டாம்', 'தொல்லை செய்யாதீர்கள்',
];
test.each(STOP)('opts out: %s', (s) => expect([...readRules(s).intents]).toEqual(['opt_out']));
test.each(NOT_STOP)('does not opt out: %s', (s) => expect(readRules(s).intents.has('opt_out')).toBe(false));
