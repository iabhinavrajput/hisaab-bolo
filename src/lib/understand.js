// One entry point for "what did the thekedar say?".
// Uses the AI parser when the server has a key, and the built-in rule parser otherwise
// (or if the AI call fails). Both return the same shape.
import { parseDaily, findDate, tokenize, readNumber } from './parser.js';
import { soundsLike } from './translit.js';
import { addDays } from './ledger.js';
import { api } from './api.js';

export function fromAI(out, text, workers, today, rules = parseDaily(text, workers, { today })) {
  const base = parseDaily('', workers, { today });
  const tokens = tokenize(text);
  // every number that was said (the AI may never add one of its own)
  const said = new Set();
  for (let i = 0; i < tokens.length; i++) { const n = readNumber(tokens, i); if (n) { said.add(n.value); said.add(Math.round(n.raw)); } }
  const heard = (name) => !!name && tokenize(name).every((x) => tokens.some((t) => t.orig === x.orig || soundsLike(t.roman, x.roman)));
  const allWords = tokens.some((t) => ['sab', 'sabhi', 'sare', 'saare', 'baki', 'baaki', 'everyone', 'everybody', 'all', 'rest', 'sabe', 'sabhe'].includes(t.k));
  const ruleItem = (id) => rules.order.map((k) => rules.items[k]).find((x) => x.workerId === id);
  base.text = text;
  base.date = addDays(today, Math.max(-2, Math.min(0, Number(out.date_offset) || 0)));
  base.date = findDate(tokenize(text), today) || base.date; // weekdays and dates are exact in the rules
  for (const raw of out.items || []) {
    let key = raw.workerId && workers.some((w) => w.id === raw.workerId) ? raw.workerId : null;
    const ruleAmb = key && !ruleItem(key) && (rules.ambiguous || []).find((a) => a.candidates.includes(key));
    if (ruleAmb) { key = ruleAmb.key; if (!base.ambiguous.find((a) => a.key === key)) base.ambiguous.push(ruleAmb); }
    // a worker the AI names must have been heard (or covered by "सब"): never someone it made up
    if (key && !ruleItem(key) && !heard(raw.heardName) && !allWords) continue;
    if (!key && raw.heardName) {
      if (!heard(raw.heardName)) continue;
      const probe = parseDaily(`${raw.heardName} aaye`, workers, { today });
      let amb = probe.ambiguous[0];
      // "रमेश यादव" was said in full: the rules already know which one
      if (amb && amb.candidates.filter((id) => ruleItem(id)).length === 1) { key = amb.candidates.find((id) => ruleItem(id)); amb = null; }
      const unk = probe.unknown[0];
      if (key) { /* resolved above */ } else if (amb) { key = amb.key; if (!base.ambiguous.find((a) => a.key === key)) base.ambiguous.push(amb); }
      else if (unk) { key = unk.key; if (!base.unknown.find((u) => u.key === key)) base.unknown.push(unk); }
      else if (probe.order[0]) key = probe.order[0];
    }
    if (!key) continue;
    if (!base.items[key]) {
      base.items[key] = { key, workerId: key.includes(':') ? null : key, status: null, advance: 0, payment: 0, deduction: 0, extra: 0, otHours: 0, needsAmount: null, guessedType: false };
      base.order.push(key);
    }
    const it = base.items[key];
    if (['full', 'half', 'absent'].includes(raw.status)) it.status = raw.status;
    else if (ruleItem(it.workerId)?.status) it.status = ruleItem(it.workerId).status; // "देर से आया": the rules know he came
    // "paid" / "भुगतान" said and no advance word: it is a payment
    const paidSaid = tokens.some((t) => ['paid', 'payment', 'pement', 'bhugtan', 'chukta', 'tankhvah', 'salary'].includes(t.k)) && !tokens.some((t) => ['advance', 'edvans', 'adv', 'peshgi', 'kharchi'].includes(t.k));
    for (const f of ['advance', 'payment', 'deduction']) {
      let a = Math.max(0, Number(raw[f]) || 0);
      if (!a) continue;
      // an amount nobody said is asked, never written
      // an amount nobody said is asked, never written; the rules' own reading ("200500" = ₹2500) is fine
      const ruleAmt = ['advance', 'payment', 'deduction'].map((x) => ruleItem(it.workerId)?.[x] || 0).find(Boolean);
      if (!said.has(a) && ruleAmt) a = ruleAmt;
      if (!said.has(a)) { if (f !== 'deduction') it.needsAmount = f; else it.needsAmount = null; continue; }
      it[f === 'advance' && paidSaid ? 'payment' : f] += a;
    }
    it.otHours += Math.max(0, Number(raw.otHours) || 0);
    it.extra = Math.max(it.extra, Number(raw.extraHazri) || 0);
    if ((it.otHours || it.extra) && !it.status) it.status = 'full';
    if (['advance', 'payment'].includes(raw.needsAmount) && !it[raw.needsAmount]) it.needsAmount = raw.needsAmount;
    if (it.needsAmount && (it.advance || it.payment)) it.needsAmount = null;
  }
  // people the rules read and the AI left out ("सब आए" with two Rameshes) keep the rules' reading
  for (const k of rules.order) {
    const r = rules.items[k];
    if (!r.workerId || base.items[r.workerId]) continue;
    base.items[r.workerId] = structuredClone(r);
    base.order.push(r.workerId);
  }
  const mentioned = new Set(base.order.map((k) => base.items[k].workerId).filter(Boolean));
  base.unmentioned = workers.filter((w) => !mentioned.has(w.id) && !w.inactive).map((w) => w.id);
  // the rest of the crew is treated the way the rules treat it (already-saved days are kept)
  for (const f of ['restPresent', 'future', 'closed']) if (rules[f] !== undefined) base[f] = rules[f];
  for (const w of rules.warnings || []) if (['two_dates', 'future', 'amount_no_name'].includes(w.code) && !base.warnings.some((x) => x.code === w.code)) base.warnings.push(w);
  for (const k of base.order) {
    const it = base.items[k];
    const w = workers.find((x) => x.id === it.workerId);
    if (w && it.advance > 3 * w.rate) base.warnings.push({ code: 'big_advance', key: k, amount: it.advance, rate: w.rate });
  }
  base.understood = base.order.length > 0;
  base.source = 'ai';
  return base;
}

export async function understand(text, workers, { today, aiEnabled, defaultMoney } = {}) {
  const active = workers.filter((w) => !w.inactive);
  const rules = parseDaily(text, active, { today, defaultMoney });
  const closed = rules.order.length > 0 && rules.order.every((k) => rules.items[k].status === 'closed');
  // the rules understood every part (no unknown or unsure name, no lost amount): use them as they are.
  // The AI is for speech the rules could not read, never to second-guess them.
  const clear = rules.understood && !rules.unknown.length && !rules.ambiguous.length && !rules.warnings.some((w) => w.code === 'amount_no_name') && !rules.order.some((k) => rules.items[k].needsAmount);
  if (aiEnabled && !closed && !clear) {
    try {
      const out = await api('POST', '/api/parse', { text });
      const p = fromAI(out, text, active, today, rules);
      if (p.understood) return p;
    } catch {
      /* fall back to rules */
    }
  }
  rules.source = 'rules';
  return rules;
}
