// Rule-based parser for spoken Hindi / Hinglish / Bhojpuri wage entries.
// Works with no API key. Input can be Devanagari (Chrome hi-IN output) or Roman.
//
//   "Aaj Ramesh, Suresh aur Pappu aaye. Pappu half-day. Suresh ko 500 advance diya."
//   "आज रमेश सुरेश और पप्पू आए पप्पू हाफ डे सुरेश को 500 एडवांस दिया"
//
// Output: { intent, date, items: { key: {workerId|placeholder, status, advance, payment, ...} },
//           ambiguous, unknown, unmentioned, warnings }

import { translit, wkey, soundsLike, nkey } from './translit.js';

export const set = (...words) => new Set(words.map(wkey));

export const KW = {
  present: set('aaye', 'aaya', 'aayi', 'aae', 'aai', 'aaee', 'aayee', 'aaye the', 'aye', 'aya', 'ayi', 'ae',
    'aayen', 'aayein', 'present', 'hajir', 'hazir', 'haajir', 'haazir', 'pahunche', 'pahuncha', 'pahunchi', 'came', 'come'),
  goneAfterAa: set('gaye', 'gae', 'gaya', 'gayi', 'gai', 'gaee'),
  absent: set('absent', 'chhutti', 'chutti', 'chhuti', 'chuti', 'chhuttee', 'naga', 'naaga', 'naagaa', 'gayab', 'gaayab', 'gaib', 'leave'),
  neg: set('nahi', 'nahin', 'naheen', 'nahee', 'nai', 'na', 'not', 'didnt'),
  full: set('poora', 'pura', 'poore', 'pure', 'puri', 'poori', 'full', 'pooraa', 'pooree'),
  half: set('half', 'haaf', 'haf', 'aadha', 'aadhe', 'aadhi', 'adha', 'adhe', 'adhi', 'aadhaa', 'aadhee', 'halfday'),
  dayWord: set('din', 'day', 'de', 'diwas', 'dihadi'),
  all: set('sabko', 'sab', 'sabhi', 'saare', 'sare', 'sabhee', 'all', 'everyone', 'sabhe'),
  rest: set('baaki', 'baki', 'baakee', 'bache', 'rest', 'others'),
  advance: set('advance', 'advans', 'advanc', 'edvans', 'edvaans', 'adwans', 'advanse', 'peshgi', 'udhaar', 'udhar', 'edvance', 'kharchi', 'kharcha', 'udhari'),
  payment: set('payment', 'pement', 'pemant', 'pement', 'bhugtan', 'tankhah', 'tankhwah', 'majduri', 'mazduri', 'majdooree',
    'mazdooree', 'salary', 'chukta', 'paid'),
  give: set('diya', 'diye', 'di', 'de', 'dena', 'dia', 'diyaa', 'gave', 'given'),
  rupee: set('rupaye', 'rupaya', 'rupae', 'rupe', 'rupees', 'rupee', 'rs', 'rupaiya', 'rupay', 'rupaye', '₹', 'rupiya'),
  list: set('aur', 'or', 'and', 'tatha', ','),
  ko: set('ko', 'ne', 'ka', 'ki', 'ke', 'se'),
  yes: set('haan', 'han', 'ha', 'haa', 'yes', 'theek', 'thik', 'sahi', 'save', 'ok', 'okay', 'oke', 'bilkul', 'kar', 'karo', 'sev', 'ji'),
  no: set('nahi', 'nahin', 'naheen', 'no', 'galat', 'mat'),
  today: set('aaj', 'aj', 'today'),
  yesterday: set('kal', 'yesterday'),
  dayBefore: set('parson', 'parso'),
  newWord: set('naya', 'nayaa', 'new', 'nai', 'naye'),
  worker: set('mazdoor', 'majdoor', 'mazdur', 'majdur', 'worker', 'labour', 'labor', 'karigar', 'kaarigar', 'mistri', 'beldar', 'aadmi', 'admi', 'banda'),
  phoneWord: set('number', 'nambar', 'nanbar', 'phone', 'fon', 'mobile', 'mobail', 'mob'),
  perDay: set('roz', 'roj', 'rozana', 'rojana', 'daily', 'din', 'dihadi', 'per'),
  settle: set('hisaab', 'hisab', 'settlement', 'settle'),
  show: set('dikhao', 'dikha', 'dikhaao', 'batao', 'kholo', 'show', 'dikhaiye'),
  week: set('hafte', 'hafta', 'haftey', 'week', 'saptah'),
  undo: set('hatao', 'hata', 'hatado', 'undo', 'mitao', 'mita', 'cancel', 'wapas'),
  paidAll: set('sabka', 'sabko', 'sabki', 'sab'),
  money: set('paisa', 'paise', 'paisaa', 'payment', 'pement', 'hisaab', 'hisab', 'bhugtan', 'tankhah', 'majduri', 'mazduri'),
  deduct: set('kaat', 'kaato', 'kaata', 'kaate', 'kaati', 'kata', 'kate', 'kati', 'katauti', 'katoti', 'jurmana', 'deduction', 'deduct'),
  overtime: set('overtime', 'ovartaaim', 'ovartaim', 'ovartime', 'ot', 'extra', 'ekstra', 'fazil'),
  hour: set('ghanta', 'ghante', 'ghanton', 'ghanto', 'hour', 'hours'),
  hazri: set('hazri', 'haazri', 'hajri', 'haajri', 'haziri', 'haaziri', 'hajiri', 'haajiri', 'dihadi', 'dihaadi', 'dihari', 'dihaari', 'attendance'),
  double: set('double', 'dabal', 'dugni', 'duguni', 'dohri'),
  dateWord: set('tareekh', 'tarikh', 'taarikh', 'taareekh', 'date'),
  closed: set('band', 'bandh', 'closed'),
  rate: set('rate', 'ret', 'dihadi', 'dihaadi', 'dihari', 'dihaari', 'bhaav', 'bhav'),
  leave: set('chhod', 'chhor', 'chod', 'chor', 'hata', 'hatao', 'nikaal', 'nikal', 'nikaalo', 'bhag', 'bhaag'),
  ask: set('kitna', 'kitne', 'kitni', 'kaun', 'kon', 'kisko', 'kiska', 'kab'),
  done: set('ho', 'gaya', 'diya', 'diye', 'de', 'chukta', 'done', 'kar'),
};

const STOP = set(
  'aaj', 'aj', 'kal', 'ko', 'ne', 'ka', 'ki', 'ke', 'se', 'mein', 'men', 'me', 'par', 'pe', 'tha', 'the', 'thi', 'hai', 'hain', 'hua', 'hue',
  'bhi', 'bhee', 'to', 'toh', 'sirf', 'keval', 'bas', 'phir', 'fir', 'ji', 'jee', 'bhai', 'bhaiya', 'sahab', 'saab', 'wala', 'wale', 'vala',
  'kaam', 'kam', 'kiya', 'kiye', 'kar', 'karo', 'karna', 'liya', 'liye', 'lo', 'le', 'gaya', 'gaye', 'gae', 'ho', 'hona', 'raha', 'rahe',
  'din', 'roz', 'roj', 'site', 'saait', 'naam', 'name', 'ek', 'yeh', 'ye', 'woh', 'wo', 'vo', 'unko', 'usko', 'inko', 'isko', 'apna', 'mera',
  'meri', 'mere', 'humne', 'maine', 'main', 'hum', 'aap', 'aapka', 'today', 'is', 'the', 'a', 'an', 'to', 'of', 'and', 'or', 'with', 'for',
  'only', 'also', 'day', 'days', 'work', 'worked', 'jo', 'jab', 'tab', 'abhi', 'pichhla', 'pichla', 'pichhle', 'pichle', 'aa', 'gai',
  'raat', 'subah', 'shaam', 'dopahar', 'time', 'samay', 'ghante', 'ghanta', 'baje', 'kuch', 'koi', 'aisa', 'waise', 'achha', 'accha',
  'khana', 'khane', 'khaana', 'khaane', 'chai', 'nashta', 'dawai', 'davai', 'kiraya', 'petrol', 'baarish', 'barish', 'wajah', 'vajah', 'karan', 'chot', 'bimar', 'beemar',
  'somvar', 'somwar', 'mangalvar', 'mangalwar', 'budhvar', 'budhwar', 'guruvar', 'guruwar', 'veervar', 'shukravar', 'shukrawar', 'shanivar', 'shaniwar', 'ravivar', 'raviwar', 'itvar', 'itwar',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'tak', 'baad', 'pehle', 'pahle', 'kyunki', 'unka', 'uska', 'inka', 'iska', 'unki', 'uski', 'lag', 'laga', 'lagi', 'lagao',
  'please', 'plz', 'zara', 'jara', 'dobara', 'fir', 'mazdoori', 'majdoori', 'dena', 'lena', 'mila', 'mile', 'milega', 'kitna', 'kitne',
);

const NUM_WORDS = {
  ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, chaar: 4, char: 4, four: 4, paanch: 5, panch: 5, five: 5,
  chhah: 6, chhe: 6, chhah: 6, cheh: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9,
  das: 10, ten: 10, gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17,
  atharah: 18, unnis: 19, bees: 20, twenty: 20, pachchees: 25, pachees: 25, tees: 30, thirty: 30, chaalis: 40,
  chalis: 40, forty: 40, pachaas: 50, pachas: 50, fifty: 50, saath: 60, sixty: 60, sattar: 70, seventy: 70,
  assi: 80, eighty: 80, nabbe: 90, ninety: 90,
};
const MULT = { sau: 100, hundred: 100, hazaar: 1000, hajaar: 1000, hazar: 1000, hajar: 1000, thousand: 1000, lakh: 100000, laakh: 100000 };
const FRACTION = { dedh: 1.5, derh: 1.5, der: 1.5, dhaai: 2.5, dhai: 2.5, sava: 1.25, savaa: 1.25 };
const PLUS_HALF = set('saadhe', 'sadhe', 'saarhe', 'sarhe');

const NUMW = Object.fromEntries(Object.entries(NUM_WORDS).map(([k, v]) => [wkey(k), v]));
const MULTW = Object.fromEntries(Object.entries(MULT).map(([k, v]) => [wkey(k), v]));
const FRACW = Object.fromEntries(Object.entries(FRACTION).map(([k, v]) => [wkey(k), v]));

const isDigits = (t) => /^\d+(\.\d+)?$/.test(t);
const isNumWord = (k) => k in NUMW || k in MULTW || k in FRACW || PLUS_HALF.has(k);

const ALL_KEYWORDS = new Set();
for (const s of Object.values(KW)) for (const w of s) ALL_KEYWORDS.add(w);

export function tokenize(text) {
  const cleaned = String(text || '')
    .replace(/₹\s*/g, ' ₹ ')
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1')
    .replace(/[-–—_/]/g, ' ')
    .replace(/([,।!?;:.])/g, ' , ')
    .replace(/["'“”‘’()]/g, ' ')
    .replace(/\+91/g, ' ');
  const orig = cleaned.split(/\s+/).filter(Boolean);
  const out = [];
  for (const o of orig) {
    // split digit/letter combos like "500rs" or "500₹"
    const parts = o.match(/\d+(?:\.\d+)?|[^\d]+/g) || [o];
    for (const p of parts) {
      const roman = translit(p).toLowerCase();
      out.push({ orig: p, roman, k: wkey(roman) });
    }
  }
  return out;
}

// Read a number starting at i. Returns {value, end, wordy} or null.
export function readNumber(tokens, i) {
  const t = tokens[i];
  if (!t) return null;
  if (isDigits(t.k)) {
    let value = parseFloat(t.k);
    let end = i + 1;
    const m = tokens[end] && MULTW[tokens[end].k];
    if (m) { value *= m; end++; }
    return { value, raw: value, end, wordy: false };
  }
  if (!isNumWord(t.k)) return null;
  let total = 0, current = 0, end = i, sawMult = false, addHalf = false, any = false;
  while (end < tokens.length) {
    const k = tokens[end].k;
    if (PLUS_HALF.has(k)) { addHalf = true; end++; continue; }
    if (k in FRACW) { current += FRACW[k]; any = true; end++; continue; }
    if (k in NUMW) { current += NUMW[k] + (addHalf ? 0.5 : 0); addHalf = false; any = true; end++; continue; }
    if (isDigits(k)) { current += parseFloat(k); any = true; end++; continue; }
    if (k in MULTW) {
      sawMult = true; any = true;
      current = (current || 1) * MULTW[k];
      if (MULTW[k] >= 1000) { total += current; current = 0; }
      end++;
      continue;
    }
    break;
  }
  if (!any) return null;
  return { value: Math.round(total + current), raw: total + current, end, wordy: true, sawMult };
}

function firstName(w) { return w.name.trim().split(/\s+/)[0]; }
function lastName(w) { const p = w.name.trim().split(/\s+/); return p.length > 1 ? p[p.length - 1] : null; }

// Try to match a worker name at token i.
function matchName(tokens, i, workers) {
  const t = tokens[i];
  if (!t || STOP.has(t.k) || ALL_KEYWORDS.has(t.k) || isDigits(t.k) || isNumWord(t.k) || t.k.length < 2) return null;
  const next = tokens[i + 1];
  const cands = workers.filter((w) => soundsLike(t.roman, firstName(w)) || (w.nameHi && soundsLike(t.roman, translit(w.nameHi.split(/\s+/)[0]))));
  if (cands.length === 0) {
    // Maybe the person said only a surname that is unique ("Yadav ko 500").
    return null;
  }
  if (cands.length === 1) {
    const w = cands[0];
    const ln = lastName(w);
    const used = next && ln && soundsLike(next.roman, ln) ? 2 : 1;
    return { key: w.id, workerId: w.id, used };
  }
  if (next) {
    const exact = cands.filter((w) => lastName(w) && soundsLike(next.roman, lastName(w)));
    if (exact.length === 1) return { key: exact[0].id, workerId: exact[0].id, used: 2 };
  }
  return { key: `amb:${nkey(t.roman)}`, ambiguous: cands.map((w) => w.id), heard: t.orig, used: 1 };
}

const NAME_FOLLOWERS = new Set([...KW.ko, ...KW.list, ...KW.present, ...KW.half, ...KW.neg, ...KW.absent, ...KW.full, ...set('ji', 'bhi', 'bhee')]);

function looksLikeUnknownName(tokens, i) {
  const t = tokens[i];
  if (!t || t.k.length < 3 || STOP.has(t.k) || ALL_KEYWORDS.has(t.k) || isDigits(t.k) || isNumWord(t.k)) return false;
  if (!/^[a-z]+$/.test(t.k)) return false;
  const next = tokens[i + 1];
  const prev = tokens[i - 1];
  if (next && NAME_FOLLOWERS.has(next.k)) return true;
  if (prev && KW.list.has(prev.k)) return true;
  return false;
}

function titleCase(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// The only worker named in a sentence, if there is exactly one (used for questions and commands).
export function namedWorker(tokens, workers) {
  const hits = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const m = matchName(tokens, i, workers);
    if (m) hits.set(m.key, m);
  }
  if (hits.size !== 1) return null;
  const m = [...hits.values()][0];
  return m.workerId ? { workerId: m.workerId } : { ambiguous: m.ambiguous, heard: m.heard };
}

export function detectIntent(tokens, { screen, workers } = {}) {
  const ks = tokens.map((t) => t.k);
  const has = (s) => ks.some((k) => s.has(k));
  if (workers) {
    const named = namedWorker(tokens, workers);
    const amount = tokens.some((t, i) => { const n = readNumber(tokens, i); return n && n.value >= 50; });
    const paidWords = has(KW.advance) || has(KW.payment) || has(KW.deduct);
    // questions: never an entry, so they can never mark anyone present
    if (has(KW.ask) && !amount) {
      if (named) return 'ask_worker';
      if (ks.some((k) => ['kaun', 'kon'].includes(k)) && (has(KW.present) || has(KW.absent) || has(KW.neg))) return 'ask_who';
    }
    if (named && amount && has(KW.rate) && !paidWords && !has(KW.present)) return 'set_rate';
    if (named && !amount && has(KW.leave) && !has(KW.ask) && (has(KW.undo) || ks.some((k) => ['nikal', 'nikalo', 'chhod', 'chhor', 'chod', 'chor', 'bhag'].includes(k)))) return 'remove_worker';
  }
  for (let i = 0; i < ks.length - 1; i++) {
    if (KW.newWord.has(ks[i]) && KW.worker.has(ks[i + 1])) return 'add_worker';
  }
  if (ks[0] && (ks[0] === 'add' || ks[0] === 'jodo') && ks.length > 1) return 'add_worker';
  if (has(KW.undo) && (ks.includes('pichla') || ks.includes('pichhla') || ks.length <= 4)) return 'undo';
  if (has(KW.paidAll) && has(KW.money) && has(KW.done) && !has(KW.present)) return 'all_paid';
  if (has(KW.settle) && (has(KW.show) || has(KW.week))) return 'settlement';
  if (screen === 'settle' && has(KW.settle)) return 'settlement';
  return 'daily';
}

export function parseAddWorker(text) {
  const tokens = tokenize(text);
  let i = tokens.findIndex((t, idx) => KW.worker.has(t.k) && idx > 0 && KW.newWord.has(tokens[idx - 1].k));
  if (i < 0) i = tokens.findIndex((t) => t.k === 'add' || t.k === 'jodo');
  i = i < 0 ? 0 : i + 1;
  const nameTokens = [];
  let j = i;
  for (; j < tokens.length; j++) {
    const t = tokens[j];
    if (isDigits(t.k) || isNumWord(t.k) || KW.rupee.has(t.k) || KW.phoneWord.has(t.k) || t.k === ',') break;
    if (STOP.has(t.k) || KW.ko.has(t.k)) { if (nameTokens.length) break; continue; }
    nameTokens.push(t);
  }
  const rest = tokens.slice(j);
  // phone: digits after a phone word, or any run of digits that adds up to 10
  let phone = '';
  const pIdx = rest.findIndex((t) => KW.phoneWord.has(t.k));
  const digitRun = (from) => {
    let s = '';
    for (let x = from; x < rest.length && /^\d+$/.test(rest[x].k); x++) s += rest[x].k;
    return s;
  };
  if (pIdx >= 0) phone = digitRun(pIdx + 1);
  if (!phone) {
    for (let x = 0; x < rest.length; x++) {
      const run = digitRun(x);
      if (run.length >= 10) { phone = run; break; }
    }
  }
  phone = phone.slice(-10);
  // rate: first number that is not part of the phone
  let rate = null;
  for (let x = 0; x < rest.length; x++) {
    if (pIdx >= 0 && x > pIdx) break;
    const n = readNumber(rest, x);
    if (n && n.value >= 50 && n.value <= 5000) { rate = n.value; break; }
    if (n) x = n.end - 1;
  }
  return {
    intent: 'add_worker',
    name: nameTokens.map((t) => titleCase(t.roman)).join(' '),
    nameHi: nameTokens.some((t) => /[ऀ-ॿ]/.test(t.orig)) ? nameTokens.map((t) => t.orig).join(' ') : '',
    rate,
    phone: phone.length === 10 ? phone : '',
  };
}

// Weekday names. Short forms ("mangal", "som") are also people's names (Ravi, Mangal),
// so they count as days only when a worker is speaking about himself.
const WEEKDAYS = [
  ['ravivar', 'raviwar', 'itvar', 'itwar', 'etvar', 'sunday', 'ravi'],
  ['somvar', 'somwar', 'monday', 'som'],
  ['mangalvar', 'mangalwar', 'mangal', 'tuesday'],
  ['budhvar', 'budhwar', 'budh', 'wednesday'],
  ['guruvar', 'guruwar', 'brihaspativar', 'veervar', 'virvar', 'thursday', 'guru', 'brihaspat'],
  ['shukravar', 'shukrawar', 'shukra', 'shukr', 'friday'],
  ['shanivar', 'shaniwar', 'shani', 'saturday'],
].map((list) => new Set(list.map(wkey)));

const LONG_DAY = /(v|w)ar$|day$/;

// A date said in words: aaj, kal, parson, somvar, "25 tareekh". Returns ISO or null.
export function findDate(tokens, today, { shortDays = false } = {}) {
  const ks = tokens.map((t) => t.k);
  const back = (n) => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  for (let i = 0; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (!n) continue;
    if (n.value >= 1 && n.value <= 31 && tokens[n.end] && KW.dateWord.has(tokens[n.end].k)) {
      for (let x = 0; x < 62; x++) if (Number(back(x).slice(8)) === n.value) return back(x);
    }
    i = n.end - 1;
  }
  for (const k of ks) {
    const idx = WEEKDAYS.findIndex((s) => s.has(k));
    if (idx < 0 || (!shortDays && !LONG_DAY.test(k))) continue;
    const diff = (new Date(today + 'T12:00:00').getDay() - idx + 7) % 7;
    return back(diff === 0 ? 7 : diff);
  }
  if (ks.some((k) => KW.today.has(k))) return today;
  if (ks.some((k) => KW.dayBefore.has(k))) return back(2);
  if (ks.some((k) => KW.yesterday.has(k))) return back(1);
  return null;
}

function dateFromTokens(tokens, baseDate) {
  const said = findDate(tokens, baseDate);
  if (said) return said;
  return baseDate;
}

/**
 * Parse a thekedar's daily entry.
 * @param {string} text
 * @param {Array<{id,name,nameHi,rate}>} workers
 * @param {{today?:string, defaultMoney?:'advance'|'payment'}} opts
 */
export function parseDaily(text, workers, opts = {}) {
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const defaultMoney = opts.defaultMoney || 'advance';
  const tokens = tokenize(text);
  const items = {};
  const ambiguous = {};
  const unknown = {};
  const warnings = [];
  const order = [];
  let pending = [];
  let last = null;
  let lastAt = -99;
  let negate = false;
  let allFlag = false;
  const consumed = new Set();

  const ensure = (key, extra = {}) => {
    if (!items[key]) {
      items[key] = { key, workerId: extra.workerId || null, status: null, advance: 0, payment: 0, deduction: 0, extra: 0, otHours: 0, needsAmount: null, guessedType: false };
      order.push(key);
    }
    return items[key];
  };
  const applyStatus = (status) => {
    let targets = pending.length ? pending : [];
    if (!targets.length && allFlag) {
      const pool = workers.map((w) => w.id).filter((id) => !items[id] || !items[id].status);
      for (const id of pool) ensure(id, { workerId: id }).status = status;
      allFlag = false; negate = false;
      return;
    }
    if (!targets.length && last && (status !== 'full' || !items[last].status)) targets = [last];
    for (const k of targets) items[k].status = status;
    pending = [];
    negate = false;
    allFlag = false;
  };

  for (let i = 0; i < tokens.length; i++) {
    if (consumed.has(i)) continue;
    const t = tokens[i];
    const k = t.k;

    // "aadha ghanta overtime"
    if (KW.half.has(k) && tokens[i + 1] && KW.hour.has(tokens[i + 1].k)) { addOvertime(0.5); consumed.add(i + 1); continue; }
    // "dopahar tak" = half day
    if ((k === 'dofar' || k === 'dophar' || k === 'lunch') && tokens[i + 1]?.k === 'tak') { consumed.add(i + 1); applyStatus('half'); continue; }
    // "double hazri"
    if (KW.double.has(k) && tokens[i + 1] && KW.hazri.has(tokens[i + 1].k)) { consumed.add(i + 1); addHazri(1); continue; }

    const num = readNumber(tokens, i);
    // numbers that are not money: hours, o'clock, dates, hazri counts
    if (num && tokens[num.end]) {
      const nk = tokens[num.end].k;
      const skip = (extra = 1) => { for (let x = i; x < num.end + extra; x++) consumed.add(x); };
      if (KW.hour.has(nk)) { addOvertime(num.raw); skip(); continue; }
      if (nk === 'baje' || KW.dateWord.has(nk)) { skip(); continue; }
      if (KW.hazri.has(nk) && num.raw >= 1 && num.raw <= 3) { addHazri(num.raw - 1); skip(); continue; }
      if (['log', 'logon', 'admi', 'jan', 'jane'].includes(nk) && num.raw < 100) { skip(); continue; }
    }
    // money amount
    if (num) {
      const after = tokens.slice(num.end, num.end + 4).map((x) => x.k);
      const before = tokens.slice(Math.max(0, i - 2), i).map((x) => x.k);
      const near = [...before, ...after];
      const moneyish = !num.wordy || num.sawMult || near.some((x) => KW.rupee.has(x) || KW.advance.has(x) || KW.payment.has(x));
      if (moneyish && num.value > 0) {
        let target = last && i - lastAt <= 4 ? last : null;
        if (!target) {
          for (let x = num.end; x < Math.min(tokens.length, num.end + 5); x++) {
            const m = matchName(tokens, x, workers);
            if (m) { target = m.key; registerMention(m, x); for (let c = 0; c < m.used; c++) consumed.add(x + c); break; }
          }
        }
        let type = null;
        for (let x = num.end; x < Math.min(tokens.length, num.end + 4); x++) {
          const kk = tokens[x].k;
          if (KW.advance.has(kk) || /^(adv|edv|adw)/.test(kk)) { type = 'advance'; consumed.add(x); break; }
          if (KW.deduct.has(kk)) { type = 'deduction'; consumed.add(x); break; }
          if (KW.payment.has(kk)) { type = 'payment'; consumed.add(x); break; }
          if (matchName(tokens, x, workers)) break;
        }
        if (!type) for (const kk of before) { if (KW.advance.has(kk)) type = 'advance'; if (KW.payment.has(kk)) type = 'payment'; if (KW.deduct.has(kk)) type = 'deduction'; }
        const guessed = !type;
        type = type || defaultMoney;
        if (target) {
          const it = ensure(target);
          it[type] += num.value;
          if (guessed) it.guessedType = true;
          if (it.needsAmount === type) it.needsAmount = null;
          pending = pending.filter((p) => p !== target);
        } else if (allFlag) { // "sabko 200 kharchi di"
          for (const w of workers) ensure(w.id, { workerId: w.id })[type] += num.value;
          allFlag = false;
        } else {
          warnings.push({ code: 'amount_no_name', amount: num.value });
        }
        for (let x = i; x < num.end; x++) consumed.add(x);
        i = num.end - 1;
        continue;
      }
    }

    // names
    const m = matchName(tokens, i, workers);
    if (m) {
      registerMention(m, i);
      i += m.used - 1;
      continue;
    }
    if (looksLikeUnknownName(tokens, i)) {
      const key = `new:${t.k}`;
      unknown[key] = { key, heard: t.orig, name: titleCase(t.roman) };
      registerMention({ key }, i);
      continue;
    }

    // keywords
    if (k === 'a' && tokens[i + 1] && KW.goneAfterAa.has(tokens[i + 1].k)) {
      consumed.add(i + 1);
      applyStatus(negate ? 'absent' : 'full');
      continue;
    }
    if (KW.neg.has(k)) { negate = true; continue; }
    if (KW.all.has(k)) { allFlag = true; continue; }
    if (KW.rest.has(k)) { allFlag = true; continue; }
    if (KW.half.has(k)) {
      if (tokens[i + 1] && KW.dayWord.has(tokens[i + 1].k)) consumed.add(i + 1);
      applyStatus('half');
      continue;
    }
    if (KW.full.has(k)) {
      if (tokens[i + 1] && KW.dayWord.has(tokens[i + 1].k)) consumed.add(i + 1);
      applyStatus('full');
      continue;
    }
    if (KW.absent.has(k)) { applyStatus('absent'); continue; }
    if (KW.present.has(k)) { applyStatus(negate ? 'absent' : 'full'); continue; }
    if (KW.advance.has(k) || /^(adv|edv|adw)/.test(k)) {
      if (last && !items[last].advance) { items[last].needsAmount = 'advance'; pending = pending.filter((p) => p !== last); }
      continue;
    }
    if (KW.payment.has(k)) {
      if (last && !items[last].payment) { items[last].needsAmount = 'payment'; pending = pending.filter((p) => p !== last); }
      continue;
    }
  }

  // "Aaj baarish mein kaam band tha": nobody is absent, the site was closed.
  if (!order.length && tokens.some((t) => KW.closed.has(t.k)) && tokens.some((t) => ['kam', 'sait', 'site', 'saait'].includes(t.k))) {
    for (const w of workers) ensure(w.id, { workerId: w.id }).status = 'closed';
  }

  // names said but never given a status ("Ramesh, Suresh" and nothing else) count as present
  for (const k of pending) if (!items[k].status) items[k].status = 'full';

  function addOvertime(hours) {
    const targets = pending.length ? pending : last ? [last] : [];
    for (const key of targets) { items[key].otHours += hours; if (!items[key].status) items[key].status = 'full'; }
    pending = [];
  }
  function addHazri(extra) {
    const targets = pending.length ? pending : last ? [last] : [];
    for (const key of targets) { items[key].extra = extra; items[key].status = 'full'; }
    pending = [];
  }
  function registerMention(mm, idx) {
    const it = ensure(mm.key, { workerId: mm.workerId });
    if (mm.ambiguous) ambiguous[mm.key] = { key: mm.key, heard: mm.heard, candidates: mm.ambiguous };
    if (!pending.includes(mm.key)) pending.push(mm.key);
    last = mm.key;
    lastAt = idx;
    return it;
  }

  // sanity checks
  for (const key of order) {
    const it = items[key];
    const w = workers.find((x) => x.id === it.workerId);
    if (w && it.advance > 3 * (w.rate || 0)) warnings.push({ code: 'big_advance', key, amount: it.advance, rate: w.rate });
  }

  const mentioned = new Set(order.map((k) => items[k].workerId).filter(Boolean));
  const unmentioned = workers.filter((w) => !mentioned.has(w.id) && !w.inactive).map((w) => w.id);

  return {
    intent: 'daily',
    text,
    date: dateFromTokens(tokens, today),
    order,
    items,
    ambiguous: Object.values(ambiguous),
    unknown: Object.values(unknown),
    unmentioned,
    warnings,
    understood: order.length > 0 || warnings.length > 0,
  };
}

// Merge a spoken correction ("Nahi, Pappu poora din tha") over an earlier parse.
export function applyCorrection(base, correction) {
  const out = structuredClone(base);
  for (const key of correction.order) {
    const c = correction.items[key];
    if (!out.items[key]) { out.items[key] = { ...c }; out.order.push(key); continue; }
    const it = out.items[key];
    if (c.status) it.status = c.status;
    if (c.advance) it.advance = c.advance;
    if (c.payment) it.payment = c.payment;
    if (c.deduction) it.deduction = c.deduction;
    if (c.extra) it.extra = c.extra;
    if (c.otHours) it.otHours = c.otHours;
    if (c.status && c.status !== 'full' && !c.extra && !c.otHours) { it.extra = 0; it.otHours = 0; }
    if (c.needsAmount) it.needsAmount = c.needsAmount;
  }
  out.unmentioned = out.unmentioned.filter((id) => !correction.items[id]);
  for (const a of correction.ambiguous) if (!out.ambiguous.find((x) => x.key === a.key)) out.ambiguous.push(a);
  for (const u of correction.unknown) if (!out.unknown.find((x) => x.key === u.key)) out.unknown.push(u);
  out.warnings = [...out.warnings.filter((w) => w.code !== 'big_advance'), ...correction.warnings];
  return out;
}

// Replace a placeholder key (amb:..., new:...) with a real worker id.
export function resolvePlaceholder(parse, key, workerId) {
  const out = structuredClone(parse);
  const it = out.items[key];
  if (!it) return out;
  delete out.items[key];
  const existing = out.items[workerId];
  if (existing) {
    existing.status = it.status || existing.status;
    existing.advance += it.advance;
    existing.payment += it.payment;
    existing.deduction = (existing.deduction || 0) + (it.deduction || 0);
    existing.extra = it.extra || existing.extra || 0;
    existing.otHours = (existing.otHours || 0) + (it.otHours || 0);
  } else {
    out.items[workerId] = { ...it, key: workerId, workerId };
  }
  out.order = out.order.map((k) => (k === key ? workerId : k)).filter((k, i, a) => a.indexOf(k) === i);
  out.ambiguous = out.ambiguous.filter((a) => a.key !== key);
  out.unknown = out.unknown.filter((u) => u.key !== key);
  out.unmentioned = out.unmentioned.filter((id) => id !== workerId);
  return out;
}

export function dropPlaceholder(parse, key) {
  const out = structuredClone(parse);
  delete out.items[key];
  out.order = out.order.filter((k) => k !== key);
  out.ambiguous = out.ambiguous.filter((a) => a.key !== key);
  out.unknown = out.unknown.filter((u) => u.key !== key);
  return out;
}

export function isYes(text) {
  const ks = tokenize(text).map((t) => t.k);
  return ks.length > 0 && ks.length <= 5 && ks.some((k) => KW.yes.has(k)) && !ks.some((k) => KW.no.has(k));
}

export function isNo(text) {
  const ks = tokenize(text).map((t) => t.k);
  return ks.some((k) => KW.no.has(k));
}

// Just a number ("paanch sau", "500") — used when the app asks "kitna advance diya?"
export function parseAmount(text) {
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (n && n.value > 0) return n.value;
  }
  return null;
}
