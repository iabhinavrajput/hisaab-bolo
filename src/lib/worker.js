// Understands a worker speaking on his own phone: questions, complaints and requests.
// A complaint has a kind; the thekedar's "accept" then does the right correction.
// It never guesses: an unclear complaint is asked about, and an unclear answer is asked
// again or dropped, never sent to the thekedar as a complaint.
import { tokenize, set, KW, findDate, readNumber, dayAt, nameLike } from './parser.js';
import { soundsLike } from './translit.js';

const W = {
  wrong: set('galat', 'galti', 'gadbad', 'garbar', 'wrong', 'jhooth', 'jhuth', 'dhokha', 'bhool', 'bhul', 'chhoot', 'chhut', 'cheating', 'cheat', 'beimani', 'baimani', 'chori'),
  complain: set('shikayat', 'shikaayat', 'complaint', 'complain'),
  money: set('money', 'salary', 'sailri', 'balance', 'pending', 'due', 'paisa', 'paise', 'paisaa', 'paison', 'pisa', 'rupaya', 'rupiya', 'payment', 'pement', 'bhugtan',
    'mazdoori', 'majdoori', 'majduri', 'mazduri', 'majuri', 'tankhah', 'tankhwah', 'tanakhvah', 'tankha', 'hisaab', 'hisab', 'paid', 'bailens', 'bailans', 'account', 'owe'),
  got: set('get', 'got', 'received', 'paid', 'mila', 'mile', 'mili', 'milal', 'milla', 'diya', 'diye', 'die', 'dia', 'di', 'dihal', 'dihlas', 'hua', 'hui', 'hue', 'bhail'),
  want: set('need', 'want', 'chahiye', 'chaahiye', 'chahie', 'chaahie', 'chahi', 'chahin', 'chaahin', 'dedo', 'dijiye', 'dilwao', 'jarurat', 'zarurat', 'jaroorat', 'jarorat'),
  injury: set('girni', 'giral', 'girle', 'girlin', 'chot', 'ghayal', 'accident', 'eksident', 'zakhmi', 'jakhmi', 'gir', 'gira', 'giri', 'girgaya', 'hurt', 'injured', 'injury', 'fell', 'bleeding'),
  body: set('gor', 'god', 'anguri', 'kapar', 'muri', 'mudi', 'thehuna', 'ghutna', 'ankhi', 'hath', 'haath', 'pair', 'pao', 'paon', 'ungli', 'sir', 'kamar', 'aankh', 'ankh', 'pith', 'peeth', 'tang', 'taang', 'hand', 'leg', 'finger', 'head', 'back', 'eye', 'foot', 'arm'),
  hurtVerb: set('fut', 'phut', 'futal', 'tutal', 'katal', 'kat', 'kata', 'kati', 'kate', 'cut', 'tut', 'tuta', 'tooti', 'tuti', 'broke', 'broken', 'jal', 'jala', 'burnt', 'burned', 'lag', 'lagi', 'lagal'),
  future: set('aaunga', 'aaoonga', 'aungi', 'aaungi', 'aunga', 'paunga', 'paungi', 'jaunga', 'jaungi', 'aaib', 'aib', 'aaibo', 'aibo', 'paib', 'rahab', 'jaib', 'raheb', 'will', 'wont', 'tomorrow',
    'sakta', 'sakti', 'sakenge', 'rahunga', 'rahungi', 'rahenge', 'can', 'cant', 'cannot'),
  settled: set('tay', 'bola', 'bole', 'baat', 'bat', 'agreed', 'should', 'fixed'),
  marked: set('laga', 'lagaa', 'lagi', 'lagai', 'lagayi', 'lagaya', 'lagaye', 'lagae', 'lagai', 'lagaai', 'likha', 'likhi', 'likhal', 'likhla', 'likhle', 'lag', 'chadhi', 'chadha', 'lagawal', 'lagaval', 'lagal', 'marked', 'wrote', 'written'),
  more: set('zyada', 'jyada', 'jyaada', 'zyaada', 'jada', 'more', 'extra'),
  been: set('bhae', 'bhail', 'rahni', 'tha', 'thi', 'the', 'kiya', 'kiye', 'rahe', 'raha', 'rahni', 'rahli', 'rahal', 'kaile', 'kailin', 'kaini', 'bhail', 'was', 'did', 'worked', 'came'),
  month: set('mahine', 'mahina', 'month', 'maheene'),
  less: set('less', 'short', 'kum'),
  took: set('liya', 'liye', 'li', 'lia', 'took', 'taken', 'lihni', 'lihli', 'lele', 'lelin', 'leni', 'lihal', 'lihnin'),
  // answers that mean "never mind" to a follow-up question
  dropIt: set('rehne', 'rahne', 'cancel', 'chhodo', 'chhoro', 'chhodiye', 'chhoriye', 'nothing', 'forget', 'jane', 'jaane', 'baad', 'later', 'mind', 'leave', 'ok', 'okay', 'thik', 'theek', 'achha', 'accha', 'thanks', 'shukriya', 'dhanyavad', 'chhor', 'chhod', 'jae', 'chhorie', 'chhodie', 'kainsil', 'kainsal', 'remember', 'yaad', 'yad'),
};

// Questions the app can answer straight away.
const QUESTIONS = new Set(['summary', 'balance', 'days', 'month_days', 'advance', 'rate', 'payday', 'status', 'overtime_q']);
// Kinds that are useless without a day.
const NEEDS_DATE = new Set(['attendance', 'fullday', 'overtime']);

// All amounts said, without days of the month, counts of days, hours, times or phone numbers.
function amountsIn(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const d = dayAt(tokens, i);
    if (d) { i = d.end - 1; continue; }
    const n = readNumber(tokens, i);
    if (!n) continue;
    const next = tokens[n.end]?.k ?? '';
    const prev = tokens[i - 1]?.k ?? '';
    const skip = n.phone || n.value < 10 || KW.dateWord.has(next) || KW.hour.has(next) || next === 'baje' || ((KW.dayWord.has(next) || next === 'days') && n.value <= 60);
    if (!skip) out.push({ value: n.value, negated: (KW.neg.has(next) && next !== 'not') || prev === 'not', claimed: next === 'not' });
    i = n.end - 1;
  }
  return out;
}

// The amount the worker is claiming: "600, not 500" / "500 नहीं, 600" both give 600.
function amountIn(tokens) {
  const all = amountsIn(tokens);
  const claimed = all.find((a) => a.claimed);
  if (claimed) return claimed.value;
  const kept = all.filter((a) => !a.negated);
  return (kept.length ? kept[kept.length - 1] : all[all.length - 1])?.value ?? null;
}

// How many "N दिन" counts are said.
function amountsInDays(tokens) {
  let c = 0;
  for (let i = 0; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (!n) continue;
    if (KW.dayWord.has(tokens[n.end]?.k ?? '') || tokens[n.end]?.k === 'days') c++;
    i = n.end - 1;
  }
  return c;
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

// Someone else's name in the sentence ("सुरेश कल आया था", "मोहन को 500 चाहिए", "how much does Suresh have").
// Only a name-like word in a name's place counts, so "बता ना" or "पता नहीं" never do.
const AFTER_NAME = new Set(['ka', 'ki', 'ke', 'ko', 'ne', 'kal', 'aaj', 'aaya', 'aaye', 'aya', 'aye', 'aayi', 'ayi', 'kaa', 'bhi', 'ji', 'bhai', 'aail', 'ail']);
const AFTER_EN = new Set(['came', 'has', 'have', 'is', 'was', 'got', 'took', 'did', 's', 'ka', 'ki', 'ke', 'ko']);
const BEFORE_EN = new Set(['does', 'did', 'is', 'was', 'has', 'about', 'for']);
const NOT_NAMES = new Set(['mainne', 'maine', 'jura', 'juda', 'jora', 'joda', 'jodi', 'judi', 'kata', 'kati', 'hamne', 'humne', 'hamni', 'mujhe', 'mujhko', 'hamke', 'hamra', 'hamar', 'humko', 'hamko', 'tumne', 'aapne', 'apne', 'bata', 'batao', 'pata', 'bat', 'baat', 'kyon', 'kyun', 'will', 'marked', 'sirhi',
  'thekedar', 'theka', 'sahab', 'saheb', 'malik', 'munshi', 'kaam', 'kam', 'work', 'leave', 'today', 'yesterday', 'tomorrow', 'chhutti', 'ghar', 'ganv', 'gaon', 'mahine', 'hafte', 'saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday']);
function aboutSomeoneElse(tokens, self) {
  if (!self) return false;
  const mine = [self.name, self.nameHi].filter(Boolean).flatMap((n) => n.split(/\s+/));
  return tokens.some((t, i) => {
    if (!nameLike(t) || NOT_NAMES.has(t.k) || mine.some((m) => soundsLike(t.roman, m))) return false;
    if (findDate([t, { k: 'ko', roman: 'ko', orig: 'को' }], '2026-01-07', { shortDays: true })) return false; // the word itself is a day: "मंगल को", "सोम के"
    // English speech: Chrome writes names with a capital letter
    if (Object.values(W).some((s) => s.has(t.k))) return false;
    if (/^[a-z]/i.test(t.orig)) return /^[A-Z][a-z]/.test(t.orig) && (AFTER_EN.has(tokens[i + 1]?.k) || (i > 0 && BEFORE_EN.has(tokens[i - 1]?.k)));
    return AFTER_NAME.has(tokens[i + 1]?.k);
  });
}

export function parseWorkerQuery(text, today = new Date().toISOString().slice(0, 10), { self } = {}) {
  const tokens = tokenize(text);
  const ks = tokens.map((t) => t.k).filter((k) => k !== ',');
  const has = (s) => ks.some((k) => s.has(k));
  // "मैं कल आया था ना": a "na" at the end of a sentence is a tag, not a "not"
  const tagNa = ks.length > 2 && ['na', 'naa'].includes(ks[ks.length - 1]) && ['tha', 'thi', 'the', 'hai'].includes(ks[ks.length - 2]);
  // "मैं आज नहीं कल आया था": that "not" only corrects the day
  const dayWord = (k) => KW.today.has(k) || KW.yesterday.has(k) || KW.dayBefore.has(k);
  const dayFix = (i) => i > 0 && dayWord(ks[i - 1]) && dayWord(ks[i + 1] ?? '');
  const neg = ks.some((k, i) => KW.neg.has(k) && !(tagNa && i === ks.length - 1) && !dayFix(i));
  const wrong = has(W.wrong) || has(W.complain);
  // "kam" (less) and "kaam" (work) share a key, so look at the spelling
  const less = tokens.some((t) => t.roman === 'kam') || has(W.less);
  const date = findDate(tokens, today, { shortDays: true });
  const amounts = amountsIn(tokens);
  const amount = amountIn(tokens);
  // Bhojpuri "... कि ना" at the end asks ("काल्ह के हाजिरी लागल कि ना")
  const tagQ = ks.length > 2 && ks[ks.length - 1] === 'na' && ks[ks.length - 2] === 'ki';
  const question = tagQ || ['was', 'did', 'is', 'am', 'do', 'kya', 'kab', 'when', 'how', 'what', 'kitna', 'kitne', 'kitni', 'ketna', 'kitte'].includes(ks[0]);
  const asks = question || has(KW.ask) || ks.includes('kya') || (ks.includes('ka') && ks.includes('ba')); // Bhojpuri "का बा" = what is
  const r = (intent, extra = {}) => ({ intent, text, ...extra });

  const dispute = (kind, extra = {}) => {
    const out = { intent: 'dispute', kind, date: NEEDS_DATE.has(kind) ? date : date || today, amount, text, ...extra };
    return NEEDS_DATE.has(kind) && !out.date ? { intent: 'ask_date', kind, amount, hours: out.hours || null, text } : out;
  };

  // a day still to come: "कल नहीं आऊंगा", "10 तारीख को छुट्टी चाहिए", "I can't come tomorrow"
  const leave = () => {
    const ahead = (n) => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    let on = has(KW.today) ? today : ks.some((k) => ['narson', 'narso'].includes(k)) ? ahead(3) : has(KW.dayBefore) ? ahead(2) : ahead(1);
    const dayNum = tokens.map((_, i) => dayAt(tokens, i)).find(Boolean);
    if (dayNum && dayNum.month === undefined) { // "10 तारीख": the next 10th
      for (let x = 0; x <= 31; x++) if (Number(ahead(x).slice(8)) === dayNum.day) { on = ahead(x); break; }
    } else if (date && date !== today && !has(KW.yesterday) && !has(KW.dayBefore) && !ks.some((k) => ['narson', 'narso'].includes(k))) { // a weekday: its next turn
      for (let x = 1; x <= 31; x++) if (new Date(ahead(x) + 'T12:00:00').getDay() === new Date(date + 'T12:00:00').getDay()) { on = ahead(x); break; }
    }
    return dispute('leave', { date: on });
  };

  if (aboutSomeoneElse(tokens, self)) return r('other_worker');

  // "मैं गिर गया", "हाथ कट गया", "चोट लग गई": an injury, never a deduction
  if (has(W.injury) || (has(W.body) && has(W.hurtVerb))) return dispute('injury');
  const future = has(W.future) || (has(KW.yesterday) && ks.some((k) => ['aaunga', 'aunga', 'aaib', 'sakta', 'sakti'].includes(k)));
  if (future && (neg || has(KW.absent) || ks.includes('ganv') || ks.includes('gaon') || ks.includes('chhutti'))) return leave();
  if (has(KW.absent) && (has(W.want) || ks.some((k) => ['rahunga', 'rahungi', 'rahenge', 'leni'].includes(k)))) return leave();
  // "परसों गांव जाना है"
  if (ks.some((k) => ['jana', 'jaana', 'jaib', 'jayenge', 'jaenge'].includes(k)) && ks.some((k) => ['ganv', 'gaon', 'gaanv', 'ganve', 'gaanve', 'ghar', 'ghare', 'shadi', 'shaadi', 'bahar'].includes(k)) && !ks.some((k) => ['tha', 'thi', 'the', 'gaya', 'gayi', 'gail'].includes(k))) return leave();

  // "मेरा पूरा हिसाब बताओ", "महीने का हिसाब", "हिसाब सुनाओ": everything at once (days, wages, money got, what is left)
  if (ks.some((k) => ['hisab', 'hisaab', 'account', 'summary', 'samri', 'report', 'riport'].includes(k)) && !wrong && !neg && !amount
    && (ks.some((k) => ['pura', 'poora', 'pure', 'sara', 'saara', 'sare', 'sab', 'kul', 'full', 'whole', 'total', 'summary', 'samri', 'report', 'riport', 'sunao', 'sunaiye', 'sunaie', 'suna', 'sunain', 'sunai'].includes(k)) || has(W.month))) return r('summary', { period: has(W.month) ? 'month' : 'all' });
  // "मुझे हिसाब चाहिए": the balance, not money
  if (has(W.want) && ks.some((k) => ['hisaab', 'hisab', 'parchi'].includes(k)) && !amount && !has(KW.advance)) return r('balance');
  if (has(W.want) && (has(KW.advance) || has(W.money) || amount)) return dispute('advance_request');
  if ((ks.includes('give') || ks.includes('de') || ks.includes('dedo') || (ks.includes('can') && ks.includes('get'))) && (has(KW.advance) || amount) && !neg && !has(W.took)) return dispute('advance_request');
  if (future && !neg && !asks) return r('noted'); // "I will come tomorrow": nothing to record

  const extraHours = hoursIn(tokens) && (has(W.more) || ks.includes('upar'));
  if ((has(KW.overtime) || extraHours) && (neg || wrong || less || has(W.been) || date) && !asks) return dispute('overtime', { hours: hoursIn(tokens) });
  if (has(KW.overtime) && asks) return r('overtime_q');
  if (has(KW.deduct) && (!asks || ks.some((k) => ['kyon', 'kyun', 'kahe', 'why'].includes(k)))) return dispute('deduction');

  // rate: questions and claims ("मेरा रेट 600 है", "my rate should be 600", "600 तय हुई थी 500 नहीं")
  const rateWord = has(KW.rate) || (ks.includes('per') && ks.includes('day')) || (ks.some((k) => ['roz', 'roj', 'rozana'].includes(k)) && has(W.money));
  // "मेरी कितनी दिहाड़ी बनी": how many days' wages, not the rate
  if (has(KW.rate) && ks.some((k) => ['bani', 'bane', 'bana', 'banin', 'banal'].includes(k)) && asks) return r(has(W.month) ? 'month_days' : 'days');
  // "मुझे रोज के कितने मिलते हैं", "एक दिन का कितना देते हो"
  const perDay = ks.some((k) => ['roz', 'roj', 'rozana', 'daily'].includes(k)) || (ks.includes('ek') && ks.includes('din') && ks.includes('ka'));
  if ((perDay || ks.some((k) => ['majuri', 'majoori', 'mazduri', 'majduri', 'dihari'].includes(k))) && ks.some((k) => ['ketna', 'kitna', 'kitni', 'ketni'].includes(k)) && !has(W.month) && !ks.some((k) => ['bani', 'banal', 'bane', 'baki', 'bakaya'].includes(k)) && !amount && !ks.some((k) => KW.dayWord.has(k) && k !== 'din')) return r('rate');
  if (perDay && asks && ks.some((k) => ['milte', 'milta', 'mileta', 'dete', 'deta', 'dene', 'milela', 'milat'].includes(k)) && !amount) return r('rate');
  if (rateWord && asks && !wrong && !amount) return r('rate');
  if (rateWord && amount && !has(KW.advance) && !ks.some((k) => ['mila', 'mile', 'mili', 'milal', 'diya', 'diye', 'dihal', 'got', 'paid', 'received'].includes(k)) && (wrong || less || neg || has(W.settled) || ks.some((k) => ['hai', 'ba', 'is', 'mera', 'meri', 'my'].includes(k)))) return dispute('rate');
  if (has(W.settled) && amount && ks.some((k) => ['tay', 'roz', 'roj', 'agreed'].includes(k))) return dispute('rate');
  if (has(KW.rate) && (wrong || less) && !amount && !has(KW.hazri)) return dispute('rate'); // "मेरा रेट कम है", "my rate is wrong"

  // advance: "मैंने 200 एडवांस नहीं लिया", "1000 लिखा है मैंने 500 लिया", "I took 300 not 500"
  if (amounts.length >= 2 && ((has(KW.advance) && (has(W.took) || has(W.marked) || neg)) || (has(W.took) && (has(W.marked) || neg) && !has(W.got)))) {
    const [a, b] = amounts;
    return dispute('advance', { amount: Math.abs(a.value - b.value) });
  }
  if (has(KW.advance) && (neg || wrong || has(W.more)) && !asks) return dispute('advance');

  // "मंगल का पैसा नहीं जुड़ा", "कल का पैसा नहीं जोड़ा": that day's wage was not written
  if (date && has(W.money) && neg && ks.some((k) => ['jura', 'juda', 'judi', 'jura', 'jora', 'joda', 'jodi', 'jori', 'lagaa', 'laga', 'likha'].includes(k)) && !asks) return dispute('attendance');
  // payment: "पैसे नहीं मिले", "1500 कम मिले", "you paid me less", "पेमेंट नहीं हुआ"
  if ((has(W.money) || amount) && neg && has(W.got)) return dispute('payment');
  if ((has(W.money) || amount || has(W.got)) && less && !asks && !ks.some((k) => KW.dayWord.has(k))) return dispute('payment');

  // attendance
  const halfMarked = has(KW.half) && (has(W.marked) || wrong || ks.some((k) => ['kyon', 'kyun', 'why'].includes(k)));
  const fullClaim = has(KW.full) && (ks.some((k) => KW.dayWord.has(k)) || date) && (has(W.been) || has(KW.present) || neg);
  if ((halfMarked || fullClaim) && !(question && !halfMarked)) return dispute('fullday');
  if (has(KW.absent) && (has(W.marked) || wrong) && !question) return dispute('attendance');
  if (has(KW.hazri) && (neg || wrong || less) && !question) return dispute('attendance');
  if ((has(KW.hazri) || question) && date && (has(KW.present) || has(KW.hazri) || has(W.marked) || ks.includes('present'))) return r('status', { date });
  if (has(KW.hazri) && asks) return r(has(W.month) || ks.includes('pure') ? 'month_days' : 'days');
  if (less && ks.some((k) => KW.dayWord.has(k)) && !asks) return dispute('attendance');
  // "6 दिन काम किया और 4 दिन लगाए"
  if (has(W.marked) && amountsInDays(tokens) >= 2 && !asks) return dispute('attendance');
  // "मैं आज आया हूं": telling, not complaining. Answer with today's record.
  if (!asks && date === today && has(KW.present) && !ks.some((k) => ['tha', 'thi', 'the', 'rahni', 'rahe'].includes(k)) && !neg && ks.some((k) => ['hun', 'hu', 'hoon', 'hain', 'hai', 'ba', 'bani', 'baani', 'am', 'here'].includes(k))) return r('status', { date });
  if (!asks && (has(KW.present) || (date && has(W.been)))) {
    if (neg) return dispute('general'); // "main kal nahi aaya tha": not a claim for wages
    return dispute('attendance');
  }
  if (wrong && date) return dispute('attendance');
  if (wrong) return r('ask_kind');

  // questions
  if (date && date !== today && asks && !has(W.money)) return r('status', { date });
  if ((ks.some((k) => ['kitne', 'kitna', 'kitni', 'ketna', 'ketne'].includes(k)) || (ks.includes('how') && ks.includes('many'))) && ks.some((k) => KW.dayWord.has(k) || k === 'days') && !has(KW.rest)) {
    return r(has(W.month) ? 'month_days' : 'days');
  }
  if (has(W.been) && ks.some((k) => KW.dayWord.has(k)) && !question) return r('days');
  if (ks.some((k) => ['kab', 'when', 'kahiya', 'kahia'].includes(k)) && (has(W.money) || has(W.got) || ks.includes('payday') || ks.some((k) => ['mili', 'hoi', 'milega', 'milegi', 'hoga'].includes(k)))) return r('payday');
  if (ks.includes('payday')) return r('payday');
  if (has(KW.advance)) return r('advance');
  if (has(KW.rest) || has(W.money) || ks.includes('parchi') || (asks && ks.some((k) => ['much', 'kitna', 'ketna'].includes(k)))) return r('balance');
  return r('help');
}

// The worker's answer to "किस दिन की बात है?" / "किस बात की शिकायत है?".
// A new question is answered, a new complaint is taken, "never mind" cancels, and
// anything unclear is asked once more and then dropped: never a complaint by guesswork.
export function continueWorkerQuery(ask, text, today, opts = {}) {
  const tokens = tokenize(text);
  const ks = tokens.map((t) => t.k).filter((k) => k !== ',');
  const has = (s) => ks.some((k) => s.has(k));
  const full = `${ask.text}. ${text}`;
  const date = findDate(tokens, today, { shortDays: true });
  const fresh = parseWorkerQuery(text, today, opts);
  if (ks.length <= 3 && (has(W.dropIt) || (ks.some((k) => ['rahe', 'jae', 'jane', 'chhor', 'chhod'].includes(k)) && ks.some((k) => ['din', 'di', 'da', 'do', 'dijiye', 'dijie'].includes(k))))) return { intent: 'cancelled', text };

  // the same complaint said again: ask once more
  if (fresh.intent === ask.intent && (ask.tries || 0) < 1) return { ...ask, tries: (ask.tries || 0) + 1 };
  const asking = ks.some((k) => ['kitna', 'kitne', 'kitni', 'ketna', 'kya', 'kab', 'how', 'what', 'when', 'batao', 'bata', 'bataiye', 'kahiya', 'kawan'].includes(k));
  const kindReply = ask.intent === 'ask_kind' && !asking;
  if (QUESTIONS.has(fresh.intent) && !kindReply && !(ask.intent === 'ask_date' && date && fresh.intent === 'status')) return fresh;
  if (fresh.intent === 'other_worker') return fresh;
  if (fresh.intent === 'dispute' && fresh.kind !== 'general' && fresh.kind !== 'attendance') return { ...fresh, text: full };

  // "अगले सोमवार" is not a day that has passed: ask again
  const ahead = ks.some((k) => ['agle', 'agla', 'next', 'aane', 'tomorrow'].includes(k));
  if (ask.intent === 'ask_date' && date && !ahead) {
    return { intent: 'dispute', kind: ask.kind, date, amount: amountIn(tokens) ?? ask.amount, hours: hoursIn(tokens) ?? ask.hours, text: full };
  }
  if (ask.intent === 'ask_kind') {
    const amount = amountIn(tokens);
    const make = (kind) => (NEEDS_DATE.has(kind) && !date
      ? { intent: 'ask_date', kind, amount, hours: hoursIn(tokens), text: full }
      : { intent: 'dispute', kind, date: date || today, amount, hours: hoursIn(tokens), text: full });
    if (has(KW.overtime)) return make('overtime');
    if (has(KW.advance)) return make('advance');
    if (has(KW.deduct)) return make('deduction');
    if (has(KW.rate) && !ks.some((k) => ['hajiri', 'haziri', 'hazri', 'hajri', 'attendance'].includes(k))) return make('rate'); // "दिहाड़ी" here means the daily rate
    if (has(W.money)) return make('payment');
    if (has(KW.hazri) || has(KW.present) || ks.some((k) => KW.dayWord.has(k)) || date) return make('attendance');
  }
  if (fresh.intent === 'dispute' && fresh.kind === 'attendance' && fresh.date) return { ...fresh, text: full };

  // "नहीं", "ठीक है", "जाने दो", "रहने दो", "कुछ नहीं", "never mind", "ok"
  const dropIt = has(W.dropIt) || has(KW.no) || isNoLike(ks) || (ks.includes('rahe') && ks.some((k) => ['d', 'da', 'do', 'di'].includes(k)))
    || (ks.some((k) => ['kuchh', 'kuchhu', 'koi'].includes(k)) && (ks.some((k) => KW.neg.has(k)) || ks.includes('bat')));
  if (dropIt) return { intent: 'cancelled', text };
  // a real complaint in his own words ("ठेकेदार गाली देता है"): send it as it is
  if (ask.intent === 'ask_kind' && ks.length >= 3) return { intent: 'dispute', kind: 'general', date: date || today, amount: null, text: full };
  // unclear: ask once more, then let it go
  if ((ask.tries || 0) < 1) return { ...ask, tries: (ask.tries || 0) + 1 };
  return { intent: 'cancelled', text };
}

const isNoLike = (ks) => ks.length <= 3 && ks.some((k) => ['nahi', 'nahin', 'na', 'no'].includes(k));
