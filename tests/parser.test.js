import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDaily, parseAddWorker, detectIntent, tokenize, applyCorrection, parseAmount, isYes, isNo, resolvePlaceholder } from '../src/lib/parser.js';
import { parseWorkerQuery, continueWorkerQuery } from '../src/lib/worker.js';
import { translit } from '../src/lib/translit.js';

const workers = [
  { id: 'w1', name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550 },
  { id: 'w2', name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550 },
  { id: 'w3', name: 'Pappu', nameHi: 'पप्पू', rate: 450 },
  { id: 'w4', name: 'Shyam Lal', nameHi: 'श्याम लाल', rate: 600 },
  { id: 'w5', name: 'Kamla Devi', nameHi: 'कमला देवी', rate: 450 },
];
const withTwoRamesh = [...workers, { id: 'w6', name: 'Ramesh Kumar', nameHi: 'रमेश कुमार', rate: 500 }];
const today = '2026-11-28';

test('transliterates Devanagari', () => {
  assert.equal(translit('रमेश'), 'ramesh');
  assert.equal(translit('पप्पू'), 'pappoo');
  assert.equal(translit('एडवांस'), 'edvaans');
  assert.equal(translit('कमला'), 'kamlaa');
  assert.equal(translit('मंगलवार'), 'mangalvaar');
  assert.equal(translit('हज़ार'), 'hazaar');
});

test('Roman Hinglish daily entry', () => {
  const p = parseDaily('Aaj Ramesh, Suresh aur Pappu aaye. Pappu half-day. Suresh ko 500 advance diya.', workers, { today });
  assert.equal(p.items.w1.status, 'full');
  assert.equal(p.items.w2.status, 'full');
  assert.equal(p.items.w3.status, 'half');
  assert.equal(p.items.w2.advance, 500);
  assert.deepEqual(p.unmentioned.sort(), ['w4', 'w5']);
  assert.equal(p.date, today);
});

test('Devanagari output from Chrome, no punctuation', () => {
  const p = parseDaily('आज रमेश सुरेश और पप्पू आए पप्पू हाफ डे सुरेश को 500 एडवांस दिया', workers, { today });
  assert.equal(p.items.w1.status, 'full');
  assert.equal(p.items.w3.status, 'half');
  assert.equal(p.items.w2.advance, 500);
});

test('number words and absent', () => {
  const p = parseDaily('Shyam nahi aaya, Kamla ko paanch sau advance diya', workers, { today });
  assert.equal(p.items.w4.status, 'absent');
  assert.equal(p.items.w5.advance, 500);
  const q = parseDaily('कमला को डेढ़ हज़ार एडवांस', workers, { today });
  assert.equal(q.items.w5.advance, 1500);
});

test('baaki sab aaye', () => {
  const p = parseDaily('Pappu chhutti pe tha, baaki sab aaye', workers, { today });
  assert.equal(p.items.w3.status, 'absent');
  for (const id of ['w1', 'w2', 'w4', 'w5']) assert.equal(p.items[id].status, 'full', id);
});

test('kal means yesterday', () => {
  const p = parseDaily('kal Ramesh nahi aaya', workers, { today });
  assert.equal(p.date, '2026-11-27');
});

test('two Rameshs are ambiguous, full name resolves', () => {
  const p = parseDaily('Ramesh aur Suresh aaye', withTwoRamesh, { today });
  assert.equal(p.ambiguous.length, 1);
  assert.deepEqual(p.ambiguous[0].candidates.sort(), ['w1', 'w6']);
  const r = resolvePlaceholder(p, p.ambiguous[0].key, 'w6');
  assert.equal(r.items.w6.status, 'full');
  const q = parseDaily('Ramesh Kumar aaya', withTwoRamesh, { today });
  assert.equal(q.ambiguous.length, 0);
  assert.equal(q.items.w6.status, 'full');
});

test('unknown name is flagged', () => {
  const p = parseDaily('Gopal aur Pappu aaye', workers, { today });
  assert.equal(p.unknown.length, 1);
  assert.equal(p.unknown[0].name, 'Gopal');
  assert.equal(p.items.w3.status, 'full');
});

test('advance without amount asks for it', () => {
  const p = parseDaily('Suresh aaya, Suresh ko advance diya', workers, { today });
  assert.equal(p.items.w2.needsAmount, 'advance');
  assert.equal(parseAmount('paanch sau'), 500);
  assert.equal(parseAmount('दो हज़ार'), 2000);
});

test('big advance warning', () => {
  const p = parseDaily('Pappu ko 3000 advance', workers, { today });
  assert.ok(p.warnings.some((w) => w.code === 'big_advance'));
});

test('correction overlay', () => {
  const p = parseDaily('Ramesh aur Pappu aaye, Pappu half day', workers, { today });
  const c = parseDaily('Nahi, Pappu poora din tha', workers, { today });
  const m = applyCorrection(p, c);
  assert.equal(m.items.w3.status, 'full');
  assert.equal(m.items.w1.status, 'full');
});

test('intents', () => {
  assert.equal(detectIntent(tokenize('Naya mazdoor Gopal 500 rupaye roz')), 'add_worker');
  assert.equal(detectIntent(tokenize('Hafte ka hisaab dikhao')), 'settlement');
  assert.equal(detectIntent(tokenize('pichla hata do')), 'undo');
  assert.equal(detectIntent(tokenize('Sabka payment ho gaya')), 'all_paid');
  assert.equal(detectIntent(tokenize('सबका पेमेंट हो गया')), 'all_paid');
  assert.equal(detectIntent(tokenize('Ramesh aaya')), 'daily');
});

test('add worker by voice', () => {
  const a = parseAddWorker('Naya mazdoor Ramesh Yadav, 550 rupaye roz, number 98765 43210');
  assert.equal(a.name, 'Ramesh Yadav');
  assert.equal(a.rate, 550);
  assert.equal(a.phone, '9876543210');
  const b = parseAddWorker('नया मजदूर गोपाल 500 रुपए रोज नंबर 9876543210');
  assert.equal(b.nameHi, 'गोपाल');
  assert.equal(b.rate, 500);
  assert.equal(b.phone, '9876543210');
});

test('yes and worker queries', () => {
  assert.ok(isYes('haan save karo'));
  assert.ok(isYes('हाँ सेव करो'));
  assert.ok(!isYes('nahi, Pappu poora din tha'));
  assert.equal(parseWorkerQuery('Mera kitna paisa baaki hai?', today).intent, 'balance');
  assert.equal(parseWorkerQuery('Is hafte kitne din hue?', today).intent, 'days');
  const d = parseWorkerQuery('Main mangal ko bhi aaya tha', today);
  assert.equal(d.intent, 'dispute');
  assert.equal(d.date, '2026-11-24');
  assert.equal(parseWorkerQuery('मैं मंगलवार को भी आया था', today).intent, 'dispute');
});

test('speech: Hindi voice is picked, and no Hindi voice falls back to Roman', async () => {
  const { speechPlan, pickVoice } = await import('../src/lib/tts.js');
  const q = 'कौन सा रमेश? रमेश यादव या रमेश कुमार?';
  const rishi = { name: 'Rishi', lang: 'en-IN', localService: true };
  const lekha = { name: 'Lekha', lang: 'hi_IN', localService: true };
  const google = { name: 'Google हिन्दी', lang: 'hi-IN', localService: false };
  assert.equal(pickVoice([rishi, google, lekha], 'hi-IN').name, 'Lekha');
  const hi = speechPlan(q, 'hi-IN', [rishi, lekha]);
  assert.equal(hi.voice.name, 'Lekha');
  assert.ok(hi.text.includes('रमेश यादव') && !hi.text.includes('?'));
  const ro = speechPlan(q, 'hi-IN', [rishi]);
  assert.equal(ro.voice.name, 'Rishi');
  assert.equal(ro.lang, 'en-IN');
  assert.ok(/ramesh yaadav/i.test(ro.text) && !/[ऀ-ॿ?]/.test(ro.text), ro.text);
  assert.equal(speechPlan('Which Ramesh?', 'en-IN', [rishi]).text, 'Which Ramesh?');
});

test('AI parser: money without an amount is asked, not saved as zero', async () => {
  const { fromAI } = await import('../src/lib/understand.js');
  const ws = [{ id: 'w3', name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550 }, { id: 'w4', name: 'Pappu', nameHi: 'पप्पू', rate: 450 }];
  const p = fromAI({ date_offset: 0, items: [
    { workerId: 'w3', status: 'full', advance: 0, payment: 0, needsAmount: 'advance' },
    { workerId: 'w4', status: 'half', advance: 500, payment: 0, needsAmount: 'advance' },
  ] }, 'सुरेश को एडवांस दिया, पप्पू आधा दिन 500 एडवांस', ws, '2026-11-28');
  assert.equal(p.items.w3.needsAmount, 'advance');
  assert.equal(p.items.w4.needsAmount, null);
  assert.equal(p.items.w4.advance, 500);
  // an amount or a person the AI made up is never written
  const q = fromAI({ date_offset: 0, items: [
    { workerId: 'w3', heardName: 'सुरेश', status: null, deduction: 500 },
    { workerId: 'w4', heardName: 'पप्पू', status: 'full' },
  ] }, 'सुरेश के रुपये काट लो', ws, '2026-11-28');
  assert.equal(q.items.w3.deduction, 0);
  assert.equal(q.items.w4, undefined);
  // "paid" is a payment
  const r = fromAI({ date_offset: 0, items: [{ workerId: 'w4', heardName: 'Pappu', advance: 2500 }] }, 'Paid Pappu two thousand five hundred', ws, '2026-11-28');
  assert.equal(r.items.w4.payment, 2500);
});

// ---- real-life cases -------------------------------------------------------
const T29 = '2026-11-29'; // a Sunday
const crew = [
  { id: 'w1', name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550 }, { id: 'w3', name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550 },
  { id: 'w4', name: 'Pappu', nameHi: 'पप्पू', rate: 450 }, { id: 'w8', name: 'Ravi', nameHi: 'रवि', rate: 500 },
];
const only = (text) => { const p = parseDaily(text, crew, { today: T29 }); assert.equal(p.order.length, 1, text); return p.items[p.order[0]]; };

test('overtime, dedh and double hazri', () => {
  assert.equal(only('पप्पू ने 2 घंटे ओवरटाइम किया').otHours, 2);
  assert.equal(only('पप्पू ने 2 घंटे ओवरटाइम किया').advance, 0);
  assert.equal(only('पप्पू आया और डेढ़ घंटा ओवरटाइम').otHours, 1.5);
  assert.equal(only('Pappu aadha ghanta extra').otHours, 0.5);
  assert.equal(only('पप्पू की डेढ़ हाजिरी').extra, 0.5);
  assert.equal(only('पप्पू की डबल हाजिरी').extra, 1);
  assert.equal(only('पप्पू को डेढ़ सौ एडवांस').advance, 150);
});

test('deduction, kharchi for all, time and date are not money', () => {
  assert.equal(only('सुरेश के 100 रुपए काट लो').deduction, 100);
  assert.equal(only('सुरेश का 50 रुपए खाने का काटा').deduction, 50);
  const k = parseDaily('सबको 200 खर्ची दी', crew, { today: T29 });
  assert.ok(k.order.length === 4 && k.order.every((x) => k.items[x].advance === 200));
  assert.equal(only('पप्पू सुबह 8 बजे आया').advance, 0);
  const d = parseDaily('25 तारीख को सुरेश आया था', crew, { today: T29 });
  assert.equal(d.date, '2026-11-25');
  assert.equal(d.items.w3.advance, 0);
  assert.equal(parseDaily('सोमवार को सुरेश आया था', crew, { today: T29 }).date, '2026-11-23');
  assert.equal(only('रवि को 500 एडवांस').advance, 500); // a name, not Sunday
  assert.equal(only('पप्पू दोपहर तक था').status, 'half');
});

test('rain: site closed for all', () => {
  const p = parseDaily('आज बारिश की वजह से काम बंद था', crew, { today: T29 });
  assert.equal(p.order.length, 4);
  assert.ok(p.order.every((k) => p.items[k].status === 'closed'));
});

test('questions and commands never become attendance', () => {
  const intent = (t) => detectIntent(tokenize(t), { screen: 'today', workers: crew });
  assert.equal(intent('पप्पू का कितना बाकी है'), 'ask_worker');
  assert.equal(intent('आज कौन नहीं आया'), 'ask_who');
  assert.equal(intent('पप्पू की दिहाड़ी 600 कर दो'), 'set_rate');
  assert.equal(intent('पप्पू को हटा दो'), 'remove_worker');
  assert.equal(intent('पप्पू काम छोड़ गया'), 'remove_worker');
  assert.equal(intent('पिछला हटा दो'), 'undo');
  assert.equal(intent('आज पप्पू और सुरेश आए'), 'daily');
  assert.equal(intent('पप्पू को 500 दिहाड़ी का एडवांस दिया'), 'daily');
});

test('worker complaints and requests of every kind', () => {
  const cases = [
    ['मैं आज आया था', 'attendance', T29], ['मैं 25 तारीख को आया था', 'attendance', '2026-11-25'], ['मुझे कल छुट्टी लगा दी', 'attendance', '2026-11-28'],
    ['कल आधा दिन लगा दिया', 'fullday', '2026-11-28'], ['कल मैंने पूरा दिन किया था', 'fullday', '2026-11-28'],
    ['मैंने 200 एडवांस नहीं लिया', 'advance'], ['मेरे 100 रुपए क्यों काटे', 'deduction'], ['मुझे पैसे नहीं मिले', 'payment'],
    ['मेरी दिहाड़ी 600 तय हुई थी', 'rate'], ['कल 2 घंटे ओवरटाइम किया था', 'overtime', '2026-11-28'], ['मुझे 500 एडवांस चाहिए', 'advance_request'],
    ['कल नहीं आऊंगा', 'leave', '2026-11-30'], ['सोमवार को नहीं आऊंगा', 'leave', '2026-11-30'], ['काम करते चोट लग गई', 'injury'], ['कल मैं नहीं आया था', 'general'],
    ['mujhe 500 advance chahiye', 'advance_request'], ['Main kal bhi aaya tha', 'attendance', '2026-11-28'],
  ];
  for (const [text, kind, date] of cases) {
    const q = parseWorkerQuery(text, T29);
    assert.equal(q.intent, 'dispute', text);
    assert.equal(q.kind, kind, text);
    if (date) assert.equal(q.date, date, text);
  }
  assert.equal(parseWorkerQuery('मैंने 200 एडवांस नहीं लिया', T29).amount, 200);
  assert.equal(parseWorkerQuery('कल 2 घंटे ओवरटाइम किया था', T29).hours, 2);
  for (const [text, intent] of [['मेरा कितना बाकी है', 'balance'], ['मेरा एडवांस कितना है', 'advance'], ['मेरा रेट क्या है', 'rate'], ['पैसा कब मिलेगा', 'payday'], ['इस महीने कितने दिन हुए', 'month_days'], ['कल मेरी हाजिरी लगी', 'status'], ['मैंने चार दिन काम किया', 'days'], ['नमस्ते', 'help']]) assert.equal(parseWorkerQuery(text, T29).intent, intent, text);
});

test('worker complaint that is unclear is asked about', () => {
  const talk = (a, b) => continueWorkerQuery(parseWorkerQuery(a, T29), b, T29);
  assert.equal(parseWorkerQuery('मैं आया था', T29).intent, 'ask_date');
  assert.equal(talk('मैं आया था', 'सोमवार को').date, '2026-11-23');
  assert.equal(parseWorkerQuery('मेरा हिसाब गलत है', T29).intent, 'ask_kind');
  assert.equal(talk('मेरा हिसाब गलत है', 'हाजिरी की').intent, 'ask_date');
  assert.equal(talk('मेरा हिसाब गलत है', 'एडवांस ज्यादा लिखा है 300').amount, 300);
  assert.equal(talk('मुझे शिकायत करनी है', 'ठेकेदार गाली देता है').kind, 'general');
  assert.equal(talk('मुझे शिकायत करनी है', 'रहने दो').intent, 'cancelled');
  assert.equal(talk('मैं आया था', 'मेरा कितना बाकी है').intent, 'balance');
});

test('a new name is added only after its daily wage is said', async () => {
  const { questionsFor } = await import('../src/lib/readback.js');
  const { STR } = await import('../src/lib/i18n.js');
  const p = parseDaily('आज गोपाल आया', [], { today: '2026-12-06' });
  assert.equal(questionsFor(p, [], STR.hi, 'hi')[0].type, 'unknown');
  p.unknown[0].askRate = true;
  const q = questionsFor(p, [], STR.hi, 'hi')[0];
  assert.equal(q.type, 'newRate');
  assert.equal(q.text, 'गोपाल की रोज़ की मज़दूरी कितनी है?');
  for (const [said, rate] of [['छह सौ', 600], ['600 रुपए रोज़', 600], ['साढ़े पांच सौ', 550], ['haan 700 roz', 700]]) assert.equal(parseAmount(said), rate, said);
});

test('voice: Android repeats of the same sentence are joined, not doubled', async () => {
  globalThis.window = undefined;
  const { addFinal } = await import('../src/lib/voice.js');
  let f = [];
  for (const t of ['गोपाल', 'गोपाल आया', 'गोपाल आया']) f = addFinal(f, t);
  assert.deepEqual(f, ['गोपाल आया']);
  f = addFinal(addFinal([], 'आज गोपाल आया'), 'सुरेश को 500 एडवांस');
  assert.deepEqual(f, ['आज गोपाल आया', 'सुरेश को 500 एडवांस']);
  assert.deepEqual(addFinal(['हां'], '  '), ['हां']);
});

// ---- from the multi-agent voice review (parser stress test and dialogue test) ----
const crew2 = [
  { id: 'ry', name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550 }, { id: 'rk', name: 'Ramesh Kumar', nameHi: 'रमेश कुमार', rate: 500 },
  { id: 'su', name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550 }, { id: 'pa', name: 'Pappu', nameHi: 'पप्पू', rate: 450 },
  { id: 'mo', name: 'Mohan', nameHi: 'मोहन', rate: 500 }, { id: 'ka', name: 'Kamla Devi', nameHi: 'कमला देवी', rate: 450 },
  { id: 'sl', name: 'Shyam Lal', nameHi: 'श्याम लाल', rate: 700 },
];
const T7 = '2026-12-07';
const one = (text) => parseDaily(text, crew2, { today: T7 });

test('review: similar names are different people, close ones are asked about', async () => {
  const p = one('मोहन को 500 एडवांस सोहन को 300');
  assert.equal(p.items.mo.advance, 500);
  assert.equal(p.unknown[0].heard, 'सोहन');
  assert.equal(p.items[p.unknown[0].key].advance, 300);
  assert.equal(one('राकेश आया').unknown.length, 1); // not Ramesh
  const { closestWorker } = await import('../src/lib/parser.js');
  assert.equal(closestWorker('Prabhu', crew2)?.id, 'pa'); // Chrome wrote प्रभु for पप्पू: ask "did you mean Pappu?"
  assert.equal(one('पप्पू आया').items.pa.status, 'full'); // spelling variants still match
  assert.equal(one('कमला आई').items.ka.status, 'full');
  assert.equal(one('यादव आया').items.ry.status, 'full'); // surname alone
  assert.equal(one('शाम लाल आया').items.sl.status, 'full'); // Chrome wrote शाम for श्याम
  assert.equal(one('कुमार वाला रमेश आया').items.rk.status, 'full');
});

test('review: numbers 21-99 and "X nahi Y"', () => {
  assert.equal(parseAmount('तीन सौ पचहत्तर'), 375);
  assert.equal(parseAmount('तेईस'), 23);
  assert.equal(parseAmount('तीस'), 30);
  assert.equal(parseAmount('दो हजार तीन सौ पैंतालीस'), 2345);
  assert.equal(one('सुरेश को 300 नहीं 400 एडवांस').items.su.advance, 400);
});

test('review: attendance words people really use', () => {
  const ex = one('कमला को छोड़कर सब आए');
  assert.equal(ex.items.ka.status, 'absent');
  assert.equal(ex.items.su.status, 'full');
  assert.ok(Object.values(one('आज कोई नहीं आया').items).every((i) => i.status === 'absent'));
  assert.equal(one('सुरेश एब्सेंट').items.su.status, 'absent');
  assert.equal(one('सुरेश बीमार था').items.su.status, 'absent');
  assert.equal(one('सुरेश दोपहर के बाद चला गया').items.su.status, 'half');
  assert.equal(one('सुरेश जल्दी चला गया').items.su.status, 'half');
  assert.equal(one('सुरेश अपने गांव गया').items.su.status, 'absent');
  for (const t of ['सुरेश और पप्पू दोनों आए', 'सुरेश सीमेंट लेकर आया', 'सुरेश लेट आया']) assert.equal(one(t).unknown.length, 0, t);
  assert.equal(detectIntent(tokenize('पप्पू की मजदूरी 600 रुपए कर दो'), { workers: crew2 }), 'set_rate');
});

test('review: yes and no the way people say them', () => {
  for (const t of ['हो गया', 'हां ठीक है सेव कर दो', 'हां जी', 'ठीक है']) assert.ok(isYes(t), t);
  for (const t of ['ना', 'रुको', 'नहीं', 'गलत है']) assert.ok(isNo(t), t);
});

test('review: only absences said means everyone else came; the day is always read back', async () => {
  const { restOf, readbackText, rowsToSave } = await import('../src/lib/readback.js');
  const { STR } = await import('../src/lib/i18n.js');
  const db = { attendance: [] };
  const p = one('आज सुरेश नहीं आया');
  assert.equal(restOf(p, db).status, 'full');
  assert.ok(rowsToSave(p, db).filter((r) => r.status === 'full').length === crew2.length - 1);
  assert.ok(readbackText(p, crew2, STR.hi, 'hi', T7, db).includes('बाकी 6 लोग आए मानेंगे'));
  assert.equal(restOf(one('आज सुरेश आया'), db).status, 'absent');
  assert.ok(readbackText(one('आज सुरेश आया'), crew2, STR.hi, 'hi', T7, db).startsWith('आज सुरेश आया'));
  assert.ok(readbackText(one('कल सुरेश नहीं आया'), crew2, STR.hi, 'hi', T7, db).includes('कल'));
});

test('review: worker side in Hindi and Bhojpuri', () => {
  const k = (t) => { const q = parseWorkerQuery(t, T7); return q.intent === 'dispute' ? `dispute/${q.kind}` : q.intent; };
  assert.equal(k('मेरी दिहाड़ी कितनी है'), 'rate');
  assert.equal(k('मेरा हाथ कट गया'), 'dispute/injury');
  assert.equal(k('मैं गिर गया'), 'dispute/injury');
  assert.equal(k('मैं आज आया हूं'), 'status');
  assert.equal(k('ए हफ्ता केतना दिन भइल'), 'days');
  assert.equal(k('हम काल्ह आइल रहनी'), 'dispute/attendance');
  assert.equal(k('हमरा पइसा ना मिलल'), 'dispute/payment');
  assert.equal(k('हमरा 500 रुपया चाहीं'), 'dispute/advance_request');
  assert.equal(continueWorkerQuery(parseWorkerQuery('मुझे शिकायत करनी है', T7), 'कुछ नहीं', T7).intent, 'cancelled');
});

// ---- English and Bhojpuri (from the language review agents) ----
test('english: what people say is understood', () => {
  const p = (t) => parseDaily(t, crew2, { today: T7 });
  const ex = p('everyone came except Kamla');
  assert.equal(ex.items.ka.status, 'absent');
  assert.equal(ex.items.su.status, 'full');
  assert.equal(p("Suresh didn't come today").items.su.status, 'absent');
  assert.equal(p('Mohan came Pappu did not').items.pa.status, 'absent');
  assert.equal(p('Suresh fifteen hundred advance').items.su.advance, 1500);
  assert.equal(parseAmount('three hundred and fifty'), 350);
  assert.equal(parseAmount('two fifty'), 250);
  assert.equal(parseAmount('twenty five'), 25);
  const d = p('Suresh came on 5th');
  assert.equal(d.items.su.advance, 0);
  assert.equal(d.date, '2026-12-05');
  assert.equal(p('cut 100 from Suresh').items.su.deduction, 100);
  assert.equal(p('Mohan came today give him 200 advance').items.mo.advance, 200);
  assert.equal(p('Suresh 600 not 500 advance').items.su.advance, 600);
  assert.equal(p('Suresh was sick').items.su.status, 'absent');
  assert.equal(p('Pappu half an hour overtime').items.pa.otHours, 0.5);
  assert.equal(p('day before yesterday Suresh came').date, '2026-12-05');
  assert.ok(Object.values(p('nobody came today').items).every((i) => i.status === 'absent'));
  assert.ok(Object.values(p('no work today because of rain').items).every((i) => i.status === 'closed'));
  for (const t of ['Did Suresh come', 'Suresh was absent', 'both came']) assert.ok(!p(t).unknown.some((u) => ['did', 'was', 'both'].includes(u.name.toLowerCase())), t);
  const intent = (t) => detectIntent(tokenize(t), { workers: crew2 });
  assert.equal(intent('who did not come today'), 'ask_who');
  assert.equal(intent("what is Pappu's balance"), 'ask_worker');
  assert.equal(intent('how much does Pappu have left'), 'ask_worker');
  assert.equal(intent('everyone has been paid'), 'all_paid');
  assert.equal(intent('Pappu daily wage 600'), 'set_rate');
  assert.equal(intent('Pappu left the job'), 'remove_worker');
  assert.equal(intent('delete the last entry'), 'undo');
  for (const t of ['yeah', 'correct', 'ok save it', 'go ahead']) assert.ok(isYes(t), t);
  for (const t of ['wrong', 'not correct', 'stop', 'nope']) assert.ok(isNo(t), t);
});

test('english: worker side', () => {
  const k = (t) => { const q = parseWorkerQuery(t, T7); return q.intent === 'dispute' ? `dispute/${q.kind}` : q.intent; };
  assert.equal(k('how much is pending'), 'balance');
  assert.equal(k('how many days this week'), 'days');
  assert.equal(k('what is my rate'), 'rate');
  assert.equal(k('when will I get paid'), 'payday');
  assert.equal(k('I came on Monday too'), 'dispute/attendance');
  assert.equal(k('I did not get my money'), 'dispute/payment');
  assert.equal(k('I need 500 advance'), 'dispute/advance_request');
  assert.equal(k('I got hurt'), 'dispute/injury');
  assert.equal(k('my hand is cut'), 'dispute/injury');
  assert.equal(k('I will not come tomorrow'), 'dispute/leave');
  assert.equal(parseWorkerQuery('my rate is 600 not 500', T7).amount, 600);
});

test('bhojpuri: thekedar side', () => {
  const p = (t) => parseDaily(t, crew2, { today: T7 });
  assert.equal(p('सुरेश के दू सौ खर्चा दिहनी').items.su.advance, 200);
  assert.equal(parseAmount('छव सौ'), 600);
  assert.equal(parseAmount('अढ़ाई सौ'), 250);
  assert.equal(parseAmount('दू हजार'), 2000);
  const ex = p('कमला के छोड़ के सब आइल');
  assert.equal(ex.items.ka.status, 'absent');
  assert.equal(ex.items.su.status, 'full');
  assert.notEqual(detectIntent(tokenize('कमला के छोड़ के सब आइल'), { workers: crew2 }), 'remove_worker');
  assert.equal(p('सुरेश आज ना अइलें').items.su.status, 'absent');
  assert.equal(p('सुरेश नइखे आइल').items.su.status, 'absent');
  assert.equal(p('आज सब लोग आइल बा').unknown.length, 0);
  assert.ok(Object.values(p('केहू ना आइल').items).every((i) => i.status === 'absent'));
  assert.ok(Object.values(p('बरखा के चलते काम बंद रहल').items).every((i) => i.status === 'closed'));
  assert.equal(p('सोमार के सुरेश आइल').date, '2026-11-30');
  assert.equal(p('सुक के गोपाल आइल').date, '2026-12-04');
  assert.equal(p('काल्हु सुरेश आइल').date, '2026-12-06');
  assert.equal(p('पप्पू दुपहरिया ले रहल').items.pa.status, 'half');
  assert.ok(isYes('हो गइल'));
  assert.ok(isNo('नइखे'));
  assert.equal(detectIntent(tokenize('सुरेश के पूरा हिसाब चुकता क दिहनी'), { workers: crew2 }), 'settle_one');
  assert.equal(detectIntent(tokenize('आज के ना आइल'), { workers: crew2 }), 'ask_who');
});

test('bhojpuri: worker side and messages', async () => {
  const k = (t) => { const q = parseWorkerQuery(t, T7); return q.intent === 'dispute' ? `dispute/${q.kind}` : q.intent; };
  assert.equal(k('काल्ह हम पूरा दिन काम कइनी'), 'dispute/fullday');
  assert.equal(k('काल्ह दू घंटा ओवरटाइम कइनी'), 'dispute/overtime');
  assert.equal(k('हमार 100 रुपया काहे कटल'), 'dispute/deduction');
  assert.equal(k('काल्ह हम ना आइब'), 'dispute/leave');
  assert.equal(k('हमार रेट का बा'), 'rate');
  assert.equal(k('हम आज आइल बानी'), 'status');
  assert.equal(continueWorkerQuery(parseWorkerQuery('मुझे शिकायत करनी है', T7), 'रहे द', T7).intent, 'cancelled');
  const { workerReply } = await import('../src/lib/ledger.js');
  const w = { id: 'w', name: 'Pappu', nameHi: 'पप्पू', rate: 450, language: 'bho' };
  const db = { attendance: [{ workerId: 'w', date: T7, status: 'half' }], money: [] };
  assert.ok(workerReply(db, w, 'disputeOk', T7, { kind: 'attendance', date: T7 }).text.includes('मान गइलें'));
  assert.ok(workerReply(db, w, 'days', T7).text.includes('आधा दिन'));
  assert.ok(!/मेरा|मैं|किया था/.test(workerReply(db, w, 'help', T7).text));
});

test('a two-word new name is one person, and a name said alone is asked about', () => {
  const p = parseDaily('राम रहीम आया', crew2, { today: T7 });
  assert.equal(p.unknown.length, 1);
  assert.equal(p.unknown[0].heard, 'राम रहीम');
  assert.equal(p.items[p.unknown[0].key].status, 'full');
  assert.equal(parseDaily('ram raheem aaya', crew2, { today: T7 }).unknown[0].name, 'Ram Rahim');
  const two = parseDaily('राम और रहीम आए', crew2, { today: T7 });
  assert.equal(two.unknown.length, 2); // "and" means two people
  const alone = parseDaily('राम रहीम', crew2, { today: T7 });
  assert.equal(alone.unknown[0].heard, 'राम रहीम');
  assert.ok(alone.understood);
  // a known worker next to a new name stays separate
  const mix = parseDaily('पप्पू भोला आए', crew2, { today: T7 });
  assert.equal(mix.items.pa.status, 'full');
  assert.equal(mix.unknown[0].heard, 'भोला');
  // "जोड़ो" is transliterated as "joro"
  assert.equal(tokenize('जोड़ो')[0].k, 'joro');
});

test('audit fixes: dates, names, safe commands', () => {
  const T = '2026-12-07'; // a Monday
  // a short day name before "को" is the day, never a new worker
  const m = parseDaily('मंगल को सुरेश आया था', workers, { today: T });
  assert.equal(m.date, '2026-12-01');
  assert.equal(m.unknown.length, 0);
  // "आज नहीं कल": that "not" only fixes the day
  const k = parseDaily('आज नहीं कल सुरेश आया', workers, { today: T });
  assert.equal(k.date, '2026-12-06');
  assert.equal(k.items.w2.status, 'full');
  // two days in one entry: said in the read-back
  assert.ok(parseDaily('कल सुरेश आया आज नहीं आया', workers, { today: T }).warnings.some((x) => x.code === 'two_dates'));
  assert.equal(parseDaily('सुरेश 5/12 को आया', workers, { today: T }).date, '2026-12-05');
  // Kamal is not Kamla Devi; Suresh Kumar is not Suresh Pal; "दोनों रमेश" is both
  assert.equal(parseDaily('कमल आया', workers, { today: T }).items.w5, undefined);
  assert.equal(parseDaily('सुरेश कुमार आया', workers, { today: T }).items.w2, undefined);
  const both = parseDaily('दोनों रमेश आए', withTwoRamesh, { today: T });
  assert.equal(both.items.w1.status, 'full');
  assert.equal(both.items.w6.status, 'full');
  // Bhojpuri nickname and numbers; "राम दास" is a name, not ₹10
  assert.equal(parseDaily('पप्पुआ ना आइल', workers, { today: T }).items.w3.status, 'absent');
  assert.equal(parseAmount('बाइस सौ'), 2200);
  assert.deepEqual(parseDaily('राम दास आया', workers, { today: T }).unknown.map((u) => u.name), ['Ram Das']);
  // "एक मिनट" is not ₹1; "सुरेश को एडवांस नहीं दिया" asks nothing
  assert.equal(parseAmount('एक मिनट रुको'), null);
  assert.equal(parseDaily('सुरेश को एडवांस नहीं दिया', workers, { today: T }).items.w2?.needsAmount ?? null, null);
  // questions and "not" never pay anyone; cancel words are a no
  const d = (s, screen = 'today') => detectIntent(tokenize(s), { screen, workers });
  assert.equal(d('क्या सबका हिसाब हो गया'), 'daily');
  assert.equal(d('सबको पैसा नहीं दिया'), 'daily');
  assert.equal(d('सबका पेमेंट हो गया'), 'all_paid');
  assert.equal(d('सुरेश का हिसाब चुकता नहीं हुआ'), 'daily');
  assert.equal(d('पप्पू का पेमेंट हो गया', 'settle'), 'settle_one');
  assert.equal(d('Pappu wapas aaya'), 'daily');
  assert.equal(d('पिछली एंट्री हटा दो'), 'undo');
  assert.equal(d('क्या पप्पू को 500 दिए थे'), 'ask_worker');
  assert.equal(isYes('रद्द करो'), false);
  assert.equal(isNo('रद्द करो'), true);
  assert.equal(isNo('रहे दीं'), true);
});

test('audit fixes: worker side', () => {
  const T = '2026-12-07';
  const me = { self: { name: 'Ramesh Yadav' } };
  assert.equal(parseWorkerQuery('सुरेश का कितना बाकी है', T, me).intent, 'other_worker');
  assert.equal(parseWorkerQuery('अरे बता ना कितना बाकी है मेरा', T, me).intent, 'balance');
  assert.equal(parseWorkerQuery('मैं कल आऊंगा', T, me).intent, 'noted');
  const leave = parseWorkerQuery('परसों गांव जाना है', T, me);
  assert.equal(leave.kind, 'leave');
  assert.equal(leave.date, '2026-12-09');
  const fix = parseWorkerQuery('मैं आज नहीं कल आया था', T, me);
  assert.equal(fix.kind, 'attendance');
  assert.equal(fix.date, '2026-12-06');
  assert.equal(parseWorkerQuery('हमार अंगुरी कट गइल', T, me).kind, 'injury');
  assert.equal(parseWorkerQuery('पेमेंट कहिया मिली', T, me).intent, 'payday');
  const ask = parseWorkerQuery('मेरा हिसाब गलत है', T, me);
  assert.equal(continueWorkerQuery(ask, 'एडवांस', T, me).kind, 'advance');
  assert.equal(continueWorkerQuery(parseWorkerQuery('मेरी हाजिरी गलत है', T, me), 'छोड़िए', T, me).intent, 'cancelled');
});

test('audit fixes: give (दे) is not a day, from <name>, Bhojpuri "आ"', () => {
  const T = '2026-12-07';
  const crew = [...workers, { id: 'w7', name: 'Salim', nameHi: 'सलीम', rate: 500 }];
  for (const s of ['सुरेश को 500 दे दिया', 'सुरेश के पाँच सौ दे देनी', 'Suresh ko 500 de diya']) assert.equal(parseDaily(s, crew, { today: T }).items.w2.advance, 500, s);
  assert.equal(parseDaily('सुरेश हाफ डे', crew, { today: T }).items.w2.status, 'half');
  assert.equal(parseDaily('Salim did double shift, cut 100 rupees from Suresh', crew, { today: T }).items.w2.deduction, 100);
  assert.equal(parseDaily('Salim ko two and a half thousand advance', crew, { today: T }).items.w7.advance, 2500);
  assert.equal(parseDaily('Salim worked till lunch', crew, { today: T }).items.w7.status, 'half');
  assert.deepEqual(parseDaily('आज मुकेश आ सलीम आइल', crew, { today: T }).unknown.map((u) => u.name), ['Mukesh']);
  assert.equal(parseDaily('सुरेश सुबह 9 बजे आया शाम 6 बजे गया', crew, { today: T }).items.w2.status, 'full');
  assert.equal(parseDaily('सुरेश 2 बजे चला गया', crew, { today: T }).items.w2.status, 'half');
  assert.equal(detectIntent(tokenize('सलीम के कै दिन भइल'), { workers: crew }), 'ask_worker');
  assert.equal(detectIntent(tokenize('गोपाल का कितना बाकी है'), { workers: crew }), 'ask_worker');
});

test('real Chrome speech: how it writes numbers, overtime and names', () => {
  const T = '2026-12-07';
  const crew = [...workers, { id: 'w7', name: 'Mohan', nameHi: 'मोहन', rate: 500 }, { id: 'w8', name: 'Gopal', nameHi: 'गोपाल', rate: 500 }];
  const p = (s) => parseDaily(s, crew, { today: T });
  assert.equal(p('पप्पू को7:30 सौ एडवांस').items.w3.advance, 750);
  assert.equal(p('पप्पू को साढ़े 7 सौ एडवांस').items.w3.advance, 750);
  const seven = p('सुरेश को सात सौ दिए');
  assert.equal(seven.date, T); // सात is 700, not Saturday
  assert.equal(seven.items.w2.advance, 700);
  assert.equal(p('Gopal ko ful payment 3000500').items.w8.payment, 3500);
  assert.equal(p('गोपाल को 5 सो रुपए दिए').items.w8.advance, 500);
  const ot = p('मोहन ने 2 घंटे और टाइम किया');
  assert.equal(ot.items.w7.status, 'full');
  assert.equal(ot.items.w7.otHours, 2);
  assert.equal(p('श्यामलाल आया').items.w4.status, 'full');
  assert.equal(p('मोहन आज न आईलैंड').items.w7.status, 'absent');
  assert.equal(p('cal Pappu nahin aaya tha').date, '2026-12-06');
  assert.equal(parseAmount('7:30'), 750);
  assert.equal(p('गोपाल को फुल पेमेंट कर दिया 3500').items.w8.payment, 3500);
});

test('a second "बाकी सब आए" keeps the half days saved earlier that day', async () => {
  const { rowsToSave } = await import('../src/lib/readback.js');
  const T = '2026-12-07';
  const db = { workers, money: [], attendance: [{ workerId: 'w2', date: T, status: 'half' }, { workerId: 'w3', date: T, status: 'half' }] };
  const rows = rowsToSave(parseDaily('बाकी सब आए', workers, { today: T }), db);
  assert.equal(rows.some((r) => r.workerId === 'w2' || r.workerId === 'w3'), false);
  assert.ok(rows.some((r) => r.workerId === 'w1' && r.status === 'full'));
  // named only for money: his saved half day stays, the ₹500 is added
  const pa = rowsToSave(parseDaily('सब आए पप्पू को 500 एडवांस', workers, { today: T }), db).find((r) => r.workerId === 'w3');
  assert.equal(pa.status, undefined);
  assert.equal(pa.advance, 500);
  // named with a status: that is a real change
  assert.equal(rowsToSave(parseDaily('सब आए पप्पू भी पूरा दिन', workers, { today: T }), db).find((r) => r.workerId === 'w3').status, 'full');
  // "everyone else came" is the rest, not a worker named "Else"
  assert.equal(parseDaily('Everyone else came', workers, { today: T }).unknown.length, 0);
});

test('disputes by voice: a "not" is read with what it belongs to', async () => {
  const { decideDispute } = await import('../src/lib/disputeVoice.js');
  const d = (s, k = 'attendance') => decideDispute(s, k).action;
  for (const s of ['कोई बात नहीं मान लो', 'मान लो झूठ नहीं बोल रहा', 'he is not lying, he came', 'no problem, accept it', 'हाँ उसने एडवांस नहीं लिया', 'मंजूर है', 'that is true, he came']) assert.equal(d(s), 'accept', s);
  for (const s of ['मंजूर नहीं', 'सही नहीं है', 'I do not agree', 'not true', 'हम ना मानब', 'मना कर दो', 'नहीं', 'he is lying']) assert.equal(d(s), 'reject', s);
  assert.equal(d('yes I did not give him the advance', 'advance'), 'accept');
  assert.equal(d('पता नहीं'), 'ask');
  assert.equal(d('नहीं', 'injury'), 'seenOnly');
  assert.equal(decideDispute('पांच सौ नहीं तीन सौ दे दो', 'advance_request').amount, 300);
  // the thekedar defending his entry, or denying the day, is a no
  for (const [s2, k] of [['बिल्कुल नहीं', 'attendance'], ['आधा दिन भी नहीं', 'attendance'], ['मैंने पैसे दे दिए थे', 'payment'], ['सही काटा था', 'deduction'], ['500 ही मिलेगा', 'rate'], ['हाँ वो नहीं आया था', 'attendance'], ['हाँ उस दिन छुट्टी पर था', 'attendance'], ['अभी नहीं', 'advance_request'], ['he did not come', 'attendance']]) assert.equal(d(s2, k), 'reject', s2);
  assert.equal(decideDispute('नहीं आधा दिन था', 'attendance').half, true);
  assert.equal(d('हां वो सही बोल रहा है एडवांस नहीं दिया था', 'advance'), 'accept');
});
