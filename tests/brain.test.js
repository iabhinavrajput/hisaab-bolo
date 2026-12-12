// The AI brain's answers are checked before they touch the khata, and the summaries add up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toDraft, draftForAI, inSpeech } from '../src/lib/brain.js';
import { restOf, rowsToSave } from '../src/lib/readback.js';
import { runs, workerMoney, crewMoney, crewDays, monthGrid } from '../src/lib/insights.js';
import { summaryText, dayText, workerReply } from '../src/lib/ledger.js';
import { parseWorkerQuery } from '../src/lib/worker.js';
import { detectIntent, tokenize } from '../src/lib/parser.js';

const T = '2026-12-12'; // a Saturday
const workers = [
  { id: 'w1', name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550 },
  { id: 'w2', name: 'Ramesh Kumar', nameHi: 'रमेश कुमार', rate: 500 },
  { id: 'w3', name: 'Suresh', nameHi: 'सुरेश', rate: 500 },
  { id: 'w4', name: 'Pappu', nameHi: 'पप्पू', rate: 450 },
];
const db0 = () => ({ workers: structuredClone(workers), attendance: [], money: [], disputes: [], messages: [] });
const item = (x) => ({ workerId: null, candidates: [], heardName: '', status: null, advance: 0, payment: 0, deduction: 0, otHours: 0, extraHazri: 0, needsAmount: null, ...x });

test('AI entry: names mapped, two Rameshes asked, rest absent', () => {
  const said = 'आज रमेश, सुरेश और गोपाल आए पप्पू हाफ डे सुरेश को तीन सौ एडवांस';
  const p = toDraft({ action: 'entry', date: T, others: 'absent', items: [
    item({ candidates: ['w1', 'w2'], heardName: 'रमेश', status: 'full' }),
    item({ workerId: 'w3', heardName: 'सुरेश', status: 'full', advance: 300 }),
    item({ heardName: 'गोपाल', nameRoman: 'Gopal', status: 'full' }),
    item({ workerId: 'w4', heardName: 'पप्पू', status: 'half' }),
  ] }, workers, T, said);
  assert.equal(p.source, 'ai');
  assert.equal(p.ambiguous.length, 1);
  assert.deepEqual(p.ambiguous[0].candidates, ['w1', 'w2']);
  assert.equal(p.unknown[0].name, 'Gopal');
  assert.equal(p.items.w3.advance, 300);
  assert.equal(p.items.w4.status, 'half');
  assert.deepEqual(p.unmentioned, ['w1', 'w2']);
  assert.equal(restOf(p, db0()).status, 'absent');
});

test('AI entry guards: no made-up worker, no unsaid amount, no "sab" listing', () => {
  const p = toDraft({ action: 'entry', date: T, others: 'present', items: [
    item({ workerId: 'w3', heardName: 'सुरेश', advance: 700 }), // 700 never said
    item({ workerId: 'w4', heardName: 'मोहन', status: 'full' }), // not said at all
    item({ workerId: 'w1', heardName: 'सब', status: 'full' }), // "सब" is not a name
  ] }, workers, T, 'सुरेश को एडवांस दिया बाकी सब आए');
  assert.equal(p.items.w3.advance, 0);
  assert.equal(p.items.w3.needsAmount, 'advance');
  assert.ok(!p.items.w4);
  assert.ok(!p.items.w1);
  assert.equal(restOf(p, db0()).status, 'full');
});

test('AI reads a misheard name ("रमेस यादो") as the worker', () => {
  const p = toDraft({ action: 'entry', date: T, others: 'none', items: [item({ workerId: 'w1', heardName: 'रमेस यादो', status: 'full' })] }, workers, T, 'रमेस यादो आया');
  assert.equal(p.items.w1.status, 'full');
  assert.ok(inSpeech('रमेस यादो', 'आज रमेस यादो आया'));
  assert.ok(!inSpeech('मोहन', 'आज रमेस यादो आया'));
});

test('AI fix keeps the draft and changes only what was said', () => {
  const said = 'पप्पू हाफ डे सुरेश को 300 एडवांस';
  const p = toDraft({ action: 'entry', date: T, others: 'none', items: [item({ workerId: 'w4', heardName: 'पप्पू', status: 'half' }), item({ workerId: 'w3', heardName: 'सुरेश', advance: 300 })] }, workers, T, said);
  const seen = draftForAI(p, workers);
  assert.equal(seen.items.length, 2);
  const fix = toDraft({ action: 'fix', date: T, others: 'none', items: [item({ workerId: 'w4', status: 'full' }), item({ workerId: 'w3', advance: 300 })] }, workers, T, 'नहीं पप्पू पूरा दिन था', p);
  assert.equal(fix.items.w4.status, 'full');
  assert.equal(fix.items.w3.advance, 300); // the amount from the first sentence is kept
  const rows = rowsToSave(fix, db0());
  assert.equal(rows.length, 2);
});

test('AI dates: a future day is not written, a far past day falls back to today', () => {
  assert.equal(toDraft({ date: '2026-12-13', others: 'none', items: [item({ workerId: 'w3', heardName: 'सुरेश', status: 'full' })] }, workers, T, 'कल सुरेश आएगा').future, true);
  assert.equal(toDraft({ date: '2020-01-01', others: 'none', items: [item({ workerId: 'w3', heardName: 'सुरेश', status: 'full' })] }, workers, T, 'सुरेश आया').date, T);
});

test('summaries: money bars, runs and the spoken words', () => {
  const db = db0();
  for (const [d, s] of [['2026-12-07', 'full'], ['2026-12-08', 'full'], ['2026-12-09', 'absent'], ['2026-12-10', 'half'], ['2026-12-11', 'full']]) db.attendance.push({ workerId: 'w4', date: d, status: s });
  db.money.push({ workerId: 'w4', date: '2026-12-08', type: 'advance', amount: 300 });
  db.money.push({ workerId: 'w3', date: '2026-12-08', type: 'advance', amount: 800 }); // Suresh took more than he earned
  const m = workerMoney(db, db.workers[3], 'all', T);
  assert.equal(m.days, 3.5);
  assert.equal(m.earned, 1575);
  assert.equal(m.due, 1275);
  const c = crewMoney(db, T);
  assert.equal(c.due, 1275);
  assert.equal(c.owed, 800);
  assert.equal(c.withOwe, 1);
  assert.equal(c.clear, 2);
  const r = runs(db, db.workers[3], '2026-12-07', '2026-12-11');
  assert.deepEqual(r.map((x) => [x.kind, x.days]), [['came', 2], ['away', 1], ['came', 2]]);
  assert.equal(crewDays(db, T, 7).find((d) => d.date === '2026-12-10').half, 1);
  assert.equal(monthGrid(db, db.workers[3], '2026-12').length, 31);
  assert.match(summaryText(db, db.workers[3], 'all', T), /₹1,275 बाकी/);
  assert.match(summaryText(db, db.workers[2], 'all', T), /₹800 ज़्यादा/);
  assert.match(dayText(db, db.workers[3], '2026-12-08'), /पूरा दिन.*₹300 एडवांस/);
  assert.match(workerReply(db, { ...db.workers[3], language: 'bho' }, 'summary', T, { period: 'all' }).text, /बाकी बा/);
});

test('backup rules: "पूरा हिसाब बताओ" is the summary on both sides', () => {
  for (const s of ['पूरा हिसाब बताओ', 'कितना देना बाकी है', 'give me the full summary', 'अब तक कितना दिया']) assert.equal(detectIntent(tokenize(s), { screen: 'today', workers }), 'summary', s);
  assert.equal(detectIntent(tokenize('Hafte ka hisaab dikhao'), { screen: 'today', workers }), 'settlement');
  assert.equal(detectIntent(tokenize('पप्पू का पूरा हिसाब बताओ'), { screen: 'today', workers }), 'ask_worker');
  assert.equal(parseWorkerQuery('मेरा पूरा हिसाब बताओ', T).intent, 'summary');
  assert.equal(parseWorkerQuery('महीने का हिसाब बताओ', T).period, 'month');
  assert.equal(parseWorkerQuery('मेरा हिसाब गलत है', T).intent, 'ask_kind');
});

test('AI guessed one of two Rameshes from just "Ramesh": the app asks which one', () => {
  const said = 'Today Ramesh and Suresh came';
  const p = toDraft({ action: 'entry', date: T, others: 'absent', items: [
    item({ workerId: 'w1', heardName: 'Ramesh', status: 'full' }),
    item({ workerId: 'w3', heardName: 'Suresh', status: 'full' }),
  ] }, workers, T, said);
  assert.equal(p.ambiguous.length, 1);
  assert.deepEqual(p.ambiguous[0].candidates, ['w1', 'w2']);
  assert.equal(p.items.w1, undefined);
  // the full name is enough
  const q = toDraft({ action: 'entry', date: T, others: 'absent', items: [item({ workerId: 'w1', heardName: 'Ramesh Yadav', status: 'full' })] }, workers, T, 'Ramesh Yadav came');
  assert.equal(q.ambiguous.length, 0);
  assert.equal(q.items.w1.status, 'full');
});
