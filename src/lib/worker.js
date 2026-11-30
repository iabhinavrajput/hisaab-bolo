// Understands a worker speaking on his own phone: questions, complaints and requests.
// A complaint has a kind; the thekedar's "accept" then does the right correction.
import { tokenize, set, KW, findDate, readNumber } from './parser.js';

const W = {
  wrong: set('galat', 'galti', 'gadbad', 'garbar', 'wrong', 'jhooth', 'jhuth', 'dhokha', 'bhool', 'bhul', 'chhoot', 'chhut', 'chhoot'),
  complain: set('shikayat', 'shikaayat', 'complaint'),
  money: set('paisa', 'paise', 'paisaa', 'paison', 'payment', 'pement', 'bhugtan', 'mazdoori', 'majdoori', 'majduri', 'mazduri', 'tankhah', 'tankhwah', 'hisaab', 'hisab'),
  got: set('mila', 'mile', 'mili', 'diya', 'diye', 'di'),
  want: set('chahiye', 'chaahiye', 'chahie', 'chaahie', 'chahi', 'dedo', 'dijiye', 'dilwao'),
  injury: set('chot', 'ghayal', 'accident', 'eksident', 'zakhmi', 'jakhmi'),
  future: set('aaunga', 'aaoonga', 'aungi', 'aaungi', 'aunga', 'paunga', 'paungi', 'jaunga', 'jaungi', 'jaana', 'jana'),
  settled: set('tay', 'bola', 'bole', 'baat'),
  marked: set('laga', 'lagaa', 'lagi', 'lagai', 'lagayi', 'likha', 'likhi', 'lag', 'chadhi', 'chadha'),
  more: set('zyada', 'jyada', 'jyaada', 'zyaada', 'jada'),
  been: set('tha', 'thi', 'the', 'kiya', 'kiye', 'rahe', 'raha'),
  month: set('mahine', 'mahina', 'month', 'maheene'),
};

function amountIn(tokens) {
  let best = null;
  for (let i = 0; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (!n) continue;
    const next = tokens[n.end]?.k;
    if (n.value >= 10 && !KW.dateWord.has(next) && !KW.hour.has(next) && next !== 'baje') best = n.value;
    i = n.end - 1;
  }
  return best;
}

function hoursIn(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (KW.half.has(tokens[i].k) && tokens[i + 1] && KW.hour.has(tokens[i + 1].k)) return 0.5;
    const n = readNumber(tokens, i);
    if (n && tokens[n.end] && KW.hour.has(tokens[n.end].k)) return n.raw;
    if (n) i = n.end - 1;
  }
  return null;
}

// Kinds that are useless without a day.
const NEEDS_DATE = new Set(['attendance', 'fullday', 'overtime']);

export function parseWorkerQuery(text, today = new Date().toISOString().slice(0, 10)) {
  const tokens = tokenize(text);
  const ks = tokens.map((t) => t.k);
  const has = (s) => ks.some((k) => s.has(k));
  const neg = has(KW.neg);
  const wrong = has(W.wrong) || has(W.complain);
  // "kam" (less) and "kaam" (work) share a key, so look at the spelling
  const less = tokens.some((t) => t.roman === 'kam');
  const date = findDate(tokens, today, { shortDays: true });
  const amount = amountIn(tokens);
  const asks = has(KW.ask) || ks.includes('kya');

  const dispute = (kind, extra = {}) => {
    const out = { intent: 'dispute', kind, date: NEEDS_DATE.has(kind) ? date : date || today, amount, text, ...extra };
    return NEEDS_DATE.has(kind) && !out.date ? { intent: 'ask_date', kind, amount, hours: out.hours || null, text } : out;
  };

  const leave = () => {
    const ahead = (n) => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    let on = has(KW.today) ? today : has(KW.dayBefore) ? ahead(2) : ahead(1);
    if (date && date !== today && !has(KW.yesterday) && !has(KW.dayBefore)) { // a weekday or date: its next turn
      on = ahead(0);
      for (let x = 1; x <= 31; x++) if (new Date(ahead(x) + 'T12:00:00').getDay() === new Date(date + 'T12:00:00').getDay()) { on = ahead(x); break; }
    }
    return dispute('leave', { date: on });
  };

  if (has(W.injury)) return dispute('injury');
  if (has(W.future) && (neg || has(KW.absent) || ks.includes('ganv') || ks.includes('gaon'))) return leave();
  if (has(KW.absent) && has(W.want)) return leave();
  if (has(W.want) && (has(KW.advance) || has(W.money) || amount)) return dispute('advance_request');

  if (has(KW.overtime) && (neg || wrong || less || has(W.been)) && !asks) return dispute('overtime', { hours: hoursIn(tokens) });
  if (has(KW.deduct) && !asks) return dispute('deduction');
  if (has(KW.rate) && !has(KW.hazri) && asks && !wrong) return { intent: 'rate', text };
  if (has(KW.rate) && (wrong || less || has(W.settled)) && (amount || !has(KW.present))) return dispute('rate');
  if (has(W.settled) && amount && (ks.includes('tay') || ks.includes('roz') || ks.includes('roj'))) return dispute('rate');
  if (has(KW.advance) && (neg || wrong || has(W.more))) return dispute('advance');
  if ((has(W.money) || amount) && neg && has(W.got)) return dispute('payment');
  if (has(W.money) && less && !asks) return dispute('payment');

  // attendance
  const halfMarked = has(KW.half) && (has(W.marked) || wrong);
  const fullClaim = has(KW.full) && (ks.some((k) => KW.dayWord.has(k)) || date) && (has(W.been) || has(KW.present) || neg);
  if ((halfMarked || fullClaim) && !asks) return dispute('fullday');
  if (has(KW.absent) && (has(W.marked) || wrong) && !asks) return dispute('attendance');
  if (has(KW.hazri) && (neg || wrong || less)) return dispute('attendance');
  if (has(KW.hazri) && date) return { intent: 'status', date, text };
  if (less && ks.some((k) => KW.dayWord.has(k)) && !asks) return dispute('attendance');
  if (!asks && (has(KW.present) || (date && has(W.been)))) {
    if (neg) return dispute('general'); // "main kal nahi aaya tha": not a claim for wages
    return dispute('attendance');
  }
  if (wrong && date) return dispute('attendance');
  if (wrong) return { intent: 'ask_kind', text };

  // questions
  if (date && date !== today && asks && !has(W.money)) return { intent: 'status', date, text };
  if (ks.some((k) => ['kitne', 'kitna'].includes(k)) && ks.some((k) => KW.dayWord.has(k)) && !has(KW.rest)) {
    return { intent: has(W.month) ? 'month_days' : 'days', text };
  }
  if (has(W.been) && ks.some((k) => KW.dayWord.has(k))) return { intent: 'days', text };
  if (ks.includes('kab') && (has(W.money) || has(W.got))) return { intent: 'payday', text };
  if (has(KW.advance)) return { intent: 'advance', text };
  if (has(KW.rest) || has(W.money) || has(KW.ask) || ks.includes('parchi')) return { intent: 'balance', text };
  return { intent: 'help', text };
}

// The worker's answer to "Kis din ki baat hai?" / "Kis baat ki shikayat hai?"
export function continueWorkerQuery(ask, text, today) {
  const tokens = tokenize(text);
  const ks = tokens.map((t) => t.k);
  const has = (s) => ks.some((k) => s.has(k));
  const full = `${ask.text}. ${text}`;
  if (ks.length <= 3 && ks.some((k) => ['rehne', 'rahne', 'cancel', 'chhodo', 'chhoro'].includes(k))) return { intent: 'cancelled', text };
  if (ask.intent === 'ask_date') {
    const date = findDate(tokens, today, { shortDays: true });
    if (date) return { intent: 'dispute', kind: ask.kind, date, amount: ask.amount, hours: ask.hours, text: full };
    const fresh = parseWorkerQuery(text, today);
    if (!['help', 'dispute', 'ask_date', 'ask_kind'].includes(fresh.intent)) return fresh; // asked something else
    return { intent: 'dispute', kind: 'general', date: today, amount: null, text: full };
  }
  const q = parseWorkerQuery(text, today);
  if (q.intent === 'dispute' && q.kind !== 'general') return { ...q, text: full };
  if (q.intent === 'ask_date') return { ...q, text: full };
  const date = findDate(tokens, today, { shortDays: true });
  const amount = amountIn(tokens);
  const make = (kind) => (NEEDS_DATE.has(kind) && !date
    ? { intent: 'ask_date', kind, amount, hours: hoursIn(tokens), text: full }
    : { intent: 'dispute', kind, date: date || today, amount, hours: hoursIn(tokens), text: full });
  if (has(KW.overtime)) return make('overtime');
  if (has(KW.advance)) return make('advance');
  if (has(KW.deduct)) return make('deduction');
  if (has(KW.hazri) || has(KW.present) || ks.some((k) => KW.dayWord.has(k)) || date) return make('attendance');
  if (has(KW.rate)) return make('rate');
  if (has(W.money)) return make('payment');
  return make('general');
}
