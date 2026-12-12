// Builds what the app asks and reads back after a spoken entry.
import { formatINR } from './ledger.js';
import { closestWorker } from './parser.js';

const hiName = (w) => (!w ? '?' : (w.nameHi || w.name).split(' ')[0]);
const enName = (w) => (!w ? '?' : w.name.split(' ')[0]);

export function questionsFor(parse, workers, t, lang) {
  const byId = (id) => workers.find((w) => w.id === id);
  const nm = lang === 'en' ? enName : hiName;
  const qs = [];
  for (const a of parse.ambiguous) {
    const cands = a.candidates.map(byId).filter(Boolean);
    qs.push({
      type: 'ambiguous', key: a.key,
      text: `${t.whichOne(lang === 'en' ? cands[0]?.name.split(' ')[0] : /[a-z]/i.test(a.heard) ? (cands[0]?.nameHi || cands[0]?.name || a.heard).split(' ')[0] : a.heard)} ${cands.map((w) => (lang === 'en' ? w.name : w.nameHi || w.name)).join(lang === 'en' ? ' or ' : ' या ')}?`,
      options: cands.map((w) => ({ id: w.id, label: lang === 'en' ? w.name : `${w.nameHi || w.name}` })),
    });
  }
  for (const u of parse.unknown) {
    const n = lang === 'en' ? u.name : u.heard;
    const near = !u.askRate && !u.noSuggest ? closestWorker(u.name, workers) : null;
    if (u.askRate) qs.push({ type: 'newRate', key: u.key, name: u.name, heard: u.heard, text: t.newRate(n) });
    else if (near) qs.push({ type: 'unknown', key: u.key, name: u.name, heard: u.heard, suggest: near.id, suggestName: nm(near), text: t.notInListMaybe(n, nm(near)) });
    else qs.push({ type: 'unknown', key: u.key, name: u.name, heard: u.heard, text: t.notInList(n) });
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
  const short = lang === 'en' ? enName : hiName;
  // a worker that is not in this khata (an old draft) is never a crash
  const nm = (w) => (!w ? '?' : workers.some((x) => x !== w && !x.inactive && short(x) === short(w)) ? (lang === 'en' ? w.name : w.nameHi || w.name) : short(w));
  const big = parse.order.map((k) => parse.items[k]).filter((i) => { const w = byId(i.workerId); return w && i.advance > 3 * w.rate; }).map((i) => ({ key: i.key, amount: i.advance }));
  // a deduction over 3 days' wage, or a payment over a month's wage, is read back with a warning
  const bigOther = [];
  for (const i of parse.order.map((k) => parse.items[k])) {
    const w = byId(i.workerId);
    if (!w) continue;
    if (i.deduction > 3 * w.rate) bigOther.push({ w, amount: i.deduction, kind: 'deduction' });
    if (i.payment > 30 * w.rate) bigOther.push({ w, amount: i.payment, kind: 'payment' });
  }
  const items = parse.order.map((k) => parse.items[k]).filter((it) => it.workerId);
  const rest = restOf(parse, db);
  const present = items.filter((i) => i.status === 'full' || i.status === 'half');
  const came = present.length + (rest.status === 'full' ? rest.ids.length : 0);
  const half = items.filter((i) => i.status === 'half').map((i) => nm(byId(i.workerId)));
  const absent = items.filter((i) => i.status === 'absent').map((i) => nm(byId(i.workerId)));
  const adv = items.filter((i) => i.advance).map((i) => [nm(byId(i.workerId)), formatINR(i.advance)]);
  const pay = items.filter((i) => i.payment).map((i) => [nm(byId(i.workerId)), formatINR(i.payment)]);
  const ot = items.filter((i) => i.otHours).map((i) => [nm(byId(i.workerId)), i.otHours]);
  const more = items.filter((i) => i.extra).map((i) => [nm(byId(i.workerId)), 1 + i.extra]);
  const cut = items.filter((i) => i.deduction).map((i) => [nm(byId(i.workerId)), formatINR(i.deduction)]);
  const closed = items.length > 0 && items.every((i) => i.status === 'closed');
  const un = rest.status === 'absent' ? rest.ids.length : 0;
  const restCame = rest.status === 'full' ? rest.ids.length : 0;
  const when = parse.date === today ? (lang === 'en' ? 'Today' : 'आज') : prettyDay(parse.date, today, lang);
  const parts = [];
  // the day is always said, so an entry for yesterday is never saved as today unheard
  if (!came && !closed && parse.date !== today) parts.push(`${when}:`);
  if (lang === 'en') {
    const names = present.map((i) => nm(byId(i.workerId)));
    if (came) parts.push(came <= 5 && !restCame ? `${when} ${names.join(', ')} came.` : `${when} ${came} ${came === 1 ? 'person' : 'people'} came.`);
    if (half.length) parts.push(`${half.join(', ')}: half day.`);
    if (absent.length) parts.push(`${absent.join(', ')}: absent.`);
    if (closed) parts.push(`${when} work was closed. Nobody is marked absent.`);
    for (const [n, h] of ot) parts.push(`${n}: ${h} hours overtime.`);
    for (const [n, x] of more) parts.push(`${n}: ${x} hazri.`);
    for (const [n, a] of cut) parts.push(`${a} deducted from ${n}.`);
    for (const [n, a] of adv) parts.push(`${a} advance to ${n}.`);
    for (const [n, a] of pay) parts.push(`${a} paid to ${n}.`);
    if (un) parts.push(`${un} not mentioned, marked absent.`);
    if (restCame) parts.push(restCame === 1 ? 'The other 1 counted as present.' : `Everyone else (${restCame}) counted as present.`);
    for (const w of big) if (byId(parse.items[w.key].workerId)) parts.push(t.bigAdvance(nm(byId(parse.items[w.key].workerId)), formatINR(w.amount)));
    for (const w of bigOther) parts.push(t.bigOther(nm(w.w), formatINR(w.amount), w.kind));
    for (const w of parse.warnings.filter((x) => x.code === 'amount_no_name')) parts.push(`${formatINR(w.amount)}: I did not hear whose. Say it again with the name.`);
    if (parse.warnings.some((x) => x.code === 'two_dates')) parts.push(`You said two days. All of this goes on ${when.replace(/^Today$/, 'today')}. Say the other day separately.`);
    parts.push('Save?');
  } else {
    const namesHi = present.map((i) => nm(byId(i.workerId)));
    // up to 5 people are named, so a wrong person is heard
    if (came && came <= 5 && !restCame) parts.push(`${when} ${namesHi.join(', ')} ${namesHi.length === 1 ? 'आया' : 'आए'}।`);
    else if (came) parts.push(came === 1 ? `${when} 1 मज़दूर आया।` : `${when} ${came} लोग आए।`);
    if (half.length) parts.push(`${half.join(', ')} आधा दिन।`);
    if (absent.length) parts.push(`${absent.join(', ')} नहीं आए।`);
    if (closed) parts.push(`${when} काम बंद था। किसी की छुट्टी नहीं लगेगी।`);
    for (const [n, h] of ot) parts.push(`${n} ${h} घंटे ओवरटाइम।`);
    for (const [n, x] of more) parts.push(`${n} ${x === 1.5 ? 'डेढ़' : x === 2 ? 'डबल' : x} हाज़िरी।`);
    for (const [n, a] of cut) parts.push(`${n} के ${a} कटेंगे।`);
    for (const [n, a] of adv) parts.push(`${n} को ${a} एडवांस।`);
    for (const [n, a] of pay) parts.push(`${n} को ${a} भुगतान।`);
    if (un) parts.push(un === 1 ? 'बाकी 1 का नाम नहीं आया, उसे छुट्टी मानेंगे।' : `बाकी ${un} लोगों का नाम नहीं आया, उन्हें छुट्टी मानेंगे।`);
    if (restCame) parts.push(restCame === 1 ? 'बाकी 1 आया मानेंगे।' : `बाकी ${restCame} लोग आए मानेंगे।`);
    for (const w of big) if (byId(parse.items[w.key].workerId)) parts.push(t.bigAdvance(nm(byId(parse.items[w.key].workerId)), formatINR(w.amount)));
    for (const w of bigOther) parts.push(t.bigOther(nm(w.w), formatINR(w.amount), w.kind));
    for (const w of parse.warnings.filter((x) => x.code === 'amount_no_name')) parts.push(`${formatINR(w.amount)} किसको दिया, नाम नहीं सुना। नाम के साथ दोबारा बोलिए।`);
    if (parse.warnings.some((x) => x.code === 'two_dates')) parts.push(`ध्यान दें: आपने दो दिन बोले। यह सब ${when.replace(/ को$/, '')} की तारीख में लिखेंगे। दूसरे दिन का अलग से बोलिए।`);
    parts.push('सेव करें?');
  }
  return parts.join(' ');
}

export const prettyDay = (iso, today, lang) => {
  const d = (s) => new Date(s + 'T12:00:00');
  const ago = Math.round((d(today) - d(iso)) / 86400000);
  if (ago === 1) return lang === 'en' ? 'Yesterday' : 'कल';
  if (ago === 2) return lang === 'en' ? 'Day before yesterday' : 'परसों';
  if (ago > 0 && ago < 7) return d(iso).toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { weekday: 'long' }) + (lang === 'en' ? '' : ' को');
  return d(iso).toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'long' }) + (lang === 'en' ? '' : ' को');
};

// What happens to workers who were not named. Only if the entry was about attendance,
// and only for those with nothing recorded on that date yet (a second entry like
// "Suresh ko 500 advance" must not wipe the morning's attendance).
//   names said as present -> the rest are absent ("Ramesh aur Suresh aaye")
//   only absences said    -> the rest came ("Suresh nahi aaya" means everyone else did)
export function restOf(parse, db) {
  const said = parse.order.map((k) => parse.items[k].status).filter(Boolean);
  const joinedBy = (id) => { const w = db.workers?.find((x) => x.id === id); return !w?.createdAt || w.createdAt.slice(0, 10) <= parse.date; };
  const ids = () => parse.unmentioned.filter((id) => joinedBy(id) && !db.attendance.some((a) => a.workerId === id && a.date === parse.date));
  // the AI said what the sentence meant for the people not named
  if (parse.source === 'ai' && parse.rest !== undefined) {
    if (!parse.rest || (said.length && said.every((x) => x === 'closed'))) return { status: null, ids: [] };
    return { status: parse.rest, ids: ids() };
  }
  if (!said.length || said.every((x) => x === 'closed')) return { status: null, ids: [] };
  return { status: said.every((x) => x === 'absent') ? 'full' : 'absent', ids: ids() };
}

export const absentees = (parse, db) => { const r = restOf(parse, db); return r.status === 'absent' ? r.ids : []; };

// Rows to save: every mentioned worker, plus absentees.
export function rowsToSave(parse, db) {
  const rows = [];
  for (const k of parse.order) {
    const it = parse.items[k];
    if (!it.workerId) continue;
    // "बाकी सब आए" in a second entry: the half days saved earlier today stay
    const saved = it.viaAll && !it.ownStatus && it.status !== 'half' && db?.attendance?.some((a) => a.workerId === it.workerId && a.date === parse.date);
    if (saved && !it.advance && !it.payment && !it.deduction) continue;
    rows.push({ workerId: it.workerId, status: saved ? undefined : it.status || undefined, advance: it.advance || 0, payment: it.payment || 0, deduction: it.deduction || 0, extra: it.extra || 0, otHours: it.otHours || 0, ...(it.otAdd ? { otAdd: true } : {}) });
  }
  const rest = restOf(parse, db);
  for (const id of rest.ids) rows.push({ workerId: id, status: rest.status });
  return rows;
}
