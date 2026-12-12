// The browser side of the AI brain (server/brain.js).
// think(): ask the model what a sentence means. null = AI not reachable, so the screen uses its backup.
// toDraft(): turn the model's entry into the review draft the Today screen shows, with guards:
//   a worker must have been named (by a name that sounds like his), and an amount must have been said.
import { api } from './api.js';
import { parseDaily, tokenize, readNumber } from './parser.js';
import { soundsLike } from './translit.js';
import { addDays } from './ledger.js';

let restUntil = 0; // after the AI fails, the backup answers for a while (no waiting on a dead line)
export const aiResting = () => Date.now() < restUntil;

export async function think(task, speech, context = {}, today) {
  if (aiResting()) return null;
  try {
    const out = await api('POST', `/api/ai/${task}`, { speech, context, today });
    return out && typeof out === 'object' && !Array.isArray(out) ? out : null;
  } catch (e) {
    if (![400, 403, 404, 413].includes(e.status)) restUntil = Date.now() + 60000;
    return null;
  }
}

// every rupee number in what was said ("teen sau", "2500", "ढाई हज़ार")
export function saidNumbers(text) {
  const toks = tokenize(text || '');
  const out = new Set();
  for (let i = 0; i < toks.length; i++) { const n = readNumber(toks, i); if (n) { out.add(n.value); out.add(Math.round(n.raw)); i = n.end - 1; } }
  return out;
}

const roman = (s) => tokenize(s || '').map((x) => x.roman).filter(Boolean);
const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
// the words used for him sound like his name (first name, surname or Hindi name)
export function namedAs(heard, w) {
  const said = roman(heard);
  const his = [...roman(w.name), ...roman(w.nameHi)];
  return said.some((a) => his.some((b) => a === b || soundsLike(a, b)));
}

const GROUP = new Set(['sab', 'sabhi', 'sabhe', 'sare', 'saare', 'baki', 'baaki', 'bache', 'log', 'logon', 'all', 'everyone', 'everybody', 'rest', 'others', 'ka', 'ko', 'ke', 'ki', 'ne', 'wala', 'vala', 'aur', 'and']);
// every word said for him is part of his name ("Ramesh" fits both Rameshes, "Ramesh Yadav" only one)
function fitsAll(heard, w) {
  const said = roman(heard).filter((x) => !GROUP.has(x));
  const his = [...roman(w.name), ...roman(w.nameHi)];
  return said.length > 0 && said.every((a) => his.some((b) => a === b || soundsLike(a, b)));
}
// every word the model says it heard is in the sentence (spelling may differ a little)
export function inSpeech(heard, text) {
  const words = roman(text);
  return roman(heard).every((a) => words.some((b) => a === b || soundsLike(a, b)));
}

// the draft as the model sees it in a follow-up ("नहीं, पप्पू पूरा दिन था")
export function draftForAI(p, workers) {
  const byId = (id) => workers.find((w) => w.id === id);
  return {
    date: p.date,
    others: p.rest === undefined ? null : p.rest === 'full' ? 'present' : p.rest || 'none',
    items: p.order.map((k) => {
      const it = p.items[k];
      const w = it.workerId && byId(it.workerId);
      const amb = p.ambiguous.find((a) => a.key === k);
      const unk = p.unknown.find((u) => u.key === k);
      return {
        workerId: it.workerId || null,
        ...(w ? { name: w.name } : {}),
        ...(amb ? { candidates: amb.candidates, heardName: amb.heard } : {}),
        ...(unk ? { heardName: unk.heard, nameRoman: unk.name } : {}),
        status: it.status || null, advance: it.advance || 0, payment: it.payment || 0, deduction: it.deduction || 0,
        otHours: it.otHours || 0, extraHazri: it.extra || 0, needsAmount: it.needsAmount || null,
      };
    }),
  };
}

const STATUS = new Set(['full', 'half', 'absent', 'closed']);
const num = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));

// The model's entry -> the review draft. prev: the draft being corrected (its people and amounts are already known).
export function toDraft(out, workers, today, heardText, prev = null) {
  const active = workers.filter((w) => !w.inactive);
  const ids = new Set(active.map((w) => w.id));
  const p = parseDaily('', active, { today }); // an empty draft of the right shape
  p.text = prev ? `${prev.text} · ${heardText}` : heardText;
  const allHeard = prev ? `${prev.text} ${heardText}` : heardText;
  const said = saidNumbers(allHeard);
  if (prev) for (const k of prev.order) for (const f of ['advance', 'payment', 'deduction']) if (prev.items[k][f]) said.add(prev.items[k][f]);
  const known = new Set(prev ? prev.order : []);

  const date = /^\d{4}-\d{2}-\d{2}$/.test(out.date || '') ? out.date : prev?.date || today;
  p.date = date < addDays(today, -60) ? today : date;
  if (p.date > today) p.future = true;

  const put = (key, workerId) => {
    if (!p.items[key]) { p.items[key] = { key, workerId, status: null, advance: 0, payment: 0, deduction: 0, extra: 0, otHours: 0, needsAmount: null, guessedType: false }; p.order.push(key); }
    return p.items[key];
  };
  for (const raw of Array.isArray(out.items) ? out.items : []) {
    if (!raw || typeof raw !== 'object') continue;
    const heard = String(raw.heardName || '').slice(0, 60);
    const cands = (Array.isArray(raw.candidates) ? raw.candidates : []).filter((id) => ids.has(id));
    let key;
    if (ids.has(raw.workerId)) {
      const w = active.find((x) => x.id === raw.workerId);
      // a worker the model names must have been said (or be in the draft already): never one it made up.
      // Its "heard" words must really be in the sentence, and not just "सब"/"बाकी".
      if (!known.has(w.id) && !(heard && inSpeech(heard, allHeard) && (namedAs(heard, w) || !roman(heard).every((x) => GROUP.has(x))))) continue;
      // only "Ramesh" was said and two workers are called Ramesh: ask which one, never guess
      const same = known.has(w.id) || !heard ? [] : active.filter((x) => fitsAll(heard, x));
      if (same.length >= 2 && same.some((x) => x.id === w.id)) {
        key = `amb:${roman(heard).join('')}`;
        if (!p.ambiguous.some((a) => a.key === key)) p.ambiguous.push({ key, candidates: same.map((x) => x.id), heard });
      } else key = w.id;
    } else if (cands.length >= 2) {
      key = `amb:${roman(heard).join('') || cands.join('')}`;
      if (!p.ambiguous.some((a) => a.key === key)) p.ambiguous.push({ key, candidates: cands, heard: heard || (active.find((w) => w.id === cands[0])?.name.split(' ')[0] ?? '') });
    } else if (heard || raw.nameRoman) {
      const name = titleCase(String(raw.nameRoman || roman(heard).join(' ')).trim().slice(0, 40));
      if (!name) continue;
      key = `new:${name.toLowerCase().replace(/[^a-z]/g, '')}`;
      if (!p.unknown.some((u) => u.key === key)) p.unknown.push({ key, heard: heard || name, name });
    } else continue;
    const it = put(key, key.includes(':') ? null : key);
    if (STATUS.has(raw.status)) it.status = raw.status;
    for (const f of ['advance', 'payment', 'deduction']) {
      const a = Math.round(num(raw[f], 1e7));
      if (!a) continue;
      if (said.has(a)) it[f] += a;
      else if (f !== 'deduction') it.needsAmount = f; // an amount nobody said is asked, never written
    }
    it.otHours = Math.max(it.otHours, num(raw.otHours, 16));
    it.extra = Math.max(it.extra, num(raw.extraHazri, 2));
    if ((it.otHours || it.extra) && !it.status) it.status = 'full';
    if (['advance', 'payment'].includes(raw.needsAmount) && !it[raw.needsAmount]) it.needsAmount = raw.needsAmount;
    if (it.needsAmount && it[it.needsAmount]) it.needsAmount = null;
  }
  if (out.closed === true) for (const w of active) put(w.id, w.id).status = 'closed';
  const named = new Set(p.order.map((k) => p.items[k].workerId).filter(Boolean));
  p.unmentioned = active.filter((w) => !named.has(w.id)).map((w) => w.id);
  // the rest of the crew, as the model read it ("बाकी सब आए" = present, "रमेश और सुरेश आए" = absent)
  p.rest = out.others === 'absent' ? 'absent' : out.others === 'present' ? 'full' : null;
  for (const k of p.order) {
    const it = p.items[k];
    const w = active.find((x) => x.id === it.workerId);
    if (w && it.advance > 3 * w.rate) p.warnings.push({ code: 'big_advance', key: k, amount: it.advance, rate: w.rate });
  }
  p.understood = p.order.length > 0;
  p.source = 'ai';
  return p;
}
