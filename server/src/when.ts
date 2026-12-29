import { digits, plain } from './numbers.ts';
import { DAY } from './lib.ts';

// Reads "Saturday morning at ten thirty", "சனிக்கிழமை காலைல பத்தரை மணிக்கு" or "कल शाम पाँच बजे" as an Indian time.
// It returns nothing unless both the day and the time are clear. The caller must still read the result back.

const any = (list: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${plain(list)})`, 'u');
const WEEKDAYS = [
  'sunday|ஞாயி|சண்டே|रविवार|इतवार|संडे', 'monday|திங்க|மண்டே|सोमवार|मंडे', 'tuesday|செவ்வா|டியூஸ்டே|मंगलवार|ट्यूजडे', 'wednesday|புதன்|வெட்னஸ்டே|बुधवार|वेडनेसडे',
  'thursday|வியாழ|தர்ஸ்டே|गुरुवार|गुरूवार|बृहस्पतिवार|थर्सडे', 'friday|வெள்ளி|ஃப்ரைடே|शुक्रवार|फ्राइडे', 'saturday|சனி|சாட்டர்டே|शनिवार|सैटरडे',
].map(any);
const AFTER_TOMORROW = any('day after tomorrow|நாளை மறுநாள்|நாளன்னைக்கு|நாளைக்கு மறுநாள்|परसों'), TOMORROW = any('tomorrow|நாளை|कल'), TODAY = any('today|இன்று|இன்னைக்கு|இன்னிக்கு|आज');
// Dates and "next week" need a calendar conversation, so they are left to a person.
const DATE = any('january|february|march|april|june|july|august|september|october|november|december|next week|week after|அடுத்த வார|जनवरी|फरवरी|मार्च|अप्रैल|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|अगले हफ्ते|अगले सप्ताह|தேதி|तारीख|ஜனவரி|பிப்ரவரி|மார்ச்|ஏப்ரல்|ஜூன்|ஜூலை|ஆகஸ்ட்|செப்டம்பர்|அக்டோபர்|நவம்பர்|டிசம்பர்');
const SOMETIME = any('எப்ப|எப்போ|வார இறுதி|வீக்கெண்ட்|कभी भी|वीकेंड|किसी भी');
const MORNING = any('morning|காலை|सुबह'), LATER = any('afternoon|evening|night|noon|மதிய|மத்தியான|சாயங்கால|சாயந்தர|மாலை|இரவு|ராத்திரி|दोपहर|शाम|रात');

/** True when the client named any day or time, even one too vague to book. */
export function mentionsTime(text: string) {
  const t = digits(text);
  return /\d|\b(?:any ?time|any day|week ?end)/.test(t) || [...WEEKDAYS, AFTER_TOMORROW, TOMORROW, TODAY, DATE, MORNING, LATER, SOMETIME].some((w) => w.test(t));
}

function dayOf(t: string, now: Date): number | undefined {
  if (DATE.test(t)) return;
  const midnight = Math.floor((+now + 330 * 60_000) / DAY), named = WEEKDAYS.flatMap((w, i) => (w.test(t) ? [i] : []));
  const relative = AFTER_TOMORROW.test(t) ? 2 : TOMORROW.test(t) ? 1 : TODAY.test(t) ? 0 : undefined;
  if (named.length + (relative === undefined ? 0 : 1) !== 1) return;
  // 1 January 1970 was a Thursday.
  return midnight + (relative ?? (((named[0] - (midnight + 4)) % 7 + 7) % 7 || 7));
}

function minutesOf(t: string): number | undefined {
  const found = [...t.matchAll(/(?<![\d.:])(\d{1,2})(?:([.:])(\d{1,2})|\s(\d{2}))?(?!\d|[.:]\d)/g)].flatMap((m) => {
    const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    const clock = after.match(/^\s*([ap])\.?\s?m\b/)?.[1];
    // Halves and quarters arrive as 10.5 and 10.25: பத்தரை, साढ़े दस, सवा दस.
    const min = m[3] ? (m[2] === '.' && ({ 5: 30, 25: 15, 75: 45 } as Record<string, number>)[m[3]]) || +m[3] : +(m[4] ?? 0);
    const sure = clock || m[3] || m[4] || /^\s*(?:o.?clock|மணி|बजे)/.test(after) || /(?:\b(?:at|after|by|around|before)|half past)\s*$/.test(before);
    if (!sure && !MORNING.test(t) && !LATER.test(t)) return [];
    return min > 59 || +m[1] > 23 || +m[1] < 1 ? [] : [{ h: +m[1], min: /half past\s*$/.test(before) ? 30 : min, clock }];
  });
  if (found.length !== 1) return;
  let { h } = found[0]; const { min, clock } = found[0];
  if (clock ? clock === 'p' : LATER.test(t) || (!MORNING.test(t) && h < 8)) { if (h < 12) h += 12; } else if (clock === 'a' && h === 12) h = 0;
  return h * 60 + min;
}

/** A clear future moment between the given hours, or undefined. */
export function parseWhen(text: string, now: Date, from = 9, to = 19): Date | undefined {
  const t = digits(text), day = dayOf(t, now), min = minutesOf(t);
  if (day === undefined || min === undefined || min < from * 60 || min > to * 60) return;
  const at = new Date(day * DAY + min * 60_000 - 330 * 60_000);
  return +at > +now + 30 * 60_000 ? at : undefined;
}
