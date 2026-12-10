// Wage maths and the voice/WhatsApp messages built from it.
// Shared by the browser and the server.

// India time (UTC+5:30), whatever the computer's clock zone: a server in Docker or on Render runs in UTC
export const todayISO = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);

export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

// Weeks run Monday to Sunday; Saturday is payday.
export function weekStart(iso) {
  const d = new Date(iso + 'T12:00:00');
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff);
  return d.toISOString().slice(0, 10);
}

export const weekEnd = (iso) => addDays(weekStart(iso), 6);

export function formatINR(n) {
  const v = Math.round(Number(n) || 0);
  return '₹' + v.toLocaleString('en-IN');
}

export const dayValue = (status) => (status === 'full' ? 1 : status === 'half' ? 0.5 : 0);

// What one attendance record earns. "extra" is overtime or dedh/double hazri in days.
// "rate" is kept on old records when the worker's rate changes later.
export const attEarn = (a, worker) => (a.rate ?? worker.rate) * (dayValue(a.status) + (a.extra || 0));

export function attendanceOn(db, workerId, date) {
  return db.attendance.find((a) => a.workerId === workerId && a.date === date) || null;
}

export function summary(db, worker, from = '0000-01-01', to = '9999-12-31') {
  const inRange = (d) => d >= from && d <= to;
  let full = 0, half = 0, absent = 0, advance = 0, payment = 0, deduction = 0, credit = 0, earned = 0, extra = 0;
  for (const a of db.attendance) {
    if (a.workerId !== worker.id || !inRange(a.date)) continue;
    earned += attEarn(a, worker);
    extra += a.extra || 0;
    if (a.status === 'full') full++;
    else if (a.status === 'half') half++;
    else if (a.status === 'absent') absent++;
  }
  for (const m of db.money) {
    if (m.workerId !== worker.id || !inRange(m.date)) continue;
    if (m.type === 'advance') advance += m.amount;
    else if (m.type === 'payment') payment += m.amount;
    else if (m.type === 'deduction') deduction += m.amount;
    else if (m.type === 'credit') credit += m.amount; // given back after a complaint
  }
  const days = full + half / 2;
  return { full, half, absent, days, extra, earned, advance, payment, deduction, credit };
}

export function balance(db, worker, upTo = '9999-12-31') {
  const s = summary(db, worker, '0000-01-01', upTo);
  return Math.round(s.earned + s.credit - s.advance - s.payment - s.deduction);
}

export function weekSummary(db, worker, iso) {
  const from = weekStart(iso);
  const to = weekEnd(iso);
  return { ...summary(db, worker, from, to), from, to, balance: balance(db, worker) };
}

export function yearDays(db, worker, year) {
  const s = summary(db, worker, `${year}-01-01`, `${year}-12-31`);
  return s.days;
}

// 0.5 is said as "half" (आधा), 2.5 as 2.5
const fmtDays = (n, lang = 'hi') => (Number.isInteger(n) ? String(n) : n === 0.5 && lang !== 'en' ? 'आधा' : String(Number(n.toFixed(2)))); // 1.25 stays 1.25

const displayName = (w, lang) => (lang === 'en' ? w.name.split(' ')[0] : (w.nameHi || w.name).split(' ')[0]);

const T = {
  hi: {
    saved: (n, when) => `${n} जी, ${when} का हिसाब लिख लिया।`,
    today: 'आज', on: (d) => d,
    full: 'पूरा दिन लगा।', half: 'आधा दिन लगा।', absent: 'छुट्टी लगी है।', closed: 'काम बंद था।',
    ot: (h) => `${h === '1' ? '1 घंटा' : h === 'आधा' ? 'आधा घंटा' : `${h} घंटे`} ओवरटाइम जुड़ा।`, extra: (x) => `${x === 'आधा' ? 'आधी' : x} हाज़िरी और जुड़ी।`, cut: (a) => `${a} कटौती हुई।`,
    kinds: { attendance: 'हाज़िरी', fullday: 'पूरे दिन', overtime: 'ओवरटाइम', advance: 'एडवांस', deduction: 'कटौती', payment: 'पैसे', rate: 'दिहाड़ी', advance_request: 'एडवांस माँगने', leave: 'छुट्टी', injury: 'चोट', general: 'यह' },
    sent: (n, k) => `${n} जी, ${k} वाली बात ठेकेदार जी को भेज दी है। जवाब आते ही बताएंगे।`,
    injury: (n) => `${n} जी, चोट की बात ठेकेदार जी को भेज दी है। हालत गंभीर हो तो तुरंत 112 पर फ़ोन कीजिए।`,
    okHalf: (n, d) => `${n} जी, ठेकेदार जी ने मान लिया। ${d} का आधा दिन जोड़ दिया गया।`,
    okOt: (n, h) => `${n} जी, ठेकेदार जी ने मान लिया। ${h === '1' ? '1 घंटा' : h === 'आधा' ? 'आधा घंटा' : `${h} घंटे`} ओवरटाइम जोड़ दिया गया।`,
    okCredit: (n, a) => `${n} जी, ठेकेदार जी ने मान लिया। ${a} आपके हिसाब में वापस जोड़ दिए गए।`,
    okRate: (n, a) => `${n} जी, ठेकेदार जी ने मान लिया। इस हफ्ते से आपकी दिहाड़ी ${a} है।`,
    okAdvance: (n, a) => `${n} जी, आपको ${a} एडवांस दिया गया।`,
    okPlain: (n, k) => `${n} जी, ठेकेदार जी ने ${k} वाली बात मान ली।`,
    no: (n, k) => `${n} जी, ठेकेदार जी ने ${k} वाली बात नहीं मानी। बात करनी हो तो उनसे मिलिए।`,
    alreadyFull: (n, d) => `${n} जी, ${d} की पूरी हाज़िरी पहले से लगी है।`,
    isHalf: (n, d) => `${n} जी, ${d} का आधा दिन लगा है। पूरा दिन किया था तो बोलिए: पूरा दिन किया था।`,
    alreadyOpen: (n) => `${n} जी, यह बात पहले से भेजी हुई है। जवाब का इंतज़ार है।`,
    askDate: 'किस दिन की बात है? जैसे कल, सोमवार, या 25 तारीख।',
    askKind: 'किस बात की शिकायत है? हाज़िरी, एडवांस, पैसा, दिहाड़ी या ओवरटाइम?',
    help: (n) => `${n} जी, आप पूछ सकते हैं: मेरा कितना बाकी है। या बता सकते हैं: मैं कल भी आया था।`,
    cancelled: 'ठीक है, रहने देते हैं।',
    sendFail: 'अभी बात नहीं पहुँची। थोड़ी देर में फिर बोलिए, या ठेकेदार जी से सीधे बात कीजिए।',
    rate: (n, a) => `${n} जी, आपकी दिहाड़ी ${a} है।`,
    payday: (n, b) => `${n} जी, हिसाब शनिवार को होता है। अभी आपका ${b} बाकी है।`,
    month: (n, d) => `${n} जी, इस महीने ${d === '1' ? '1 दिन हुआ' : d === 'आधा' ? 'आधा दिन हुआ' : `${d} दिन हुए`}।`,
    noEntry: (n, d) => `${n} जी, ${d} की हाज़िरी अभी नहीं लिखी गई है।`,
    status: (n, d, s) => `${n} जी, ${d}: ${s}`,
    adv: (a) => `${a} एडवांस मिला।`, paid: (a) => `${a} का भुगतान मिला।`,
    week: (d, a, b, o, last) => `${last ? 'उस हफ्ते' : 'इस हफ्ते'} ${d} दिन, ${a} एडवांस। ${o ? `${o} ज़्यादा ले लिया है, अगली मज़दूरी से कटेगा।` : `कुल बाकी ${b}।`}`,
    balance: (n, d, a, b) => `${n} जी, इस हफ्ते आपने ${d} दिन काम किया, ${a} एडवांस लिया। आपका कुल ${b} बाकी है।`,
    days: (n, d, f, h) => `${n} जी, इस हफ्ते ${d === 'आधा' ? 'आधा दिन हुआ' : d === '1' ? '1 दिन हुआ' : `${d} दिन हुए`}।${h && f ? ` ${f} पूरे दिन और ${h} आधे दिन।` : ''}`,
    owes: (n, d, a, o) => `${n} जी, इस हफ्ते आपने ${d} दिन काम किया, ${a} एडवांस लिया। आपने ${o} ज़्यादा ले लिया है, यह अगली मज़दूरी से कटेगा।`,
    owesNow: (o) => `${o} ज़्यादा दिया गया है, अगली मज़दूरी से कटेगा।`,
    otherWorker: (n) => `${n} जी, आप सिर्फ़ अपना हिसाब पूछ सकते हैं। दूसरों का हिसाब ठेकेदार जी से पूछिए।`,
    noted: (n) => `${n} जी, ठीक है। कुछ पूछना हो तो बोलिए।`,
    otWeek: (n, h) => (h ? `${n} जी, इस हफ्ते ${h} घंटे ओवरटाइम हुआ।` : `${n} जी, इस हफ्ते कोई ओवरटाइम नहीं लिखा।`),
    seenMsg: (n, k) => `${n} जी, ठेकेदार जी ने ${k} वाली बात देख ली है।`,
    advance: (n, a) => `${n} जी, इस हफ्ते आपने ${a} एडवांस लिया है।`,
    dispute: (n) => `${n} जी, आपकी बात ठेकेदार जी को भेज दी है। जवाब आते ही बताएंगे।`,
    disputeOk: (n, d) => `${n} जी, ठेकेदार जी ने मान लिया। ${d} का पूरा दिन जोड़ दिया गया।`,
    disputeNo: (n, d) => `${n} जी, ठेकेदार जी के हिसाब से ${d} को आप नहीं आए थे। बात करनी हो तो उनसे मिलिए।`,
    slip: (n, p, d, b) => `${n} जी, आपको ${p} का भुगतान हो गया। इस हफ्ते ${d} दिन। ${b ? `अभी ${b} बाकी है।` : 'अब कुछ बाकी नहीं।'}`,
  },
  bho: {
    saved: (n, when) => `${n} जी, ${when} के हिसाब लिखा गइल।`,
    today: 'आज', on: (d) => d,
    full: 'पूरा दिन लागल।', half: 'आधा दिन लागल।', absent: 'छुट्टी लागल बा।', closed: 'काम बंद रहल।',
    ot: (h) => `${h === 'आधा' ? 'आधा' : h} घंटा ओवरटाइम जुड़ल।`, extra: (x) => `${x === 'आधा' ? 'आधा' : x} हाजिरी अउरी जुड़ल।`, cut: (a) => `${a} कटल बा।`,
    kinds: { attendance: 'हाज़िरी', fullday: 'पूरा दिन', overtime: 'ओवरटाइम', advance: 'एडवांस', deduction: 'कटौती', payment: 'पइसा', rate: 'दिहाड़ी', advance_request: 'एडवांस माँगे', leave: 'छुट्टी', injury: 'चोट', general: 'ई' },
    sent: (n, k) => `${n} जी, ${k} वाला बात ठेकेदार जी तक पहुँचा दिहल गइल।`,
    injury: (n) => `${n} जी, चोट के बात ठेकेदार जी तक पहुँचा दिहल गइल। हालत खराब होखे त तुरंत 112 पर फोन करीं।`,
    okHalf: (n, d) => `${n} जी, ठेकेदार जी मान गइलें। ${d} के आधा दिन जोड़ दिहल गइल।`,
    okOt: (n, h) => `${n} जी, ठेकेदार जी मान गइलें। ${h} घंटा ओवरटाइम जोड़ दिहल गइल।`,
    okCredit: (n, a) => `${n} जी, ठेकेदार जी मान गइलें। ${a} राउर हिसाब में वापस जोड़ दिहल गइल।`,
    okRate: (n, a) => `${n} जी, ठेकेदार जी मान गइलें। ए हफ्ता से रउआ के दिहाड़ी ${a} बा।`,
    okAdvance: (n, a) => `${n} जी, रउआ के ${a} एडवांस दिहल गइल।`,
    okPlain: (n, k) => `${n} जी, ठेकेदार जी ${k} वाला बात मान गइलें।`,
    no: (n, k) => `${n} जी, ठेकेदार जी ${k} वाला बात ना मनलें। बात करे के होखे त उनका से मिलीं।`,
    alreadyFull: (n, d) => `${n} जी, ${d} के पूरा हाज़िरी पहिले से लागल बा।`,
    isHalf: (n, d) => `${n} जी, ${d} के आधा दिन लागल बा। पूरा दिन कइले रहीं त बोलीं: पूरा दिन कइले रहनी।`,
    alreadyOpen: (n) => `${n} जी, ई बात पहिले से भेजल बा। जवाब के इंतज़ार बा।`,
    askDate: 'कवना दिन के बात बा? जइसे काल्ह, सोमार, चाहे 25 तारीख।',
    askKind: 'कवना बात के शिकायत बा? हाज़िरी, एडवांस, पइसा, दिहाड़ी कि ओवरटाइम?',
    help: (n) => `${n} जी, रउआ पूछ सकत बानी: हमार केतना बाकी बा। चाहे बताईं: हम काल्ह आइल रहनी।`,
    cancelled: 'ठीक बा, रहे दीं।',
    sendFail: 'अबहीं बात ना पहुँचल। तनी देर में फेर बोलीं, चाहे ठेकेदार जी से सीधे बात करीं।',
    rate: (n, a) => `${n} जी, रउआ के दिहाड़ी ${a} बा।`,
    payday: (n, b) => `${n} जी, हिसाब शनिचर के होला। अबहीं ${b} बाकी बा।`,
    month: (n, d) => `${n} जी, ए महीना ${d} दिन भइल।`,
    noEntry: (n, d) => `${n} जी, ${d} के हाज़िरी अबहीं नइखे लिखल।`,
    status: (n, d, s) => `${n} जी, ${d}: ${s}`,
    adv: (a) => `${a} एडवांस मिलल।`, paid: (a) => `${a} के भुगतान मिलल।`,
    week: (d, a, b, o, last) => `${last ? 'ओह हफ्ता' : 'ए हफ्ता'} ${d} दिन, ${a} एडवांस। ${o ? `${o} बेसी ले लेले बानी, अगिला मजूरी से कटी।` : `कुल ${b} बाकी बा।`}`,
    balance: (n, d, a, b) => `${n} जी, ए हफ्ता रउआ ${d} दिन काम कइलीं, ${a} एडवांस लिहलीं। कुल ${b} बाकी बा।`,
    days: (n, d, f, h) => `${n} जी, ए हफ्ता ${d === 'आधा' ? 'आधा दिन' : `${d} दिन`} भइल।${h && f ? ` ${f} पूरा दिन अउरी ${h} आधा दिन।` : ''}`,
    owes: (n, d, a, o) => `${n} जी, ए हफ्ता रउआ ${d} दिन काम कइलीं, ${a} एडवांस लिहलीं। रउआ ${o} बेसी ले लेले बानी, ई अगिला मजूरी से कटी।`,
    owesNow: (o) => `${o} बेसी दिहल गइल बा, अगिला मजूरी से कटी।`,
    otherWorker: (n) => `${n} जी, रउआ खाली आपन हिसाब पूछ सकत बानी। दोसरा के हिसाब ठेकेदार जी से पूछीं।`,
    noted: (n) => `${n} जी, ठीक बा। कुछ पूछे के होखे त बोलीं।`,
    otWeek: (n, h) => (h ? `${n} जी, ए हफ्ता ${h} घंटा ओवरटाइम भइल।` : `${n} जी, ए हफ्ता कवनो ओवरटाइम नइखे लिखाइल।`),
    seenMsg: (n, k) => `${n} जी, ठेकेदार जी ${k} वाला बात देख लिहलें।`,
    advance: (n, a) => `${n} जी, ए हफ्ता रउआ ${a} एडवांस लिहले बानी।`,
    dispute: (n) => `${n} जी, राउर बात ठेकेदार जी तक पहुँचा दिहल गइल।`,
    disputeOk: (n, d) => `${n} जी, ठेकेदार जी मान गइलें। ${d} के पूरा दिन जोड़ दिहल गइल।`,
    disputeNo: (n, d) => `${n} जी, ठेकेदार जी के हिसाब से ${d} के रउआ ना आइल रहीं। बात करे के होखे त उनका से मिलीं।`,
    slip: (n, p, d, b) => `${n} जी, रउआ के ${p} के भुगतान हो गइल। ए हफ्ता ${d} दिन। ${b ? `अबहीं ${b} बाकी बा।` : 'अब कुछ बाकी नइखे।'}`,
  },
  en: {
    saved: (n, when) => `${n} ji, ${when === 'आज' ? "today's" : when} record is saved.`,
    today: 'आज', on: (d) => d,
    full: 'Full day.', half: 'Half day.', absent: 'Marked absent.', closed: 'Work was closed.',
    ot: (h) => `${h} ${h === '1' ? 'hour' : 'hours'} overtime added.`, extra: (x) => `${x} extra ${x === '1' ? 'day' : 'day'} added.`, cut: (a) => `${a} was deducted.`,
    kinds: { attendance: 'attendance', fullday: 'full day', overtime: 'overtime', advance: 'advance', deduction: 'deduction', payment: 'payment', rate: 'daily rate', advance_request: 'advance', leave: 'leave', injury: 'injury', general: '' },
    sent: (n, k) => `${n} ji, your ${k} message has been sent to the thekedar.`,
    injury: (n) => `${n} ji, your injury has been reported to the thekedar. If it is serious, call 112 now.`,
    okHalf: (n, d) => `${n} ji, the thekedar agreed. ${d} is now counted as a half day.`,
    okOt: (n, h) => `${n} ji, the thekedar agreed. ${h} ${h === '1' ? 'hour' : 'hours'} overtime added.`,
    okCredit: (n, a) => `${n} ji, the thekedar agreed. ${a} has been added back to your account.`,
    okRate: (n, a) => `${n} ji, the thekedar agreed. Your daily rate is ${a} from this week.`,
    okAdvance: (n, a) => `${n} ji, you have been given ${a} advance.`,
    okPlain: (n, k) => `${n} ji, the thekedar agreed to your ${k} message.`,
    no: (n, k) => `${n} ji, the thekedar did not agree to your ${k} message. Please speak to the thekedar.`,
    alreadyFull: (n, d) => `${n} ji, ${d} is already marked as a full day.`,
    isHalf: (n, d) => `${n} ji, ${d} is marked as a half day. If you worked the full day, say: I worked the full day.`,
    alreadyOpen: (n) => `${n} ji, this was already sent. Waiting for the reply.`,
    askDate: 'Which day? Say yesterday, Monday, or the 25th.',
    askKind: 'What is the complaint about? Attendance, advance, payment, rate or overtime?',
    help: (n) => `${n} ji, you can ask: how much is due to me? Or say: I came yesterday too.`,
    cancelled: 'Okay, cancelled.',
    sendFail: 'That did not go through. Please try again in a while, or speak to the thekedar.',
    rate: (n, a) => `${n} ji, your daily rate is ${a}.`,
    payday: (n, b) => `${n} ji, payday is Saturday. ${b} is due to you now.`,
    month: (n, d) => `${n} ji, you worked ${d} ${d === '1' ? 'day' : 'days'} this month.`,
    noEntry: (n, d) => `${n} ji, attendance for ${d} has not been written yet.`,
    status: (n, d, s) => `${n} ji, ${d}: ${s}`,
    adv: (a) => `You got ${a} advance.`, paid: (a) => `You were paid ${a}.`,
    week: (d, a, b, o, last) => `${last ? 'That week' : 'This week'}: ${d} ${String(d) === '1' ? 'day' : 'days'}, ${a} advance. ${o ? `You took ${o} more than you earned; it will be cut from your next wages.` : `Total due ${b}.`}`,
    balance: (n, d, a, b) => `${n} ji, this week you worked ${d} ${d === '1' ? 'day' : 'days'} and took ${a} advance. Total due to you: ${b}.`,
    days: (n, d, f, h) => `${n} ji, this week you worked ${d} ${d === '1' ? 'day' : 'days'}${h && f ? `: ${f} full and ${h} half ${h === 1 ? 'day' : 'days'}` : ''}.`,
    owes: (n, d, a, o) => `${n} ji, this week you worked ${d} ${d === '1' ? 'day' : 'days'} and took ${a} advance. You took ${o} more than you earned; it will be cut from your next wages.`,
    owesNow: (o) => `${o} was paid extra; it will be cut from the next wages.`,
    otherWorker: (n) => `${n} ji, you can only ask about your own account. Ask the thekedar about others.`,
    noted: (n) => `${n} ji, okay. Ask me anything about your account.`,
    otWeek: (n, h) => (h ? `${n} ji, ${h} ${h === '1' ? 'hour' : 'hours'} overtime this week.` : `${n} ji, no overtime this week.`),
    seenMsg: (n, k) => `${n} ji, the thekedar has seen your ${k} message.`,
    advance: (n, a) => `${n} ji, you have taken ${a} advance this week.`,
    dispute: (n) => `${n} ji, your message has been sent to the thekedar.`,
    disputeOk: (n, d) => `${n} ji, the thekedar agreed. ${d} is now counted as a full day.`,
    disputeNo: (n, d) => `${n} ji, as per the thekedar you were absent on ${d}. Please speak to him.`,
    slip: (n, p, d, b) => `${n} ji, you have been paid ${p}. ${d} ${d === '1' ? 'day' : 'days'} this week. ${b ? `${b} is still due.` : 'Nothing is due now.'}`,
  },
};

export const langOf = (w) => (T[w.language] ? w.language : 'hi');

const prettyDate = (iso, lang) => {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'long' }); // "7 दिसंबर", not "7 दिस॰" (spoken badly)
};

export function dailyMessage(db, worker, date, item, today = todayISO()) {
  const lang = langOf(worker);
  const t = T[lang];
  const n = displayName(worker, lang);
  const when = date === today ? t.today : prettyDate(date, lang);
  const parts = [t.saved(n, when)];
  const att = attendanceOn(db, worker.id, date);
  if (att) parts.push(t[att.status]);
  if (item?.otHours) parts.push(t.ot(fmtDays(item.otHours, lang)));
  else if (item?.extra) parts.push(t.extra(fmtDays(item.extra, lang)));
  if (item?.deduction) parts.push(t.cut(formatINR(item.deduction)));
  if (item?.advance) parts.push(t.adv(formatINR(item.advance)));
  if (item?.payment) parts.push(t.paid(formatINR(item.payment)));
  const w = weekSummary(db, worker, date);
  // a day of an earlier week is told as "that week"; money owed back is said, not hidden as ₹0
  const last = weekStart(date) !== weekStart(today);
  parts.push(t.week(fmtDays(w.days, lang), formatINR(w.advance), formatINR(Math.max(0, w.balance)), w.balance < 0 ? formatINR(-w.balance) : '', last));
  return { lang, text: parts.join(' ') };
}

export const DISPUTE_KINDS = Object.keys(T.hi.kinds);

function disputeText(t, n, intent, { kind = 'attendance', date, amount, hours, half }, lang) {
  const day = date ? prettyDate(date, lang) : '';
  const k = t.kinds[kind];
  if (intent === 'dispute') return kind === 'injury' ? t.injury(n) : kind === 'attendance' || kind === 'general' ? t.dispute(n) : t.sent(n, k);
  if (intent === 'disputeNo') return kind === 'attendance' ? t.disputeNo(n, day) : t.no(n, k);
  if (kind === 'injury' || kind === 'general') return t.seenMsg(n, k); // seen, not "agreed"
  if (kind === 'attendance' || kind === 'fullday') return half ? t.okHalf(n, day) : t.disputeOk(n, day);
  if (kind === 'overtime') return t.okOt(n, fmtDays(hours, lang));
  if (kind === 'rate') return t.okRate(n, formatINR(amount));
  if (kind === 'advance_request') return t.okAdvance(n, formatINR(amount));
  if (['advance', 'deduction', 'payment'].includes(kind) && amount) return t.okCredit(n, formatINR(amount));
  return t.okPlain(n, k);
}

export function workerReply(db, worker, intent, today = todayISO(), extra = {}) {
  const lang = langOf(worker);
  const t = T[lang];
  const n = displayName(worker, lang);
  const w = weekSummary(db, worker, today);
  let text;
  if (intent === 'days') text = t.days(n, fmtDays(w.days, lang), w.full, w.half);
  else if (intent === 'advance') text = t.advance(n, formatINR(w.advance));
  else if (['dispute', 'disputeOk', 'disputeNo'].includes(intent)) text = disputeText(t, n, intent, extra, lang);
  else if (intent === 'ask_date') text = t.askDate;
  else if (intent === 'ask_kind') text = t.askKind;
  else if (intent === 'cancelled') text = t.cancelled;
  else if (intent === 'sendFail') text = t.sendFail;
  else if (intent === 'help') text = t.help(n);
  else if (intent === 'rate') text = t.rate(n, formatINR(worker.rate));
  else if (intent === 'payday') text = t.payday(n, formatINR(Math.max(0, w.balance)));
  else if (intent === 'month_days') text = t.month(n, fmtDays(summary(db, worker, `${today.slice(0, 7)}-01`, `${today.slice(0, 7)}-31`).days, lang));
  else if (intent === 'status') {
    const a = attendanceOn(db, worker.id, extra.date);
    text = a ? t.status(n, prettyDate(extra.date, lang), t[a.status]) : t.noEntry(n, prettyDate(extra.date, lang));
  } else if (['alreadyFull', 'isHalf', 'alreadyOpen'].includes(intent)) text = t[intent](n, prettyDate(extra.date, lang));
  else if (intent === 'slip') text = t.slip(n, formatINR(extra.amount), fmtDays(w.days, lang), w.balance > 0 ? formatINR(w.balance) : '') + (w.balance < 0 ? ' ' + t.owesNow(formatINR(-w.balance)) : '');
  else if (intent === 'other_worker') text = t.otherWorker(n);
  else if (intent === 'noted') text = t.noted(n);
  else if (intent === 'overtime_q') {
    const h = db.attendance.filter((a) => a.workerId === worker.id && a.date >= w.from && a.date <= w.to).reduce((x, a) => x + (a.otHours || 0), 0);
    text = t.otWeek(n, h ? fmtDays(h, 'en') : '');
  } else if (w.balance < 0) text = t.owes(n, fmtDays(w.days, lang), formatINR(w.advance), formatINR(-w.balance));
  else text = t.balance(n, fmtDays(w.days, lang), formatINR(w.advance), formatINR(Math.max(0, w.balance)));
  return { lang, text: text.replace(/\s{2,}/g, ' ') };
}

export const speechLang = (lang) => (lang === 'en' ? 'en-IN' : 'hi-IN');
