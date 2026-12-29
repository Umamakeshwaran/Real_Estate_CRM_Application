import type { Ctx } from './dialogue.ts';

/** What a client's words can be, besides an answer. A small language model picks one of these. It never writes the reply. */
export const TOPICS = ['location', 'price', 'size', 'availability', 'rera', 'other_question', 'unrelated', 'stop'] as const;
export type Topic = (typeof TOPICS)[number];

// A bare place name is easily mistaken for "where is it?", and a loan or discount for a price.
const WHERE = /\b(?:where|which (?:road|street|side|place)|address|maps?|location|directions?|landmark|how far|how (?:do|can) (?:i|we) (?:get|reach))\b|எங்க|எந்த (?:இட|ரோட|தெரு|பக்க|ஏரியா)|அட்ரஸ்|முகவரி|லொகேஷன்|மேப்|வழி|எவ்வளவு தூர|कहाँ|कहां|किधर|पता|लोकेशन|नक्शा/i;
const MONEY_HELP = /\b(?:emi|loans?|discounts?|offers?|reduce|negotia\w*|down ?payment)\b|இஎம்ஐ|ஈஎம்ஐ|குறை|தள்ளுபடி|லோவ?ன்|கடன்|ஆஃபர்|छूट|लोन|कम कर|ईएमआई/i;
/** Corrects the model's label. Undefined means the words are an ordinary answer. */
export function settle(topic: Topic, text: string): Topic | undefined {
  if (topic === 'location' && !WHERE.test(text)) return undefined;
  return !['rera', 'unrelated', 'stop'].includes(topic) && MONEY_HELP.test(text) ? 'other_question' : topic;
}

type L = 'en' | 'hi' | 'ta';

const money = (n: number, l: L) => {
  const crore = n >= 1e7, v = +(n / (crore ? 1e7 : 1e5)).toFixed(2);
  return `${v} ${{ en: crore ? 'crore' : 'lakh', hi: crore ? 'करोड़' : 'लाख', ta: crore ? 'கோடி' : 'லட்சம்' }[l]} ${{ en: 'rupees', hi: 'रुपये', ta: 'ரூபாய்' }[l]}`;
};
const ADVISOR = { en: 'I do not have that detail with me. Your advisor will call you with the answer.', hi: 'यह जानकारी अभी मेरे पास नहीं है। आपके सलाहकार आपको कॉल करके बताएँगे।', ta: 'அந்த விவரம் இப்போது என்னிடம் இல்லை. உங்கள் ஆலோசகர் அழைத்துச் சொல்வார்.' };

/** The answer, in fixed words around facts from the CRM. `open` means a person still has to follow up. */
export function answer(ctx: Ctx, topic: Topic, l: L): { text: string; open: boolean } {
  const p = ctx.project, known = (en: string, hi: string, ta: string, open = false) => ({ text: { en, hi, ta }[l], open });
  if (p && topic === 'location') return known(
    `${p.name} is in ${p.locality}, ${p.city}. Your advisor will send you the exact location.`,
    `${p.name}, ${p.city} के ${p.locality} में है। आपके सलाहकार सही लोकेशन भेज देंगे।`,
    `${p.name}, ${p.city}, ${p.locality} பகுதியில் உள்ளது. சரியான இடத்தை உங்கள் ஆலோசகர் அனுப்புவார்.`, true);
  if (p && !p.available && ['price', 'size', 'availability'].includes(topic)) return known(
    `Nothing is available at ${p.name} right now. Your advisor will tell you about other options.`,
    `${p.name} में अभी कुछ उपलब्ध नहीं है। आपके सलाहकार दूसरे विकल्प बताएँगे।`,
    `${p.name} திட்டத்தில் இப்போது எதுவும் இல்லை. வேறு வாய்ப்புகளை உங்கள் ஆலோசகர் சொல்வார்.`, true);
  if (p?.from_price && topic === 'price') return known(
    `Prices at ${p.name} start from ${money(p.from_price, l)}. Taxes and other charges are extra.`,
    `${p.name} में कीमत ${money(p.from_price, l)} से शुरू है। टैक्स और दूसरे शुल्क अलग हैं।`,
    `${p.name} திட்டத்தில் விலை ${money(p.from_price, l)} முதல் தொடங்குகிறது. வரிகளும் மற்ற கட்டணங்களும் தனி.`);
  if (p?.min_sqft && p.max_sqft && topic === 'size') {
    const a = Math.round(p.min_sqft), b = Math.round(p.max_sqft), same = a === b;
    return known(`${p.name} has ${same ? a : `${a} to ${b}`} square feet available.`, `${p.name} में ${same ? a : `${a} से ${b}`} वर्ग फुट उपलब्ध है।`, `${p.name} திட்டத்தில் ${same ? a : `${a} முதல் ${b}`} சதுர அடி வரை உள்ளது.`);
  }
  // No "yes" here: a misheard question about something else must not sound agreed to.
  if (p && topic === 'availability') return known(`${p.name} has ${p.available} available right now.`, `${p.name} में अभी ${p.available} उपलब्ध हैं।`, `${p.name} திட்டத்தில் இப்போது ${p.available} உள்ளன.`);
  if (p?.rera_no && p.rera_valid && topic === 'rera') return known(`${p.name} is registered with RERA. The number is ${p.rera_no}.`, `${p.name} रेरा में पंजीकृत है। नंबर ${p.rera_no} है।`, `${p.name} ரேரா பதிவு பெற்றது. பதிவு எண் ${p.rera_no}.`);
  return { text: ADVISOR[l], open: true };
}
