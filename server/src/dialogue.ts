import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { Purpose } from './compliance.ts';
import { english } from './loanwords.ts';
import { digits } from './numbers.ts';
import { answer, settle, type Topic } from './questions.ts';
import { mentionsTime, parseWhen } from './when.ts';

export const LANGUAGES: Record<string, { name: string; scripted: boolean }> = {
  en: { name: 'English', scripted: true }, hi: { name: 'हिन्दी', scripted: true }, ta: { name: 'தமிழ்', scripted: true },
  te: { name: 'తెలుగు', scripted: false }, kn: { name: 'ಕನ್ನಡ', scripted: false }, ml: { name: 'മലയാളം', scripted: false },
  mr: { name: 'मराठी', scripted: false }, bn: { name: 'বাংলা', scripted: false }, gu: { name: 'ગુજરાતી', scripted: false },
};
export const aiReady = () => !!process.env.ANTHROPIC_API_KEY;

export interface Ctx {
  company: string; clientName: string; purpose: Purpose; language: string;
  project: null | { name: string; locality: string; city: string; kind: string; rera_no: string | null; available: number; from_price: number | null; min_sqft?: number | null; max_sqft?: number | null; rera_valid?: boolean };
  appointment: string | null;
}
export interface State {
  step: number; interest?: 'hot' | 'warm' | 'cold'; property_type?: string; location?: string; budget_max?: number; timeline?: string;
  visit_preference?: string; visit_confirmed?: boolean; feedback?: string; opted_out?: boolean; wants_human?: boolean; callback?: boolean; not_interested?: boolean;
  /** ISO times. visit_at counts only once the client has agreed to it. */
  visit_at?: string; visit_agreed?: boolean; callback_at?: string;
  /** The client wants a visit but has not named a day or time. */
  visit_wanted?: boolean;
  /** The property question has been asked a second time. */
  asked_again?: boolean;
  /** Questions a person still has to answer, in the client's words. */
  questions?: string[];
  /** The client has already said one thing that had nothing to do with the question. */
  wandered?: boolean;
  /** The client has just been asked whether the calls should stop. */
  maybe_stop?: boolean;
  /** Set by the voice server when it could not finish the conversation. */
  gave_up?: 'not_understood' | 'technical';
}
export interface Turn { speaker: 'assistant' | 'client'; text: string }
export interface Reply { text: string; state: State; end: boolean }

type L = 'en' | 'hi' | 'ta';
const lang = (l: string): L => (l === 'hi' || l === 'ta' ? l : 'en');

const T = {
  greet: {
    en: (c: Ctx, how: string) => `Hello ${c.clientName}, I am an automated assistant calling from ${c.company}. You agreed to receive this call. ${how} Is this a good time?`,
    hi: (c: Ctx, how: string) => `नमस्ते ${c.clientName} जी, मैं ${c.company} की ओर से एक स्वचालित सहायक बोल रही हूँ। आपने इस कॉल के लिए सहमति दी थी। ${how} क्या अभी बात कर सकते हैं?`,
    ta: (c: Ctx, how: string) => `வணக்கம் ${c.clientName}, நான் ${c.company} நிறுவனத்தின் தானியங்கி உதவியாளர் பேசுகிறேன். இந்த அழைப்பிற்கு நீங்கள் சம்மதம் தெரிவித்திருந்தீர்கள். ${how} இப்போது பேசலாமா?`,
  },
  type: { en: 'Are you looking for a plot, an apartment, a villa or a commercial space, and in which area?', hi: 'आप प्लॉट, फ्लैट, विला या दुकान में से क्या देख रहे हैं, और किस इलाके में?', ta: 'நீங்கள் மனை, அடுக்குமாடி வீடு, வில்லா அல்லது வணிக இடம், எதைத் தேடுகிறீர்கள்? எந்தப் பகுதியில்?' },
  typeAgain: { en: 'Which one would you like: a plot, an apartment, a villa or a shop? And in which area?', hi: 'प्लॉट, फ्लैट, विला या दुकान, इनमें से क्या चाहिए? और किस इलाके में?', ta: 'மனை, அடுக்குமாடி வீடு, வில்லா, கடை, இதில் எது வேண்டும்? எந்தப் பகுதியில்?' },
  stopCheck: { en: 'Should we stop calling you? Please say yes or no.', hi: 'क्या हम आपको कॉल करना बंद कर दें? कृपया हाँ या नहीं कहें।', ta: 'இனி உங்களை அழைக்க வேண்டாமா? ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.' },
  unrelated: { en: 'Sorry, I did not follow that.', hi: 'माफ़ कीजिए, मैं यह समझ नहीं पाई।', ta: 'மன்னிக்கவும், அது எனக்குப் புரியவில்லை.' },
  budget: { en: 'What is the most you would like to spend, in lakhs or crores?', hi: 'आपका अधिकतम बजट कितने लाख या करोड़ है?', ta: 'உங்கள் அதிகபட்ச பட்ஜெட் எத்தனை லட்சம் அல்லது கோடி?' },
  budgetAgain: { en: 'Sorry, I missed the amount. For example, "60 lakhs". You can also say "skip".', hi: 'माफ़ कीजिए, राशि समझ नहीं आई। जैसे "60 लाख"। आप "छोड़ो" भी कह सकते हैं।', ta: 'மன்னிக்கவும், தொகை புரியவில்லை. உதாரணமாக "60 லட்சம்". "வேண்டாம்" என்றும் சொல்லலாம்.' },
  visit: { en: 'Would you like to visit the site? If yes, tell me a day and time that suits you.', hi: 'क्या आप साइट देखने आना चाहेंगे? अगर हाँ, तो कौन सा दिन और समय ठीक रहेगा?', ta: 'இடத்தை நேரில் பார்க்க விரும்புகிறீர்களா? ஆம் எனில், எந்த நாள், எந்த நேரம் வசதியாக இருக்கும்?' },
  whenAgain: { en: 'Which day and time suits you? For example, "Saturday at 10 in the morning".', hi: 'कौन सा दिन और कितने बजे ठीक रहेगा? जैसे "शनिवार सुबह 10 बजे"।', ta: 'எந்த நாள், எத்தனை மணிக்கு வசதியாக இருக்கும்? உதாரணமாக "சனிக்கிழமை காலை 10 மணி".' },
  visitNoted: { en: 'Thank you. I have noted that, and your advisor will confirm the visit with you. Goodbye.', hi: 'धन्यवाद। मैंने लिख लिया है, आपके सलाहकार विज़िट की पुष्टि करेंगे। नमस्ते।', ta: 'நன்றி. குறித்துக்கொண்டேன், உங்கள் ஆலோசகர் வருகையை உறுதிசெய்வார். வணக்கம்.' },
  visitCheck: { en: (_: Ctx, at: string) => `So that is ${at}. Shall I book the visit?`, hi: (_: Ctx, at: string) => `तो ${at}। क्या मैं विज़िट बुक कर दूँ?`, ta: (_: Ctx, at: string) => `${at}. இந்த நேரத்தை உறுதி செய்யலாமா?` },
  visitBooked: { en: 'Your visit is booked. Your advisor will meet you there. Goodbye.', hi: 'आपकी विज़िट बुक हो गई है। आपके सलाहकार वहीं मिलेंगे। नमस्ते।', ta: 'உங்கள் வருகை பதிவு செய்யப்பட்டது. ஆலோசகர் உங்களை அங்கே சந்திப்பார். வணக்கம்.' },
  noVisit: { en: 'No problem. Your advisor will share details that match your needs. Goodbye.', hi: 'कोई बात नहीं। आपके सलाहकार आपकी ज़रूरत के अनुसार जानकारी भेजेंगे। नमस्ते।', ta: 'பரவாயில்லை. உங்கள் தேவைக்கு ஏற்ற விவரங்களை ஆலோசகர் அனுப்புவார். வணக்கம்.' },
  confirm: { en: (c: Ctx) => `Your site visit${c.project ? ` to ${c.project.name}` : ''} is on ${c.appointment ?? 'the agreed date'}. Will you be able to come?`, hi: (c: Ctx) => `आपकी साइट विज़िट${c.project ? ` (${c.project.name})` : ''} ${c.appointment ?? 'तय समय'} पर है। क्या आप आ पाएँगे?`, ta: (c: Ctx) => `உங்கள் இட வருகை${c.project ? ` (${c.project.name})` : ''} ${c.appointment ?? 'குறித்த நேரத்தில்'} உள்ளது. உங்களால் வர முடியுமா?` },
  confirmed: { en: 'Wonderful, your visit is confirmed. See you there. Goodbye.', hi: 'बहुत बढ़िया, आपकी विज़िट पक्की है। वहीं मिलते हैं। नमस्ते।', ta: 'நல்லது, உங்கள் வருகை உறுதியானது. அங்கே சந்திப்போம். வணக்கம்.' },
  resched: { en: 'Understood. Which day and time would suit you better?', hi: 'ठीक है। कौन सा दिन और समय बेहतर रहेगा?', ta: 'சரி. வேறு எந்த நாள், நேரம் வசதியாக இருக்கும்?' },
  feedback: { en: 'Thank you for visiting us. How was your visit, and is there anything holding you back?', hi: 'हमारे यहाँ आने के लिए धन्यवाद। आपका अनुभव कैसा रहा, और क्या कोई चिंता है?', ta: 'எங்களை வந்து பார்த்ததற்கு நன்றி. உங்கள் அனுபவம் எப்படி இருந்தது? ஏதேனும் தயக்கம் உள்ளதா?' },
  thanks: { en: 'Thank you, I have passed this to your advisor. Goodbye.', hi: 'धन्यवाद, मैंने यह आपके सलाहकार को बता दिया है। नमस्ते।', ta: 'நன்றி, இதை உங்கள் ஆலோசகரிடம் தெரிவித்துவிட்டேன். வணக்கம்.' },
  optout: { en: 'Understood. You will not receive any more calls from us. Goodbye.', hi: 'समझ गई। अब हम आपको कॉल नहीं करेंगे। नमस्ते।', ta: 'புரிந்தது. இனி எங்களிடமிருந்து அழைப்பு வராது. வணக்கம்.' },
  human: { en: 'Of course. A person from our team will call you back shortly. Goodbye.', hi: 'ज़रूर। हमारी टीम से कोई व्यक्ति आपको जल्द कॉल करेगा। नमस्ते।', ta: 'கண்டிப்பாக. எங்கள் குழுவிலிருந்து ஒருவர் விரைவில் உங்களை அழைப்பார். வணக்கம்.' },
  busy: { en: 'No problem, we will call at a better time. Goodbye.', hi: 'कोई बात नहीं, हम बाद में कॉल करेंगे। नमस्ते।', ta: 'பரவாயில்லை, பிறகு அழைக்கிறோம். வணக்கம்.' },
  lost: { en: 'Thank you for telling me. I will let your advisor know. Goodbye.', hi: 'बताने के लिए धन्यवाद। मैं आपके सलाहकार को बता दूँगी। नमस्ते।', ta: 'தெரிவித்ததற்கு நன்றி. உங்கள் ஆலோசகரிடம் சொல்கிறேன். வணக்கம்.' },
};

// Opt-out and human requests are matched here for every engine, so a model can never miss or override them.
const OPT_OUT = /(?<!बस )स्टॉप|(?<!\b(?:bus|metro|tram|full) |(?:பஸ்|பாஸ்|பேருந்து) )\bstop\b|do ?n.?t call|do not call|never call|unsubscribe|remove (me|my number)|opt.?out|बंद कर|कॉल मत|फ़?ोन मत|फोन मत|मत कर|நிறுத்து(?!ம)|நிறுத்தவும்|அழைக்க வேண்டாம்|அழைக்காதீ|கூப்பிட வேண்டாம்|(?:அழைக்க|கூப்பிட) வேணாம்|(?:அழைக்கா|கூப்பிடா)த[ீிே]|(?:கால்|போன்|ஃபோன்|call|phone|தொந்தரவு)\S*\s+(?:\S+\s+)?(?:பண்ணாத[ீிே]|செய்யாத[ீிே]|(?:பண்ண|செய்ய) (?:வேண்டாம்|வேணாம்))|(?:कॉल|फ़?ोन) (?:न|ना|नहीं) (?:करें|करो|करना|करिए|कीजिए)|(?:కాల్|ఫోన్) చేయ(?:కండి|వద్దు|ొద్దు)|ఆపండి|(?:ಕರೆ|ಕಾಲ್|ಫೋನ್) ಮಾಡಬೇಡಿ|ನಿಲ್ಲಿಸಿ|വിളിക്ക(?:രുത്|ണ്ട|േണ്ട)|നിർത്തൂ|നിർത്തുക|(?:कॉल|फोन) करू नका|(?:কল|ফোন) করবেন না|বন্ধ করুন|(?:કોલ|કૉલ|ફોન) (?:ન કરો|ના કરો|કરશો નહીં)|બંધ કરો/i;
// What the Tamil speech model writes when a stop request is not heard clearly. The client is asked, and only a clear "no" goes on with the call.
// The same words are let through by voice-server/answers.py.
const MAYBE_STOP = /(?:கால்|கல்|போன்|ஃபோன்|அழைப்பு)\S*\s+(?:\S+\s+)?(?:வேண்டாம்|வேணாம்)|(?:பிட|பெட்)\S*\s+(?:அது\s+)?எங்க|(?:அழைக்க|கூப்பிட|கூப்ப)\s*(?:வே(?!ண்டும்|ணும்)|ம்(?![\u0b80-\u0bff]))|அழைக்காத|அழைக்காது|கூப்பிடாத|கூப்பிட(?:ும்)? அது|பண்ணாத|[இநி]+[ரற]ுத்து|ரத்துங்க|ரஸ்ட|^\s*ஸ்ட(?:ா|ார்|ார்ட்?|ப்)?(?:\s+பண்ணு\S*)?[\s.!]*$/;
const GO_ON = /^(?:no|nope|nah|continue|go on|नहीं|जी नहीं|இல்ல|பேசலாம்|பேசுங்க|தொடர)/i;
const HUMAN = /\b(agent|human|real person|person|representative|executive|manager)\b|एजेंट|व्यक्ति से|इंसान|आदमी से|ஏஜென்ட|ஏஜெண்ட|நபரிடம்|மனிதரிடம்|ஆ(?:ள்|ளு|ளுங்க) ?கிட்ட|யாராவது\S* (?:ஒருத்தர் ?)?கிட்ட|யார்கிட்டயாவது|ஆலோசகரிடம் பேச|ఏజెంట|మనిషితో|ಏಜೆಂಟ|ವ್ಯಕ್ತಿಯೊಂದಿಗೆ|ഏജന്റ|വ്യക്തിയോട്|माणसाशी|এজেন্ট|মানুষের (?:সঙ্গে|সাথে)|એજન્ટ|માણસ સાથે/i;
const NOT_INT = /not interested|no longer (interested|looking)|already bought|रुचि नहीं|इंटरेस्ट नहीं|नहीं चाहिए|ஆர்வம் இல்லை|விருப்பம் இல்லை|தேவையில்லை/i;
const BUSY = /அப்புறம்|மீட்டிங்|வண்டி ஓட்ட|\bbusy\b|call (me )?(back )?later|not (now|a good time)|driving|in a meeting|बाद में|व्यस्त|अभी नहीं|பிறகு|பிஸி|இப்போது முடியாது|இப்போ முடியாது/i;
const NO = /^(no|nope|nah|not really|नहीं|जी नहीं|ना|இல்லை|வேண்டாம்|முடியாது)(?![\p{L}\p{M}])|\bcan.?t\b|\bcannot\b|नहीं आ|வர முடியாது/iu;
// A visit is booked only on a clear yes.
const YES = /^(?:yes|yeah|yep|ok|okay|sure|correct|right|fine|perfect|please do|book it|ஆமா|ஆம்|சரி|ஓகே|உறுதி|हाँ|हां|जी|ठीक|सही|ओके|बिल्कुल)(?![a-z])/i;
// An answer that is only "yes" says nothing when the question was which, where or when.
const ONLY_YES = /^(?:(?:yes|yeah|yep|ok|okay|sure|please|correct|right|fine|h?mm+|ஆமா(?:ம்|ங்க)?|ஆம்|சரி(?:ங்க)?|ஓகே|ம்+|हाँ|हां|जी|ठीक|है|ओके|बिल्कुल)[\s.,!।]*)+$/iu;
/** "Hello?", or a greeting and one more word such as a name. It answers nothing, so the question is asked again. */
const GREETING = /^(?:hello+|hi|hey|good (?:morning|afternoon|evening)|ஹலோ|ஹாய்|வணக்கம்|हैलो|हेलो|नमस्ते|नमस्कार)(?![\p{L}\p{M}])[\s.,!?।]*/iu;
function onlyGreets(text: string) {
  let rest = text.trim(), n = 0;
  while (GREETING.test(rest)) { rest = rest.replace(GREETING, ''); n++; }
  return n > 0 && rest.split(/\s+/).length < 2 && !YES.test(rest) && !NO.test(rest) && !parseType(rest) && !parseBudget(rest);
}
const SKIP = /\bskip\b|छोड़|வேண்டாம்|not sure|don.?t know|पता नहीं|தெரியாது/i;

/** "60 lakhs", "seventy lakhs", "सवा करोड़", "50 to 60 லட்சம்" -> rupees (upper figure). */
export function parseBudget(s: string): number | undefined {
  const t = digits(s);
  const vals = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(crores?|cr\b|करोड|கோடி|lakhs?|lacs?|लाख|லட்ச|இலட்ச|l\b)?/g)]
    .map((m) => ({ n: +m[1], u: m[2] ?? '', from: m.index, to: m.index + m[0].length }));
  const unit = [...vals].reverse().find((v) => v.u)?.u;
  const crore = (u: string) => /^c|कर|கோ/.test(u);
  const rupees = vals.map((v, i) => {
    const u = v.u || unit || '', prev = vals[i - 1];
    if (!u) return v.n >= 100_000 ? v.n : 0;
    // "one crore twenty lakhs" is one amount; "1 crore or 80 lakhs" is two.
    const joined = prev && crore(prev.u) && v.u && !crore(v.u) && v.n < 100 && /^(?:யே|யும்)?\s*(?:and|और)?\s*$/.test(t.slice(prev.to, v.from));
    return v.n * (crore(u) ? 1e7 : 1e5) + (joined ? prev.n * 1e7 : 0);
  }).filter(Boolean);
  return rupees.length ? Math.round(Math.max(...rupees)) : undefined;
}
export function parseType(s: string): string | undefined {
  s = english(s);
  if (/\b(plots?|land|site)\b|प्लॉट|ज़मीन|जमीन|மனை|நிலம்|பிளாட்/i.test(s)) return 'plots';
  if (/apartment|\bflats?\b|\bbhk\b|फ्लैट|फ़्लैट|அடுக்கு|அபார்ட்/i.test(s)) return 'apartments';
  if (/villa|independent house|विला|வில்லா|தனி வீடு/i.test(s)) return 'villas';
  if (/commercial|shop|office|दुकान|ऑफिस|வணிக|கடை|அலுவலக/i.test(s)) return 'commercial';
}

export function globalIntent(text: string, state: State, language: string): Reply | null {
  const l = lang(language);
  text = english(text);
  if (OPT_OUT.test(text)) return { text: T.optout[l], state: { ...state, opted_out: true }, end: true };
  if (HUMAN.test(text)) return { text: T.human[l], state: { ...state, wants_human: true }, end: true };
  return null;
}
/** How to stop the calls. On a line with keys, pressing 9 comes first, because it does not depend on being heard correctly. */
const HOW = {
  words: { en: 'Say "stop" at any time and we will not call again, or "agent" to speak to a person.', hi: 'कॉल बंद करवाने के लिए "बंद करो" कहें, या किसी व्यक्ति से बात करने के लिए "एजेंट" कहें।', ta: 'அழைப்புகளை நிறுத்த "நிறுத்து" என்றும், நபரிடம் பேச "ஏஜென்ட்" என்றும் சொல்லுங்கள்.' },
  keys: { en: 'Press 9 or say "stop" at any time and we will not call again. Say "agent" to speak to a person.', hi: 'कॉल बंद करवाने के लिए कभी भी नौ दबाएँ या "बंद करो" कहें। किसी व्यक्ति से बात करने के लिए "एजेंट" कहें।', ta: 'அழைப்புகளை நிறுத்த எப்போது வேண்டுமானாலும் ஒன்பதை அழுத்துங்கள், அல்லது "நிறுத்து" என்று சொல்லுங்கள். நபரிடம் பேச "ஏஜென்ட்" என்று சொல்லுங்கள்.' },
};
export const greeting = (ctx: Ctx, keypad = false) => T.greet[lang(ctx.language)](ctx, HOW[keypad ? 'keys' : 'words'][lang(ctx.language)]);
export const stopped = (language: string) => T.optout[lang(language)];

/** A date and time as people say it: "शनिवार, 2 जनवरी सुबह 10:30 बजे", not "10:30 AM". */
export function spokenTime(iso: string, language: string) {
  const l = lang(language), at = new Date(iso), ist = new Date(+at + 330 * 60_000), h = ist.getUTCHours(), part = h < 12 ? 0 : h < 16 ? 1 : 2;
  const day = new Intl.DateTimeFormat(`${l}-IN`, { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' }).format(at);
  const time = `${h % 12 || 12}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
  if (l === 'hi') return `${day} ${['सुबह', 'दोपहर', 'शाम'][part]} ${time} बजे`;
  if (l === 'ta') return `${day} ${['காலை', 'மதியம்', 'மாலை'][part]} ${time} மணி`;
  return `${day} at ${time} ${h < 12 ? 'am' : 'pm'}`;
}

/** What the assistant asked last, so it can ask it again. */
function asked(ctx: Ctx, s: State): keyof typeof T {
  if (ctx.purpose === 'feedback') return 'feedback';
  if (ctx.purpose === 'visit_confirm') return s.step < 2 ? 'confirm' : s.step === 2 ? 'resched' : 'whenAgain';
  return (['type', 'type', 'budget', 'budgetAgain', 'visit', 'visitCheck', 'whenAgain'] as const)[s.step] ?? 'visit';
}
const say = (ctx: Ctx, s: State, key: keyof typeof T) => { const l = lang(ctx.language), t = T[key][l]; return typeof t === 'function' ? t(ctx, s.visit_at ? spokenTime(s.visit_at, l) : '') : t; };

/** Checks an unclear stop request with the client. */
function stopCheck(ctx: Ctx, prev: State, text: string): Reply | null {
  const s: State = { ...prev, maybe_stop: false }, l = lang(ctx.language);
  if (prev.maybe_stop) {
    if (!GO_ON.test(text.trim())) return { text: T.optout[l], state: { ...s, opted_out: true }, end: true };
    s.step = Math.max(1, s.step);
    return { text: say(ctx, s, asked(ctx, s)), state: s, end: false };
  }
  return MAYBE_STOP.test(text) ? checkStop(ctx, prev) : null;
}
const checkStop = (ctx: Ctx, s: State): Reply => ({ text: T.stopCheck[lang(ctx.language)], state: { ...s, maybe_stop: true }, end: false });

/** True when the words plainly answer the question. Anything the client says in answer to "which area" can be a place name, so that one never is. */
function plainAnswer(ctx: Ctx, s: State, text: string) {
  const t = text.trim();
  if (globalIntent(text, s, ctx.language) || stopCheck(ctx, s, text) || NOT_INT.test(text) || ONLY_YES.test(t)) return true;
  if (s.step === 0) return BUSY.test(text) || NO.test(t) || (YES.test(t) && !t.includes('?') && t.split(/\s+/).length < 6);
  if (ctx.purpose === 'visit_confirm') return mentionsTime(text) || (NO.test(t) && t.split(/\s+/).length < 4);
  if (s.step === 1) return false;
  if (s.step < 4) return !!parseBudget(text) || SKIP.test(text);
  return mentionsTime(text) || (NO.test(t) && t.split(/\s+/).length < 4);
}
/** The question to show the language model, or null when the rules need no help. Feedback is taken as it comes. */
export function needsLabel(ctx: Ctx, s: State, said: string): string | null {
  return ctx.purpose === 'feedback' || aiReady() || (s.step > 0 && onlyGreets(english(said))) || plainAnswer(ctx, s, english(said)) ? null : s.step === 0 ? 'Is this a good time to talk?' : say({ ...ctx, language: 'en' }, s, asked(ctx, s));
}

function sideStep(ctx: Ctx, prev: State, said: string, label: Topic): Reply | null {
  const s: State = { ...prev }, text = english(said), topic = settle(label, text);
  if (!topic || ctx.purpose === 'feedback' || plainAnswer(ctx, s, text)) return null;
  if (topic !== 'unrelated') {
    // Someone who wants a plot is not quoted the price of a flat.
    const fits = !s.property_type || s.property_type === ctx.project?.kind;
    const a = answer(fits ? ctx : { ...ctx, project: null }, topic, lang(ctx.language));
    if (a.open) s.questions = [...(s.questions ?? []), said.slice(0, 200)].slice(-5);
    if (s.step === 0) s.step = 1;
    return { text: `${a.text} ${say(ctx, s, asked(ctx, s))}`, state: s, end: false };
  }
  // The rules know better than a label when they recognise a property type.
  if (s.step === 0 || (ctx.purpose === 'requirements' && s.step === 1 && parseType(text))) return null;
  if (!s.wandered) { s.wandered = true; return { text: `${T.unrelated[lang(ctx.language)]} ${say(ctx, s, asked(ctx, s))}`, state: s, end: false }; }
  // Twice is enough. Move on without writing the words down as an answer.
  if (ctx.purpose === 'requirements' && s.step < 4) { s.step = s.step === 1 ? 2 : 4; s.wandered = false; return { text: say(ctx, s, asked(ctx, s)), state: s, end: false }; }
  s.gave_up = 'not_understood';
  return { text: say(ctx, s, 'human'), state: s, end: true };
}

export function scriptedReply(ctx: Ctx, prev: State, said: string, now = new Date(), topic?: Topic): Reply {
  const early = globalIntent(said, prev, ctx.language) ?? stopCheck(ctx, prev, english(said));
  if (early) return early;
  if (topic === 'stop') return checkStop(ctx, prev);
  if (prev.step > 0 && onlyGreets(english(said))) topic = 'unrelated';
  const aside = topic && sideStep(ctx, prev, said, topic);
  if (aside) return aside;
  const text = english(said); // the rules read this; the lead keeps the client's own words
  const l = lang(ctx.language), s: State = { ...prev };
  const go = (key: keyof typeof T, end: boolean): Reply => {
    const t = T[key][l]; return { text: typeof t === 'function' ? t(ctx, s.visit_at ? spokenTime(s.visit_at, l) : '') : t, state: s, end };
  };
  if (NOT_INT.test(text)) { s.not_interested = true; s.interest = 'cold'; return go('lost', true); }
  if (s.step === 0) {
    if (BUSY.test(text) || NO.test(text.trim())) { s.callback = true; s.callback_at = parseWhen(text, now)?.toISOString(); return go('busy', true); }
    s.step = 1;
    return go(ctx.purpose === 'visit_confirm' ? 'confirm' : ctx.purpose === 'feedback' ? 'feedback' : 'type', false);
  }
  if (ctx.purpose === 'feedback') { s.feedback = said; return go('thanks', true); }
  if (ctx.purpose === 'visit_confirm') {
    if (s.step === 1) {
      s.visit_confirmed = !NO.test(text.trim()) && !BUSY.test(text);
      if (s.visit_confirmed) { s.interest = 'hot'; return go('confirmed', true); }
      s.step = 2; return go('resched', false);
    }
    if (mentionsTime(text) || NO.test(text.trim())) s.visit_preference = said;
    else if (s.step === 2) { s.step = 3; return go('whenAgain', false); }
    return go('visitNoted', true);
  }
  switch (s.step) {
    case 1:
      if (ONLY_YES.test(text.trim())) {
        if (!s.asked_again) { s.asked_again = true; return go('typeAgain', false); }
        s.step = 2; return go('budget', false);
      }
      s.property_type = parseType(text); s.location = said; s.step = 2; return go('budget', false);
    case 2: case 3:
      s.budget_max = parseBudget(text);
      if (!s.budget_max && s.step === 2 && !SKIP.test(text)) { s.step = 3; return go('budgetAgain', false); }
      s.step = 4; return go('visit', false);
    case 5: {
      const other = parseWhen(text, now);
      if (other && other.toISOString() !== s.visit_at) { s.visit_at = other.toISOString(); s.visit_preference = said; return go('visitCheck', false); }
      if (YES.test(text.trim()) && !NO.test(text)) { s.visit_agreed = true; return go('visitBooked', true); }
      return go('visitNoted', true);
    }
    default:
      if (NO.test(text.trim())) { s.interest = s.visit_wanted ? 'warm' : s.interest ?? 'warm'; s.visit_wanted = false; return go('noVisit', true); }
      s.visit_wanted = true; s.interest = 'hot';
      if (mentionsTime(text)) s.visit_preference = said;
      else if (s.step === 4) { s.step = 6; return go('whenAgain', false); }
      s.visit_at = parseWhen(text, now)?.toISOString();
      if (s.visit_at) { s.step = 5; return go('visitCheck', false); }
      return go('visitNoted', true);
  }
}

const TurnSchema = z.object({
  reply: z.string(), end_call: z.boolean(),
  opted_out: z.boolean(), wants_human: z.boolean(), not_interested: z.boolean(), callback_later: z.boolean(),
  interest: z.enum(['hot', 'warm', 'cold', 'unknown']),
  property_type: z.enum(['plots', 'apartments', 'villas', 'commercial', 'unknown']),
  location: z.string(), budget_max_rupees: z.number(), timeline: z.string(),
  visit_preference: z.string(), visit_confirmed: z.enum(['yes', 'no', 'unknown']), feedback: z.string(),
});

const goals: Record<Purpose, string> = {
  requirements: 'Learn the property type, preferred area, budget and buying timeline, then ask whether they would like a site visit and when.',
  visit_confirm: 'Confirm whether they can attend the appointment. If not, ask which day and time suits them.',
  feedback: 'Ask how the site visit went and what concerns remain.',
};
let client: Anthropic | undefined;

async function claudeReply(ctx: Ctx, prev: State, turns: Turn[]): Promise<Reply> {
  client ??= new Anthropic();
  const facts = { company: ctx.company, client_first_name: ctx.clientName, project: ctx.project, appointment: ctx.appointment };
  const res = await client.beta.messages.parse({
    model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-6', max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(TurnSchema) },
    system: `You are the automated phone assistant of an Indian real estate company, speaking to a client who agreed to this call. The opening line, which said you are automated, has already been spoken.

Goal of this call: ${goals[ctx.purpose]}

Speak ${LANGUAGES[ctx.language]?.name ?? 'English'}, in everyday spoken style, following the client if they switch language. One or two short sentences per reply and one question at a time, because this is read aloud.

State only the facts below. You cannot offer discounts, promise availability, returns, loan approval or possession dates, or make a booking. For those, or any legal question, say the advisor will call back and set wants_human. If asked, confirm that you are automated. If the client asks for no more calls set opted_out, and if they ask for a person set wants_human; in both cases close the call.

In the data fields record only what the client actually said, across the whole call. Use "unknown", an empty string or 0 for anything not said. Set end_call when your reply is a goodbye.

Facts:
${JSON.stringify(facts)}`,
    // One user message holds the transcript, so the client's words stay data rather than instructions.
    messages: [{ role: 'user', content: `Transcript so far:\n${JSON.stringify(turns)}\n\nGive the assistant's next line.` }],
  }, { timeout: 12_000, maxRetries: 1 });
  if (res.stop_reason !== 'end_turn' || !res.parsed_output) throw new Error(`no usable reply: ${res.stop_reason}`);
  const o = res.parsed_output;
  const s: State = { ...prev, step: prev.step + 1 };
  if (o.interest !== 'unknown') s.interest = o.interest;
  if (o.property_type !== 'unknown') s.property_type = o.property_type;
  if (o.location) s.location = o.location;
  if (o.budget_max_rupees > 0) s.budget_max = Math.round(o.budget_max_rupees);
  if (o.timeline) s.timeline = o.timeline;
  if (o.visit_preference) s.visit_preference = o.visit_preference;
  if (o.visit_confirmed !== 'unknown') s.visit_confirmed = o.visit_confirmed === 'yes';
  if (o.feedback) s.feedback = o.feedback;
  s.opted_out ||= o.opted_out; s.wants_human ||= o.wants_human; s.not_interested ||= o.not_interested; s.callback ||= o.callback_later;
  return { text: o.reply, state: s, end: o.end_call || !!s.opted_out || turns.length > 30 };
}

export async function reply(ctx: Ctx, state: State, turns: Turn[], onError: (e: unknown) => void, topic?: Topic): Promise<Reply> {
  const text = turns[turns.length - 1].text;
  const fixed = globalIntent(text, state, ctx.language) ?? stopCheck(ctx, state, english(text));
  if (fixed) return fixed;
  if (aiReady() ) {
    try { return await claudeReply(ctx, state, turns); } catch (e) { onError(e); }
  }
  // A client who has already said several things should not be sent back to step 0.
  return scriptedReply(ctx, state, text, new Date(), topic);
}

const inr = (n: number) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} crore` : `₹${+(n / 1e5).toFixed(2)} lakh`);
export function outcomeOf(s: State, purpose: Purpose) {
  if (s.opted_out) return 'opted_out';
  if (s.wants_human) return 'human_requested';
  if (s.not_interested) return 'not_interested';
  if (s.gave_up) return s.gave_up;
  if (s.callback) return 'callback';
  if (purpose === 'visit_confirm') return s.visit_confirmed ? 'visit_confirmed' : 'reschedule_requested';
  if (purpose === 'feedback') return 'feedback_collected';
  if (s.visit_agreed && s.visit_at) return 'visit_booked';
  return s.visit_preference || s.visit_wanted ? 'visit_requested' : 'requirements_collected';
}
/** The summary is built from recorded fields, so it cannot contain something the client never said. */
export function summarise(s: State, purpose: Purpose): string {
  const out = outcomeOf(s, purpose);
  const lead: Record<string, string> = {
    opted_out: 'Client asked for no further calls. Opt-out recorded.', human_requested: 'Client asked to speak to a person.',
    not_interested: 'Client is not interested.', callback: 'Client was busy and asked for a call at another time.' + (s.callback_at ? ` Call back ${spokenTime(s.callback_at, 'en')}.` : ''),
    visit_confirmed: 'Client confirmed the site visit.', reschedule_requested: 'Client cannot make the planned visit.',
    feedback_collected: 'Client gave feedback on the visit.', visit_requested: 'Client wants a site visit.', visit_booked: `Client booked a site visit for ${s.visit_at && spokenTime(s.visit_at, 'en')}.`,
    not_understood: 'The assistant could not understand the client.', technical: 'The call stopped because of a technical problem.', requirements_collected: 'Client shared requirements.',
  };
  return [lead[out], s.property_type && `Looking for: ${s.property_type}.`, s.location && `In their words: "${s.location}".`, s.budget_max && `Budget up to ${inr(s.budget_max)}.`,
    s.timeline && `Timeline: ${s.timeline}.`, out !== 'visit_booked' && s.visit_preference && `Preferred time: "${s.visit_preference}".`, s.feedback && `Feedback: "${s.feedback}".`, s.questions?.length && `Still to answer: ${s.questions.map((x) => `"${x}"`).join(', ')}.`].filter(Boolean).join(' ');
}
