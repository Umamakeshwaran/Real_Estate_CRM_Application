import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceCheck, buyerTds, checkCall, consentState, seriesOk, type CallingSettings, type Consent } from '../src/compliance.ts';
import { normalisePhone } from '../src/lib.ts';
import { greeting, parseBudget, parseType, scriptedReply, type Ctx, type State, globalIntent } from '../src/dialogue.ts';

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
test('types', () => { assert.equal(parseType('2 BHK flat in Adyar'), 'apartments'); assert.equal(parseType('மனை வேண்டும்'), 'plots'); assert.equal(parseType('एक विला'), 'villas'); });

const ctx = (language: string, purpose: Ctx['purpose'] = 'requirements'): Ctx => ({ company: 'Manai', clientName: 'Priya', purpose, language, project: null, appointment: 'Friday' });
const run = (c: Ctx, lines: string[]) => { let s: State = { step: 0 }, end = false; for (const l of lines) { assert.equal(end, false, `ended before "${l}"`); const r = scriptedReply(c, s, l); s = r.state; end = r.end; } return { s, end }; };
test('the opening says it is automated and how to stop', () => { assert.match(greeting(ctx('en')), /automated.*stop.*agent/s); assert.match(greeting(ctx('hi')), /स्वचालित/); assert.match(greeting(ctx('ta')), /தானியங்கி/); });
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
