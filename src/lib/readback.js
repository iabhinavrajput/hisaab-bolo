// Builds what the app asks and reads back after a spoken entry.
import { formatINR } from './ledger.js';

const hiName = (w) => (w.nameHi || w.name).split(' ')[0];
const enName = (w) => w.name.split(' ')[0];

export function questionsFor(parse, workers, t, lang) {
  const byId = (id) => workers.find((w) => w.id === id);
  const nm = lang === 'en' ? enName : hiName;
  const qs = [];
  for (const a of parse.ambiguous) {
    const cands = a.candidates.map(byId).filter(Boolean);
    qs.push({
      type: 'ambiguous', key: a.key,
      text: `${t.whichOne(lang === 'en' ? cands[0]?.name.split(' ')[0] : a.heard)} ${cands.map((w) => (lang === 'en' ? w.name : w.nameHi || w.name)).join(lang === 'en' ? ' or ' : ' या ')}?`,
      options: cands.map((w) => ({ id: w.id, label: lang === 'en' ? w.name : `${w.nameHi || w.name}` })),
    });
  }
  for (const u of parse.unknown) {
    const n = lang === 'en' ? u.name : u.heard;
    qs.push(u.askRate
      ? { type: 'newRate', key: u.key, name: u.name, heard: u.heard, text: t.newRate(n) }
      : { type: 'unknown', key: u.key, name: u.name, heard: u.heard, text: t.notInList(n) });
  }
  for (const key of parse.order) {
    const it = parse.items[key];
    if (!it.needsAmount || !it.workerId) continue;
    const w = byId(it.workerId);
    qs.push({ type: 'amount', key, moneyType: it.needsAmount, text: t.howMuch(nm(w), it.needsAmount === 'payment' ? t.payment.toLowerCase() : t.advance.toLowerCase()) });
  }
  return qs;
}

export function readbackText(parse, workers, t, lang, today, db) {
  const byId = (id) => workers.find((w) => w.id === id);
  const nm = lang === 'en' ? enName : hiName;
  const items = parse.order.map((k) => parse.items[k]).filter((it) => it.workerId);
  const present = items.filter((i) => i.status === 'full' || i.status === 'half');
  const half = items.filter((i) => i.status === 'half').map((i) => nm(byId(i.workerId)));
  const absent = items.filter((i) => i.status === 'absent').map((i) => nm(byId(i.workerId)));
  const adv = items.filter((i) => i.advance).map((i) => [nm(byId(i.workerId)), formatINR(i.advance)]);
  const pay = items.filter((i) => i.payment).map((i) => [nm(byId(i.workerId)), formatINR(i.payment)]);
  const ot = items.filter((i) => i.otHours).map((i) => [nm(byId(i.workerId)), i.otHours]);
  const more = items.filter((i) => i.extra).map((i) => [nm(byId(i.workerId)), 1 + i.extra]);
  const cut = items.filter((i) => i.deduction).map((i) => [nm(byId(i.workerId)), formatINR(i.deduction)]);
  const closed = items.length > 0 && items.every((i) => i.status === 'closed');
  const un = absentees(parse, db).length;
  const when = parse.date === today ? (lang === 'en' ? 'Today' : 'आज') : (lang === 'en' ? `On ${parse.date}` : `${parse.date} को`);
  const parts = [];
  if (lang === 'en') {
    if (present.length) parts.push(`${when} ${present.length} came.`);
    if (half.length) parts.push(`${half.join(', ')}: half day.`);
    if (absent.length) parts.push(`${absent.join(', ')}: absent.`);
    if (closed) parts.push(`${when} work was closed. Nobody is marked absent.`);
    for (const [n, h] of ot) parts.push(`${n}: ${h} hours overtime.`);
    for (const [n, x] of more) parts.push(`${n}: ${x} hazri.`);
    for (const [n, a] of cut) parts.push(`${a} deducted from ${n}.`);
    for (const [n, a] of adv) parts.push(`${a} advance to ${n}.`);
    for (const [n, a] of pay) parts.push(`${a} paid to ${n}.`);
    if (un) parts.push(`${un} not mentioned, marked absent.`);
    for (const w of parse.warnings.filter((x) => x.code === 'big_advance')) parts.push(t.bigAdvance(nm(byId(parse.items[w.key].workerId)), formatINR(w.amount)));
    parts.push('Save?');
  } else {
    if (present.length) parts.push(`${when} ${present.length} लोग आए।`);
    if (half.length) parts.push(`${half.join(', ')} आधा दिन।`);
    if (absent.length) parts.push(`${absent.join(', ')} नहीं आए।`);
    if (closed) parts.push(`${when} काम बंद था। किसी की छुट्टी नहीं लगेगी।`);
    for (const [n, h] of ot) parts.push(`${n} ${h} घंटे ओवरटाइम।`);
    for (const [n, x] of more) parts.push(`${n} ${x === 1.5 ? 'डेढ़' : x === 2 ? 'डबल' : x} हाज़िरी।`);
    for (const [n, a] of cut) parts.push(`${n} के ${a} कटेंगे।`);
    for (const [n, a] of adv) parts.push(`${n} को ${a} एडवांस।`);
    for (const [n, a] of pay) parts.push(`${n} को ${a} भुगतान।`);
    if (un) parts.push(`बाकी ${un} लोगों का नाम नहीं आया, उन्हें छुट्टी मानेंगे।`);
    for (const w of parse.warnings.filter((x) => x.code === 'big_advance')) parts.push(t.bigAdvance(nm(byId(parse.items[w.key].workerId)), formatINR(w.amount)));
    parts.push('सेव करें?');
  }
  return parts.join(' ');
}

// Workers who were not named get marked absent, but only when the entry was about
// attendance at all, and only if nothing is recorded for them on that date yet
// (a second entry like "Suresh ko 500 advance" must not wipe the morning's attendance).
export function absentees(parse, db) {
  const anyStatus = parse.order.some((k) => parse.items[k].status);
  if (!anyStatus) return [];
  return parse.unmentioned.filter((id) => !db.attendance.some((a) => a.workerId === id && a.date === parse.date));
}

// Rows to save: every mentioned worker, plus absentees.
export function rowsToSave(parse, db) {
  const rows = [];
  for (const k of parse.order) {
    const it = parse.items[k];
    if (!it.workerId) continue;
    rows.push({ workerId: it.workerId, status: it.status || undefined, advance: it.advance || 0, payment: it.payment || 0, deduction: it.deduction || 0, extra: it.extra || 0, otHours: it.otHours || 0 });
  }
  for (const id of absentees(parse, db)) rows.push({ workerId: id, status: 'absent' });
  return rows;
}
