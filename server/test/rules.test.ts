import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceCheck, buyerTds, checkCall, consentState, seriesOk, type CallingSettings, type Consent } from '../src/compliance.ts';
import { normalisePhone } from '../src/lib.ts';
import { answer, settle } from '../src/questions.ts';
import { needsLabel, summarise, greeting, parseBudget, parseType, scriptedReply, type Ctx, type State, globalIntent, outcomeOf, spokenTime } from '../src/dialogue.ts';
import { parseWhen } from '../src/when.ts';

const noon = new Date('2026-12-28T06:30:00Z'); // 12:00 IST
const sim: CallingSettings = { mode: 'simulated', window_start: 10, window_end: 19, max_attempts_7d: 3, a2p_declared: false, dlt_entity_id: '', cli_promotional: '', cli_service: '' };
const live: CallingSettings = { ...sim, mode: 'live', a2p_declared: true, dlt_entity_id: 'E1', cli_promotional: '1401234567', cli_service: '1601234567' };
const explicit: Consent = { basis: 'explicit', dlt_ref: 'D1', obtained_at: '2026-12-01T00:00:00Z', expires_at: null, revoked_at: null };
const base = { at: noon, purpose: 'requirements' as const, optedOut: false, consents: [explicit], attempts7d: 0, calling: live };
const failing = (o: object) => checkCall({ ...base, ...o }).checks.filter((c) => !c.ok).map((c) => c.code);

test('a fully compliant live call passes', () => { const v = checkCall(base); assert.equal(v.allowed, true); assert.equal(v.cli, '1401234567'); });
test('each rule blocks on its own', () => {
  assert.deepEqual(failing({ optedOut: true }), ['opt_out']);
  assert.deepEqual(failing({ consents: [] }), ['consent']);
  assert.deepEqual(failing({ attempts7d: 3 }), ['attempts']);
  assert.deepEqual(failing({ calling: { ...live, a2p_declared: false } }), ['a2p']);
  assert.deepEqual(failing({ calling: { ...live, cli_promotional: '9840012345' } }), ['series']);
  assert.deepEqual(failing({ consents: [{ ...explicit, dlt_ref: null }] }), ['consent']);
});
test('window is judged in Indian time', () => {
  assert.deepEqual(failing({ at: new Date('2026-12-28T04:29:00Z') }), ['window']); // 09:59 IST
  assert.deepEqual(failing({ at: new Date('2026-12-28T04:30:00Z') }), []);         // 10:00 IST
  assert.deepEqual(failing({ at: new Date('2026-12-28T13:30:00Z') }), ['window']); // 19:00 IST
});
test('inquiry consent lapses after seven days even without an expiry on file', () => {
  const c: Consent = { basis: 'inquiry', dlt_ref: null, obtained_at: '2026-12-21T06:30:00Z', expires_at: null, revoked_at: null };
  assert.equal(consentState(c, new Date('2026-12-28T06:29:00Z')), 'active');
  assert.equal(consentState(c, noon), 'expired');
});
test('booking consent covers service calls only', () => {
  const consents: Consent[] = [{ ...explicit, basis: 'booking' }];
  assert.deepEqual(failing({ consents }), ['consent']);
  assert.deepEqual(failing({ consents, purpose: 'visit_confirm' }), []);
});
test('number series', () => {
  assert.ok(seriesOk('promotional', '140 123 4567')); assert.ok(seriesOk('service', '+91 1600123456'));
  assert.ok(!seriesOk('service', '1401234567')); assert.ok(!seriesOk('promotional', ''));
});
test('10% advance cap', () => {
  assert.equal(advanceCheck(5_000_000, 0, 500_000, null).ok, true);
  assert.equal(advanceCheck(5_000_000, 0, 500_001, null).ok, false);
  assert.equal(advanceCheck(5_000_000, 0, 2_000_000, '2026-12-01').ok, true);
  assert.equal(buyerTds(4_999_999), 0); assert.equal(buyerTds(5_000_000), 50_000);
});
test('phones', () => {
  for (const s of ['9840012345', '098400 12345', '+91 98400-12345', '919840012345']) assert.equal(normalisePhone(s), '+919840012345');
  assert.equal(normalisePhone('+6591234567'), '+6591234567');
  for (const s of ['12345', '', '+910000100000', 'abc']) assert.equal(normalisePhone(s), null);
});
test('budgets in three languages', () => {
  const cases: [string, number | undefined][] = [['60 lakhs', 6e6], ['around 1.2 crore', 1.2e7], ['50 to 65 lakhs', 6.5e6], ['60 லட்சம்', 6e6], ['1 கோடி', 1e7], ['६० लाख', 6e6], ['डेढ़ 2 करोड़', 2e7], ['75,00,000', 7.5e6], ['3 bhk', undefined], ['dunno', undefined]];
  for (const [s, n] of cases) assert.equal(parseBudget(s), n, s);
});
test('budgets spoken as words', () => {
  const lakh: Record<string, number | undefined> = {
    'seventy lakhs': 70, 'around sixty five lakhs, maximum seventy lakhs': 70, 'forty-five lakhs': 45, 'fifty sixty lakhs': 60, 'one point two crore': 120, 'one point two five crores': 125,
    'one and a half crore': 150, 'half a crore': 50, 'a crore': 100, 'one crore twenty lakhs': 120, 'one crore or eighty lakhs': 100, 'one hundred and twenty lakhs': 120, 'a two bedroom for forty five lakhs': 45,
    'எழுபது லட்சம்': 70, 'அறுபத்தஞ்சு லட்சம்': 65, 'அறுபத்தைந்து லட்சம்': 65, 'நாற்பத்தி அஞ்சு லட்சம்': 45, 'எண்பத்து இரண்டு லட்சம்': 82, 'தொண்ணூத்தஞ்சு லட்சம்': 95, 'நாப்பத்தஞ்சு லட்சத்துக்குள்ள': 45,
    'ஒன்னேகால் கோடி': 125, 'ஒன்றரை கோடி': 150, 'அரை கோடி': 50, 'ஒரு கோடி': 100, 'ஒரு கோடியே இருபது லட்சம்': 120, 'ஒரு புள்ளி ரெண்டு கோடி': 120,
    'सत्तर लाख': 70, 'पैंसठ लाख': 65, 'साठ सत्तर लाख': 70, 'सवा करोड़': 125, 'डेढ़ करोड़': 150, 'ढाई करोड़': 250, 'साढ़े तीन करोड़': 350, 'पौने दो करोड़': 175, 'एक करोड़ बीस लाख': 120, 'डेढ़ सौ लाख': 150,
    'I need two bedrooms': undefined, 'call me at ten thirty': undefined, 'எனக்கு கால் பண்ணுங்க': undefined,
  };
  for (const [s, n] of Object.entries(lakh)) assert.equal(parseBudget(s), n && n * 1e5, s);
});
test('visit times in three languages', () => {
  const now = new Date('2026-12-28T06:00:00Z'); // Monday 11:30 in India
  const cases: Record<string, string | undefined> = {
    'Saturday morning at ten thirty': '2027-01-02 10:30', 'Sunday evening after five': '2027-01-03 17:00', 'tomorrow at 4 pm': '2026-12-29 16:00', 'Friday at 4 in the afternoon': '2027-01-01 16:00', 'Saturday 11 am': '2027-01-02 11:00', 'day after tomorrow at 3': '2026-12-30 15:00', 'half past ten on Friday': '2027-01-01 10:30', 'Monday at 10': '2027-01-04 10:00',
    'சனிக்கிழமை காலைல பத்தரை மணிக்கு வர்றேன்': '2027-01-02 10:30', 'ஞாயித்துக்கிழமை சாயங்காலம் அஞ்சு மணிக்கு': '2027-01-03 17:00', 'நாளைக்கு காலை 11 மணிக்கு': '2026-12-29 11:00', 'வெள்ளிக்கிழமை நாலு மணிக்கு': '2027-01-01 16:00',
    'हम शनिवार सुबह साढ़े दस बजे आएँगे': '2027-01-02 10:30', 'रविवार शाम को पाँच बजे': '2027-01-03 17:00', 'कल दोपहर तीन बजे': '2026-12-29 15:00',
    'Saturday morning at 10.30.': '2027-01-02 10:30', 'Saturday, 10:30 a.m.': '2027-01-02 10:30', 'Tomorrow at 4pm is fine.': '2026-12-29 16:00', 'Sunday evening, 5.': '2027-01-03 17:00', 'Friday at 3.30 p.m.': '2027-01-01 15:30', 'I can come on Saturday at 11.': '2027-01-02 11:00', 'Saturday, 10.30.5': undefined,
    'Saturday': undefined, 'at 5': undefined, 'Saturday or Sunday at 10': undefined, 'Saturday between 10 and 11': undefined, 'today at 10 am': undefined, 'Friday at 11 pm': undefined, '5th January at 10 am': undefined, 'next week Friday at 10': undefined, 'சனிக்கிழமை காலை': undefined,
  };
  for (const [s, want] of Object.entries(cases)) { const at = parseWhen(s, now); assert.equal(at && new Date(+at + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' '), want, s); }
});
test('a visit is booked only after the client agrees to the time read back', () => {
  const upTo = (l: string, last: string[]) => run(ctx(l), [...{ en: ['yes', 'a plot', '60 lakhs'], ta: ['சரி', 'மனை', '60 லட்சம்'], hi: ['हाँ', 'प्लॉट', '60 लाख'] }[l]!, ...last]).s;
  for (const [l, when, yes] of [['en', 'Saturday at 11 am', 'Yes please'], ['ta', 'சனிக்கிழமை காலை பத்தரை மணிக்கு', 'சரிங்க'], ['hi', 'शनिवार सुबह साढ़े दस बजे', 'जी हाँ']]) assert.equal(outcomeOf(upTo(l, [when, yes]), 'requirements'), 'visit_booked', l);
  for (const answer of ['no', 'hmm what', 'I cannot']) assert.equal(outcomeOf(upTo('en', ['Saturday at 11 am', answer]), 'requirements'), 'visit_requested', answer);
  const moved = upTo('en', ['Saturday at 11 am', 'no, Sunday at 4 pm', 'yes']); assert.equal(moved.visit_agreed, true); assert.match(spokenTime(moved.visit_at!, 'en'), /Sunday.*4:00 pm/);
  assert.match(spokenTime('2027-01-02T05:00:00Z', 'ta'), /சனி.* காலை 10:30 மணி$/); assert.match(spokenTime('2027-01-02T09:30:00Z', 'hi'), /शनिवार.* दोपहर 3:00 बजे$/);
});
test('types', () => { assert.equal(parseType('2 BHK flat in Adyar'), 'apartments'); assert.equal(parseType('மனை வேண்டும்'), 'plots'); assert.equal(parseType('एक विला'), 'villas'); });

const ctx = (language: string, purpose: Ctx['purpose'] = 'requirements'): Ctx => ({ company: 'Manai', clientName: 'Priya', purpose, language, project: null, appointment: 'Friday' });
const run = (c: Ctx, lines: string[]) => { let s: State = { step: 0 }, end = false; for (const l of lines) { assert.equal(end, false, `ended before "${l}"`); const r = scriptedReply(c, s, l); s = r.state; end = r.end; } return { s, end }; };
test('the opening says it is automated and how to stop', () => { assert.match(greeting(ctx('en')), /automated.*stop.*agent/s); assert.match(greeting(ctx('hi')), /स्वचालित/); assert.match(greeting(ctx('ta')), /தானியங்கி/);
  assert.doesNotMatch(greeting(ctx('en')), /Press 9/); assert.match(greeting(ctx('en'), true), /automated.*Press 9.*"stop".*"agent"/s); assert.match(greeting(ctx('hi'), true), /नौ दबाएँ.*"बंद करो"/); assert.match(greeting(ctx('ta'), true), /ஒன்பதை அழுத்துங்கள்.*"நிறுத்து"/); });
test('full conversations', () => {
  for (const [l, lines] of [['en', ['yes', 'a plot in Kelambakkam', '60 lakhs', 'Saturday morning']], ['ta', ['சரி', 'மனை, கேளம்பாக்கம்', '60 லட்சம்', 'சனிக்கிழமை காலை']], ['hi', ['हाँ', 'प्लॉट, तांबरम', '60 लाख', 'शनिवार सुबह']]] as const) {
    const { s, end } = run(ctx(l), [...lines]);
    assert.equal(end, true); assert.equal(s.budget_max, 6e6, l); assert.equal(s.property_type, 'plots', l); assert.equal(s.visit_preference, lines[3]); assert.equal(s.interest, 'hot');
  }
});
test('opt-out and human requests win at any point', () => {
  for (const [l, t] of [['en', 'please stop calling me'], ['en', "don't call me again"], ['hi', 'कॉल बंद करो'], ['ta', 'அழைப்பை நிறுத்து'], ['ta', 'இனி அழைக்க வேண்டாம்'], ['ta', 'இனிமே எனக்கு கால் பண்ணாதீங்க'], ['ta', 'போன் பண்ண வேண்டாம்'], ['ta', 'என்னை கூப்பிடாதீங்க'], ['hi', 'मुझे कॉल न करें'], ['hi', 'फ़ोन नहीं कीजिए']]) assert.equal(run(ctx(l), ['yes', t]).s.opted_out, true, t);
  for (const [l, t] of [['en', 'can I talk to a real person'], ['hi', 'एजेंट से बात कराओ'], ['ta', 'ஏஜென்ட்'], ['ta', 'ஏஜென்டிடம் பேச வேண்டும்']]) assert.equal(run(ctx(l), ['yes', t]).s.wants_human, true, t);
});
test('ordinary words that look like an opt-out are not one', () => {
  for (const [l, t] of [['en', 'a plot near the bus stop'], ['ta', 'வாகன நிறுத்துமிடம் இருக்கிறதா'], ['ta', 'நாளைக்கு கால் பண்ணுங்க'], ['ta', 'விலையை அதிகம் பண்ணாதீங்க'], ['hi', 'आपने कॉल नहीं किया']]) assert.equal(run(ctx(l), ['yes', t]).s.opted_out, undefined, t);
});
test('visit confirmation', () => {
  assert.equal(run(ctx('en', 'visit_confirm'), ['yes', 'yes I will come']).s.visit_confirmed, true);
  const no = run(ctx('ta', 'visit_confirm'), ['சரி', 'இல்லை', 'ஞாயிறு']); assert.equal(no.s.visit_confirmed, false); assert.equal(no.s.visit_preference, 'ஞாயிறு');
});

test('opt-out and human phrases are recognised in every language offered', () => {
  const said: Record<string, [string, string]> = {
    te: ['నాకు కాల్ చేయకండి', 'ఏజెంట్ తో మాట్లాడాలి'], kn: ['ನನಗೆ ಕರೆ ಮಾಡಬೇಡಿ', 'ಏಜೆಂಟ್ ಜೊತೆ ಮಾತನಾಡಬೇಕು'], ml: ['എന്നെ വിളിക്കരുത്', 'ഏജന്റിനോട് സംസാരിക്കണം'],
    mr: ['मला कॉल करू नका', 'माणसाशी बोलायचे आहे'], bn: ['আমাকে কল করবেন না', 'মানুষের সঙ্গে কথা বলতে চাই'], gu: ['મને ફોન ન કરો', 'માણસ સાથે વાત કરવી છે'],
  };
  for (const [l, [stop, person]] of Object.entries(said)) {
    assert.equal(globalIntent(stop, { step: 1 }, l)?.state.opted_out, true, stop);
    assert.equal(globalIntent(person, { step: 1 }, l)?.state.wants_human, true, person);
  }
});

test('an answer that is only "yes" is asked again once, in every scripted language', () => {
  const c = (language: string, purpose: Ctx['purpose'] = 'requirements'): Ctx => ({ company: 'Uyron', clientName: 'Test', purpose, language, project: null, appointment: null });
  const now = new Date('2026-12-28T06:00:00Z');
  const talk = (x: Ctx, lines: string[]) => { let s: State = { step: 0 }, end = false; const said: string[] = []; for (const l of lines) { assert.equal(end, false, `ended before "${l}"`); const r = scriptedReply(x, s, l, now); s = r.state; end = r.end; said.push(r.text); } return { s, end, said }; };
  for (const [l, yes, type, budget, when] of [
    ['ta', 'சரி', 'வேளச்சேரியில் மனை', '60 லட்சம்', 'சனிக்கிழமை காலை பத்து மணிக்கு'], ['ta', 'ஆமாங்க, சரிங்க.', 'வில்லா, தாம்பரம்', '1 கோடி', 'நாளைக்கு சாயங்காலம் அஞ்சு மணிக்கு'],
    ['en', 'Yes, okay.', 'a plot in Tambaram', '60 lakhs', 'Saturday at 10 am'], ['hi', 'जी हाँ', 'तांबरम में प्लॉट', '60 लाख', 'शनिवार सुबह दस बजे'],
  ]) {
    const full = talk(c(l), [yes, yes, type, budget, yes, when, yes]);
    assert.equal(full.end, true); assert.equal(full.s.location, type); assert.ok(full.s.property_type); assert.equal(full.s.visit_agreed, true, when); assert.equal(outcomeOf(full.s, 'requirements'), 'visit_booked');
    // Someone who only ever says yes is asked once more each time, then the call moves on.
    const vague = talk(c(l), [yes, yes, yes, budget, yes, yes]);
    assert.equal(vague.end, true); assert.equal(vague.s.location, undefined); assert.equal(vague.s.visit_preference, undefined); assert.equal(outcomeOf(vague.s, 'requirements'), 'visit_requested');
    const resched = talk(c(l, 'visit_confirm'), [yes, l === 'ta' ? 'முடியாது' : l === 'hi' ? 'नहीं' : 'no', yes, when]);
    assert.equal(resched.end, true); assert.equal(resched.s.visit_preference, when);
  }
  assert.equal(outcomeOf(talk(c('ta'), ['சரி', 'மனை', '60 லட்சம்', 'சரி', 'வேண்டாம்']).s, 'requirements'), 'requirements_collected');
  assert.equal(talk(c('ta'), ['சரி', 'மனை', '60 லட்சம்', 'சனிக்கிழமை']).s.visit_preference, 'சனிக்கிழமை');
  assert.ok(talk(c('ta'), ['சரி', 'சரி', 'நிறுத்து']).s.opted_out);
});

test('English words written in Tamil letters are understood', () => {
  const intent = (t: string) => { const s = globalIntent(t, { step: 1 }, 'ta')?.state; return s?.opted_out ? 'stop' : s?.wants_human ? 'human' : undefined; };
  for (const t of ['ஸ்டாப்', 'ஸ்டாப் பண்ணுங்க', 'ஸ்டாப்புங்க', 'டோன்ட் கால் மீ', 'கால் பண்ணாதீங்க']) assert.equal(intent(t), 'stop', t);
  for (const t of ['ஏஜென்ட்', 'எஜென்ட்', 'அஜெண்ட் கிட்ட பேசணும்', 'ஏஜன்ட்கிட்ட பேசணும்', 'மேனேஜர் கிட்ட பேசணும்', 'ஆள் கிட்ட பேசணும்', 'யாராவது கிட்ட பேசணும்']) assert.equal(intent(t), 'human', t);
  for (const t of ['பஸ் ஸ்டாப் பக்கத்துல மனை', 'போர் வாட்டர் இருக்கா', 'நாட்டுல', 'வேளச்சேரியில் மனை', 'கால் ஏக்கர் நிலம்', 'நாளைக்கு மாலை', 'ஆமாங்க சரிங்க']) assert.equal(intent(t), undefined, t);
  for (const [t, n] of [['சிக்ஸ்டி லேக்ஸ்', 6e6], ['அறுபது லேக்ஸ்ல', 6e6], ['செவன்டி ஃபைவ் லேக்ஸ்', 7.5e6], ['ஒன் க்ரோர்', 1e7], ['ஃபிப்டி லட்சம்', 5e6], ['அறுபது லட்சம்', 6e6]] as const) assert.equal(parseBudget(t), n, t);
  for (const [t, k] of [['ப்ளாட் வேணும்', 'plots'], ['பிளாட்', 'plots'], ['ஃப்ளாட்', 'apartments'], ['ஷாப்', 'commercial']] as const) assert.equal(parseType(t), k, t);
  const now = new Date('2026-12-28T06:00:00Z'), at = (t: string) => parseWhen(t, now)?.toISOString();
  assert.equal(at('சாட்டர்டே மார்னிங் டென் ஓ கிளாக்'), '2027-01-02T04:30:00.000Z'); assert.equal(at('சண்டே ஈவினிங் ஃபைவ்'), '2027-01-03T11:30:00.000Z'); assert.equal(at('டுமாரோ ஃபைவ் பிஎம்'), '2026-12-29T11:30:00.000Z');
  const c: Ctx = { company: 'Uyron', clientName: 'Test', purpose: 'requirements', language: 'ta', project: null, appointment: null };
  let s: State = { step: 0 }; for (const t of ['யெஸ்', 'வேளச்சேரியில ப்ளாட்', 'சிக்ஸ்டி லேக்ஸ்', 'எஸ்', 'சாட்டர்டே மார்னிங் டென்', 'யெஸ்']) s = scriptedReply(c, s, t, now).state;
  assert.equal(s.visit_agreed, true); assert.equal(s.location, 'வேளச்சேரியில ப்ளாட்', "the client's own words are kept");
  assert.equal(scriptedReply(c, { step: 5, visit_at: '2027-01-02T04:30:00.000Z' }, 'நோ', now).state.visit_agreed, undefined);
  assert.equal(scriptedReply(c, { step: 0 }, 'அப்புறம் பேசலாம்', now).state.callback, true);
});

test('questions are answered from the CRM and then the call goes on', () => {
  const project = { name: 'Green Park', locality: 'Kelambakkam', city: 'Chennai', kind: 'plots', rera_no: 'TN/1', available: 4, from_price: 4_500_000, min_sqft: 600, max_sqft: 2400, rera_valid: true };
  const c = (language: string, p: Ctx['project'] = project, purpose: Ctx['purpose'] = 'requirements'): Ctx => ({ company: 'Uyron', clientName: 'Test', purpose, language, project: p, appointment: null });
  const at = (step: number, more = {}): State => ({ step, ...more });
  const price = scriptedReply(c('en'), at(2), 'What is the price?', new Date(), 'price');
  assert.match(price.text, /45 lakh rupees.*in lakhs or crores\?$/); assert.equal(price.state.step, 2); assert.equal(price.state.questions, undefined);
  const where = scriptedReply(c('ta'), at(4), 'லொகேஷன் அனுப்ப முடியுமா', new Date(), 'location');
  assert.match(where.text, /Kelambakkam/); assert.deepEqual(where.state.questions, ['லொகேஷன் அனுப்ப முடியுமா']); assert.equal(where.state.visit_wanted, undefined);
  // Nothing is made up when the CRM does not know.
  for (const [p, topic] of [[null, 'price'], [{ ...project, rera_valid: false }, 'rera'], [project, 'other_question'], [{ ...project, available: 0, from_price: null }, 'price']] as const) {
    const a = answer(c('en', p), topic, 'en'); assert.equal(a.open, true); assert.doesNotMatch(a.text, /\d/);
  }
  assert.doesNotMatch(scriptedReply(c('en'), at(2, { property_type: 'apartments' }), 'What is the price?', new Date(), 'price').text, /45 lakh/);
  assert.equal(settle('availability', 'லோவன் கிடைக்குமா'), 'other_question');
  // A place name is not a question, and a loan is not a price.
  assert.equal(scriptedReply(c('en'), at(1), 'A plot in Kelambakkam', new Date(), 'location').state.property_type, 'plots');
  assert.equal(settle('price', 'EMI எவ்வளவு வரும்'), 'other_question'); assert.equal(settle('location', 'பல்லாவரம்'), undefined);
  // A wrong label can never block a stop request, a budget or a time.
  assert.equal(scriptedReply(c('en'), at(1), 'please stop calling me', new Date(), 'unrelated').state.opted_out, true);
  assert.equal(scriptedReply(c('en'), at(2), 'around 60 lakhs', new Date(), 'unrelated').state.budget_max, 6_000_000);
  assert.equal(scriptedReply(c('en'), at(4), 'Saturday at 10 am', new Date(), 'price').state.step, 5);
  // Talk in the room is asked about once, then left out.
  const one = scriptedReply(c('en'), at(1), 'The camera is working.', new Date(), 'unrelated'), two = scriptedReply(c('en'), one.state, 'The camera is working.', new Date(), 'unrelated');
  assert.equal(one.state.step, 1); assert.equal(two.state.step, 2); assert.equal(two.state.location, undefined);
  const v = scriptedReply(c('en'), at(4, { wandered: true }), 'The camera is working.', new Date(), 'unrelated'); assert.equal(v.end, true); assert.equal(outcomeOf(v.state, 'requirements'), 'not_understood');
  // An unclear stop request is checked. Anything but a clear "no" stops the calls.
  for (const heard of ['அழைக்க வேண்ட', 'இ அழைக்க வேம்', 'இ அழைக்கம்', 'என கூப்பிட வேண்ட', 'இ இருத்துங்க', 'ஸ்டார்', 'கால் பண்ணாத எங்க', 'இனி அழைக்காதங்க', 'கூப்பிடும் அது எங்க']) {
    const r = scriptedReply(c('ta'), at(2), heard, new Date(), 'unrelated'); assert.equal(r.end, false, heard); assert.equal(r.state.maybe_stop, true, heard); assert.equal(r.state.opted_out, undefined); assert.equal(needsLabel(c('ta'), at(2), heard), null);
    for (const yes of ['ஆமாம்', 'வேண்டாம்', 'அழைக்க வேண்ட', 'ஸ்டாப்']) assert.equal(scriptedReply(c('ta'), r.state, yes).state.opted_out, true, yes);
    const go = scriptedReply(c('ta'), r.state, 'இல்லை'); assert.equal(go.state.opted_out, undefined); assert.equal(go.state.step, 2); assert.equal(go.state.maybe_stop, false); assert.match(go.text, /பட்ஜெட்/);
  }
  for (const fine of ['நாளைக்கு அழைக்க வேண்டும்', 'எனக்கு அழைக்கலாம்', 'சாயங்காலம் கூப்பிடுங்க', 'எனக்கு மனை வேண்டும்', 'வேண்டாம்', 'ஸ்டார் ஹோட்டல் பக்கத்துல', 'பஸ் ஸ்டாப் எங்க இருக்கு', 'பாஸ் ஸ்டாப் எங்க இருக்கு']) { const r = scriptedReply(c('ta'), at(2), fine).state; assert.equal(!!(r.maybe_stop || r.opted_out), false, fine); }
  for (const heard of ['எனக்கு கால் வேண்டாம்', 'என்ன எக்குபிட அது எங்க', 'ஸ்டார்ட் பண்ணுங்க']) assert.equal(scriptedReply(c('ta'), at(2), heard).state.maybe_stop, true, heard);
  assert.equal(scriptedReply(c('en'), at(2), 'enough of this', new Date(), 'stop').state.maybe_stop, true);
  assert.equal(scriptedReply(c('ta', project, 'feedback'), at(1), 'அழைக்க வேண்ட').state.maybe_stop, true);
  // A greeting is not an answer, with or without the model.
  for (const [step, said] of [[1, 'Hello, Simil.'], [1, 'ஹலோ ஹலோ'], [2, 'Hello?'], [4, 'Hello'], [4, 'வணக்கம்']] as const) {
    const r = scriptedReply(c('ta'), at(step), said); assert.equal(r.state.step, step, said); assert.equal(r.end, false); assert.equal(r.state.location, undefined); assert.equal(r.state.visit_wanted, undefined); assert.equal(needsLabel(c('ta'), at(step), said), null);
  }
  const vc = scriptedReply(c('en', project, 'visit_confirm'), at(1), 'Hello?'); assert.equal(vc.state.visit_confirmed, undefined); assert.equal(vc.end, false);
  assert.equal(scriptedReply(c('en'), at(1), 'Hello, I want a villa in Porur').state.property_type, 'villas');
  assert.equal(scriptedReply(c('en'), at(1), 'Hi, apartment').state.property_type, 'apartments');
  assert.equal(scriptedReply(c('en'), at(4), 'Hello, yes').state.visit_wanted, true);
  assert.equal(scriptedReply(c('en'), at(0), 'Hello').state.step, 1);
  // The model is asked only when the rules cannot tell.
  for (const [step, said, ask] of [[0, 'Yes, this is fine.', false], [0, 'who is this?', true], [1, 'சரி', false], [1, 'plot in Guindy', true], [2, '60 lakhs', false], [2, 'where is it', true], [4, 'Sunday 11 am', false], [4, 'no', false], [1, 'stop', false]] as const)
    assert.equal(!!needsLabel(c('en'), at(step), said), ask, said);
  assert.equal(needsLabel(c('en', project, 'feedback'), at(1), 'where is it'), null);
  assert.match(summarise(where.state, 'requirements'), /Still to answer: "லொகேஷன்/);
});
