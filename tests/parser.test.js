import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDaily, parseAddWorker, detectIntent, tokenize, applyCorrection, parseAmount, isYes, resolvePlaceholder } from '../src/lib/parser.js';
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
  ] }, 'x', ws, '2026-11-28');
  assert.equal(p.items.w3.needsAmount, 'advance');
  assert.equal(p.items.w4.needsAmount, null);
  assert.equal(p.items.w4.advance, 500);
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
