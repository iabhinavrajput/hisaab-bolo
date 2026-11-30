// One entry point for "what did the thekedar say?".
// Uses the AI parser when the server has a key, and the built-in rule parser otherwise
// (or if the AI call fails). Both return the same shape.
import { parseDaily, findDate, tokenize } from './parser.js';
import { addDays } from './ledger.js';
import { api } from './api.js';

export function fromAI(out, text, workers, today) {
  const base = parseDaily('', workers, { today });
  base.text = text;
  base.date = addDays(today, Math.max(-2, Math.min(0, Number(out.date_offset) || 0)));
  base.date = findDate(tokenize(text), today) || base.date; // weekdays and dates are exact in the rules
  for (const raw of out.items || []) {
    let key = raw.workerId && workers.some((w) => w.id === raw.workerId) ? raw.workerId : null;
    if (!key && raw.heardName) {
      const probe = parseDaily(`${raw.heardName} aaye`, workers, { today });
      const amb = probe.ambiguous[0];
      const unk = probe.unknown[0];
      if (amb) { key = amb.key; if (!base.ambiguous.find((a) => a.key === key)) base.ambiguous.push(amb); }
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
    it.advance += Math.max(0, Number(raw.advance) || 0);
    it.payment += Math.max(0, Number(raw.payment) || 0);
    it.deduction += Math.max(0, Number(raw.deduction) || 0);
    it.otHours += Math.max(0, Number(raw.otHours) || 0);
    it.extra = Math.max(it.extra, Number(raw.extraHazri) || 0);
    if ((it.otHours || it.extra) && !it.status) it.status = 'full';
    if (['advance', 'payment'].includes(raw.needsAmount) && !it[raw.needsAmount]) it.needsAmount = raw.needsAmount;
    if (it.needsAmount && it[it.needsAmount]) it.needsAmount = null;
  }
  const mentioned = new Set(base.order.map((k) => base.items[k].workerId).filter(Boolean));
  base.unmentioned = workers.filter((w) => !mentioned.has(w.id) && !w.inactive).map((w) => w.id);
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
  if (aiEnabled && !closed) {
    try {
      const out = await api('POST', '/api/parse', { text });
      const p = fromAI(out, text, active, today);
      if (p.understood) return p;
    } catch {
      /* fall back to rules */
    }
  }
  rules.source = 'rules';
  return rules;
}
