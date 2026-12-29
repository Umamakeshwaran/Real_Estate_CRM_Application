// Tamil speech recognition writes English words in Tamil letters: "ஸ்டாப்", "சிக்ஸ்டி லேக்ஸ்", "சாட்டர்டே மார்னிங்".
// english() turns the ones that matter on a call back into English, so one set of rules reads both.

/** Long and short vowels, ண/ன and doubled letters vary from one transcript to the next, so they are treated alike. */
const fold = (w: string) => w.normalize('NFC').replace(/ே/g, 'ெ').replace(/ோ/g, 'ொ').replace(/ீ/g, 'ி').replace(/ூ/g, 'ு').replace(/ஏ/g, 'எ').replace(/ஓ/g, 'ஒ').replace(/ஈ/g, 'இ')
  .replace(/ண்/g, 'ன்').replace(/([க-ஹ])்\1/g, '$1').replace(/ு$/, '்');
const words = new Map<string, string>();
for (const line of `stop ஸ்டாப்/ஸ்டொப்/ஸ்டப்|bus பஸ்|metro மெட்ரோ|agent ஏஜென்ட்/அஜென்ட்/ஏஜன்ட்/எஜென்ட்/ஏஜெண்ட்/ஏஜெந்த்|manager மேனேஜர்/மானேஜர்/மேனஜர்|person பர்சன்/பெர்சன்|executive எக்ஸிகியூட்டிவ்
yes யெஸ்/எஸ்/யேஸ்|no நோ|sure ஷ்யூர்/ஷூர்|correct கரெக்ட்/கரெக்டு|not நாட்|interested இன்ட்ரஸ்டட்/இன்ட்ரெஸ்டட்/இன்ட்ரஸ்டெட்/இன்டரஸ்டட்/இன்ட்ரெஸ்டெட்|later லேட்டர்|skip ஸ்கிப்
lakhs லேக்ஸ்/லேக்/லாக்ஸ்/லேக்ஸ|crore க்ரோர்/கிரோர்/குரோர்/க்ரோர்ஸ்/கிரோர்ஸ்|plot ப்ளாட்/ப்ளாட்ஸ்/பிளாட்/பிளாட்ஸ்|flat ஃப்ளாட்/ஃபிளாட்/ஃப்ளாட்ஸ்|shop ஷாப்|office ஆபீஸ்/ஆஃபீஸ்/ஆஃபிஸ்
one ஒன்/வன்|two டூ|three த்ரீ/திரி|four ஃபோர்|five ஃபைவ்/பைவ்|six சிக்ஸ்|seven செவன்|eight எய்ட்/ஏய்ட்|nine நைன்|ten டென்|eleven லெவன்/எலெவன்|twelve ட்வெல்வ்/டுவெல்வ்|fifteen ஃபிப்டீன்/ஃபிஃப்டீன்/பிப்டீன்
twenty ட்வென்டி/டுவென்டி/ட்வென்ட்டி|thirty தர்டி/தேர்டி/தர்ட்டி|forty ஃபார்ட்டி/ஃபோர்ட்டி/பார்ட்டி|fifty ஃபிஃப்டி/ஃபிப்டி/பிப்டி/பிஃப்டி|sixty சிக்ஸ்டி/சிக்ஸ்ட்டி|seventy செவன்டி/செவென்டி/செவன்ட்டி|eighty எய்ட்டி|ninety நைன்டி/நைன்ட்டி
sunday சண்டே|monday மண்டே|tuesday டியூஸ்டே/ட்யூஸ்டே|wednesday வெட்னஸ்டே/வென்ஸ்டே/வெட்னெஸ்டே|thursday தர்ஸ்டே/தேர்ஸ்டே|friday ஃப்ரைடே/ஃபிரைடே/ப்ரைடே/பிரைடே|saturday சாட்டர்டே/சாட்டர்டெ/சாட்டர்டேஸ்|today டுடே/டுடெ|tomorrow டுமாரோ/டுமாரா/டுமாரோவ்
morning மார்னிங்/மோர்னிங்|afternoon ஆஃப்டர்நூன்/ஆப்டர்நூன்/ஆஃப்டர்னூன்|evening ஈவினிங்/ஈவ்னிங்|weekend வீக்கெண்ட்/வீக்என்ட்`.split(/\||\n/)) {
  const [en, list] = line.split(' ');
  for (const w of list.split('/')) words.set(fold(w), en);
}
// Endings that Tamil joins to a borrowed word: ஏஜென்ட்கிட்ட, சாட்டர்டேக்கு, சண்டேல, ஸ்டாப்புங்க.
const ENDING = /^(.{2,}?)(ுங்க|ங்க|கிட்ட|க்கு|ுக்கு|ில|லயே|ல|தான்|ம்மா|ப்பா)$/u;

export function english(text: string): string {
  return text.normalize('NFC')
    .replace(/(?:டோ|டொ)(?:ன்|ண்)ட்\s+(?:கால்|போன்|ஃபோன்)/g, 'dont call')
    .replace(/(?<![\u0b80-\u0bff])பி\s?\.?\s?எம்(?![\u0b80-\u0bff])/g, 'pm').replace(/(?<![\u0b80-\u0bff])ஏ\s?\.?\s?எம்(?![\u0b80-\u0bff])/g, 'am').replace(/ஓ\s?க்?கிளாக்/g, 'oclock')
    .replace(/[\u0b80-\u0bff]+/g, (w) => {
      const whole = words.get(fold(w));
      if (whole) return whole;
      const m = w.match(ENDING), stem = m && (words.get(fold(m[1])) ?? words.get(fold(`${m[1]}்`)));
      return stem ? `${stem} ${m![2]}` : w;
    });
}
