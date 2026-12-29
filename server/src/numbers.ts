// Turns numbers spoken as words into digits: "seventy lakhs", "எழுபது லட்சம்", "सवा करोड़".
// Speech recognition usually writes what it heard, so clients' budgets arrive as words.

import { english } from './loanwords.ts';

/** One spelling for characters that look the same but are stored or typed differently in Hindi. */
export const plain = (s: string) => s.normalize('NFD').replace(/\u093c/g, '').replace(/\u0901/g, '\u0902').normalize('NFC').toLowerCase();

const words = new Map<string, number>();
const add = (n: number, list: string) => { for (const w of list.split('/')) words.set(plain(w), n); };

const en = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
en.forEach((w, i) => add(i + 1, w));
'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((t, i) => {
  add((i + 2) * 10, t);
  for (let u = 1; u < 10; u++) add((i + 2) * 10 + u, `${t} ${en[u - 1]}/${t}-${en[u - 1]}/${t}${en[u - 1]}`);
});
add(40, 'fourty');

`एक दो तीन चार पाँच छह/छः/छे/छै सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह/पन्द्रह सोलह सत्रह अठारह/अट्ठारह उन्नीस बीस
इक्कीस बाईस/बाइस तेईस/तेइस चौबीस पच्चीस छब्बीस सत्ताईस/सत्ताइस अट्ठाईस/अठाईस/अट्ठाइस उनतीस/उन्तीस तीस इकतीस/इकत्तीस बत्तीस तैंतीस/तेंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस/उन्तालीस चालीस
इकतालीस बयालीस/बियालीस तैंतालीस/तेंतालीस चवालीस/चौवालीस पैंतालीस/पैंतालिस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन/तिरेपन चौवन/चौअन पचपन छप्पन सत्तावन अट्ठावन/अठावन उनसठ साठ
इकसठ बासठ तिरसठ/तिरेसठ चौंसठ/चौसठ पैंसठ/पैसठ छियासठ सड़सठ अड़सठ उनहत्तर/उनहतर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर/पिचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी/उन्यासी अस्सी
इक्यासी बयासी तिरासी चौरासी पचासी/पिचासी छियासी सत्तासी अट्ठासी/अठासी नवासी नब्बे इक्यानवे/इक्यानबे बानवे/बानबे तिरानवे/तिरानबे चौरानवे/चौरानबे पचानवे/पंचानवे/पिचानवे/पंचानबे छियानवे/छियानबे सत्तानवे/सत्तानबे अट्ठानवे/अट्ठानबे निन्यानवे/निन्यानबे`
  .split(/\s+/).forEach((w, i) => add(i + 1, w));
add(1.5, 'डेढ़'); add(2.5, 'ढाई/अढ़ाई');

const ta: string[][] = `ஒன்று/ஒன்னு/ஒண்ணு இரண்டு/ரெண்டு/இரெண்டு மூன்று/மூனு/மூணு நான்கு/நாலு ஐந்து/அஞ்சு ஆறு ஏழு எட்டு ஒன்பது/ஒம்பது பத்து பதினொன்று/பதினொன்னு/பதினொண்ணு பன்னிரண்டு/பன்னிரெண்டு/பன்னெண்டு பதிமூன்று/பதிமூனு/பதிமூணு பதினான்கு/பதினாலு பதினைந்து/பதினஞ்சு பதினாறு பதினேழு பதினெட்டு பத்தொன்பது/பத்தொம்பது`
  .split(' ').map((w) => w.split('/'));
ta.forEach((w, i) => add(i + 1, w.join('/')));
// Tens join the next number in several ways: இருபத்தைந்து, இருபத்தஞ்சு, இருபத்தி அஞ்சு.
const sign: Record<string, string> = { அ: '', ஆ: 'ா', இ: 'ி', எ: 'ெ', ஏ: 'ே', ஐ: 'ை', ஒ: 'ொ' };
([[20, 'இருப'], [30, 'முப்ப'], [40, 'நாற்ப/நாப்ப'], [50, 'ஐம்ப/அம்ப'], [60, 'அறுப'], [70, 'எழுப'], [80, 'எண்ப/எம்ப'], [90, 'தொண்ணூ/தொன்னூ']] as const).forEach(([tens, stems]) => {
  for (const stem of stems.split('/')) {
    add(tens, stem + (tens === 90 ? 'று' : 'து'));
    for (const link of tens === 90 ? ['ற்ற', 'த்த'] : ['த்த']) for (let u = 1; u < 10; u++) for (const w of ta[u - 1]) {
      for (const end of ['ி', 'ு']) { add(tens + u, stem + link + end + w); add(tens + u, `${stem}${link}${end} ${w}`); }
      if (w[0] in sign) add(tens + u, stem + link + sign[w[0]] + w.slice(1));
    }
  }
});
// Quarters and halves are endings on the number: ஒன்னேகால் 1.25, ஒன்றரை 1.5, ஒன்னே முக்கால் 1.75.
for (const [w, n] of [...words]) if (/[\u0b80-\u0bff]ு$/.test(w)) {
  const stem = w.slice(0, -1);
  add(n + 0.5, `${stem}ரை`);
  add(n + 0.25, `${stem}ேகால்/${stem}ே கால்`);
  add(n + 0.75, `${stem}ேமுக்கால்/${stem}ே முக்கால்`);
}

const alt = (list: Iterable<string>) => [...list].sort((a, b) => b.length - a.length).join('|');
const UNIT = '(?:crores?|cr\\b|करोड|கோடி|lakhs?|lacs?|लाख|லட்ச|இலட்ச)';
const START = '(?<![\\p{L}\\p{M}\\d])', END = `(?=\\s*${UNIT}|[^\\p{L}\\p{M}]|$)`;
const NUMBER = new RegExp(`${START}(?:${alt(words.keys())})${END}`, 'gu');
// These have other everyday meanings ("a", "leg" or "call"), so they count only right before lakh or crore.
const single = new Map<string, number>([['a', 1], ['an', 1], ['ஒரு', 1], ['half', 0.5], ['half a', 0.5], ['quarter', 0.25], ['a quarter', 0.25], ['three quarters of a', 0.75], ['आधा', 0.5], ['आधे', 0.5], ['पौन', 0.75], ['पौना', 0.75], ['पौने', 0.75], ['सवा', 1.25], ['அரை', 0.5], ['கால்', 0.25], ['முக்கால்', 0.75]].map(([w, n]) => [plain(w as string), n as number]));
const SINGLE = new RegExp(`${START}(${alt(single.keys())})(?=\\s*${UNIT})`, 'gu');
const POINT = /(\d+|ஒரு)\s*(?:point|पॉइंट|पॉइन्ट|प्वाइंट|दशमलव|பாயிண்ட்|பாயின்ட்|புள்ளி)\s*(\d+(?:\s+\d)*)(?![\d.])/gu;
const sum = (...n: number[]) => String(+n.reduce((a, b) => a + b, 0).toFixed(4));

export function digits(text: string): string {
  return plain(english(text))
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6))
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(NUMBER, (w) => String(words.get(w)))
    .replace(/(\d+(?:\.\d+)?)\s+(?:hundred|सौ)(?:\s+(?:and\s+)?(\d+)(?![\d.]))?/g, (_, h, r) => sum(h * 100, +(r ?? 0)))
    .replace(/(\d+)\s+(?:and\s+)?(a half|half|a quarter|one quarter|three quarters)(?![a-z])/g, (_, n, f) => sum(+n, /half/.test(f) ? 0.5 : /three/.test(f) ? 0.75 : 0.25))
    .replace(/(साढे|सवा|पौने)\s+(\d+)/g, (_, f, n) => sum(+n, f === 'साढे' ? 0.5 : f === 'सवा' ? 0.25 : -0.25))
    .replace(POINT, (_, a, b) => `${a === 'ஒரு' ? 1 : a}.${b.replace(/\s+/g, '')}`)
    .replace(SINGLE, (w) => String(single.get(w)));
}
