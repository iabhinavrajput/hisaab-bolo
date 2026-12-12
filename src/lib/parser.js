
// Rule-based parser for spoken Hindi / Hinglish / Bhojpuri wage entries.
// Works with no API key. Input can be Devanagari (Chrome hi-IN output) or Roman.
//
//   "Aaj Ramesh, Suresh aur Pappu aaye. Pappu half-day. Suresh ko 500 advance diya."
//   "आज रमेश सुरेश और पप्पू आए पप्पू हाफ डे सुरेश को 500 एडवांस दिया"
//
// Output: { intent, date, items: { key: {workerId|placeholder, status, advance, payment, ...} },
//           ambiguous, unknown, unmentioned, warnings }

import { translit, wkey, soundsLike, nkey, closeName } from './translit.js';


export const set = (...words) => new Set(words.map(wkey));

export const KW = {
  present: set('ailaind', 'ailend', 'island', 'il', 'aileind', 'upasthit', 'upasthiti', 'pahunchal', 'pahuncha', 'pahunche', 'pahunchi', 'pahunch', 'pahunchle', 'prejent', 'prezent', 'ain', 'aain', 'ayin', 'aayin', 'aail', 'ail', 'aile', 'ailin', 'aailin', 'ailen', 'ailan', 'ailein', 'aail', 'arrived', 'attended', 'worked', 'aaye', 'aaya', 'aayi', 'aae', 'aai', 'aaee', 'aayee', 'aaye the', 'aye', 'aya', 'ayi', 'ae',
    'aayen', 'aayein', 'present', 'hajir', 'hazir', 'haajir', 'haazir', 'pahunche', 'pahuncha', 'pahunchi', 'came', 'come'),
  goneAfterAa: set('gaye', 'gae', 'gaya', 'gayi', 'gai', 'gaee', 'gail', 'gayil', 'gailen'),
  absent: set('eksident', 'eksidnt', 'accident', 'chhoti', 'ebsent', 'absent', 'gairhajir', 'gairhazir', 'gairhajiri', 'gairhaziri', 'gerhajiri', 'anupasthit', 'bimar', 'beemar', 'bimaar', 'bemar', 'bokhar', 'bukhar', 'sick', 'ill', 'holiday', 'chhutti', 'chutti', 'chhuti', 'chuti', 'chhuttee', 'naga', 'naaga', 'naagaa', 'gayab', 'gaayab', 'gaib', 'leave'),
  neg: set('nahi', 'nahin', 'naheen', 'nahee', 'nai', 'na', 'naa', 'nhi', 'naikhe', 'nikhe', 'naikhan', 'naikhi', 'wont', 'cant', 'cannot', 'not', 'didnt', 'dont', 'doesnt', 'wasnt', 'werent', 'never'),
  full: set('ful', 'phul', 'poora', 'pura', 'poore', 'pure', 'puri', 'poori', 'full', 'pooraa', 'pooree'),
  half: set('half', 'haaf', 'haf', 'aadha', 'aadhe', 'aadhi', 'adha', 'adhe', 'adhi', 'aadhaa', 'aadhee', 'halfday'),
  dayWord: set('din', 'day', 'diwas', 'dihadi'),
  all: set('evrivan', 'evribadi', 'sabka', 'sabki', 'sabe', 'sabke', 'everybody', 'everyone', 'sabko', 'sab', 'sabhi', 'saare', 'sare', 'sabhee', 'all', 'everyone', 'sabhe'),
  rest: set('baaki', 'baki', 'baakee', 'bache', 'rest', 'others', 'else'),
  advance: set('advance', 'advans', 'advanc', 'edvans', 'edvaans', 'adwans', 'advanse', 'peshgi', 'udhaar', 'udhar', 'edvance', 'kharchi', 'kharcha', 'udhari'),
  payment: set('tanakhvah', 'tankhah', 'tankha', 'sailri', 'salri', 'majuri', 'majoori', 'majuree', 'tankhvah', 'tankhwa', 'sailari', 'saileri', 'payment', 'pement', 'pemant', 'pement', 'bhugtan', 'tankhah', 'tankhwah', 'majduri', 'mazduri', 'majdooree',
    'mazdooree', 'salary', 'chukta', 'paid'),
  give: set('diya', 'diye', 'di', 'de', 'dena', 'dia', 'diyaa', 'gave', 'given'),
  rupee: set('rupye', 'rupaye', 'rupaya', 'rupae', 'rupe', 'rupees', 'rupee', 'rs', 'rupaiya', 'rupay', 'rupaye', '₹', 'rupiya'),
  list: set('aur', 'auri', 'aaur', 'or', 'and', 'tatha', ','),
  ko: set('ko', 'ne', 'ka', 'ki', 'ke', 'se'),
  yes: set('thike', 'theeke', 'badhiya', 'haan', 'han', 'ha', 'haa', 'hn', 'yes', 'yeah', 'yep', 'yup', 'correct', 'right', 'sure', 'done', 'ahead', 'confirm', 'fine', 'okk', 'theek', 'thik', 'sahi', 'save', 'ok', 'okay', 'oke', 'bilkul', 'kar', 'karo', 'sev', 'ji', 'good', 'perfect', 'great', 'barhiya', 'badhiya', 'likh', 'likho', 'likhiye', 'likhie', 'likhin', 'likhi'),
  no: set('thahrin', 'thahri', 'gadbad', 'gadbar', 'nahi', 'nahin', 'naheen', 'nhi', 'na', 'naa', 'naikhe', 'no', 'nope', 'not', 'wrong', 'incorrect', 'stop', 'wait', 'galat', 'mat', 'ruko', 'rukiye', 'rukie', 'ruki', 'rukin', 'rehne', 'rahne', 'cancel', 'radd', 'rad', 'kainsal', 'kainsil', 'kensal', 'band', 'skip', 'dont', 'garbar'),
  today: set('tude', 'tudey', 'tode', 'aaj', 'aj', 'aju', 'aaju', 'today'),
  yesterday: set('cal', 'yastarde', 'yesterde', 'kal', 'kalh', 'kaalh', 'kalhu', 'kalhe', 'kalhi', 'kaalhi', 'yesterday'),
  dayBefore: set('parson', 'parso', 'paraun'),
  newWord: set('naya', 'nayaa', 'nayka', 'navka', 'nava', 'new', 'nai', 'naye'),
  worker: set('mazdoor', 'majdoor', 'mazdur', 'majdur', 'worker', 'labour', 'labor', 'karigar', 'kaarigar', 'mistri', 'beldar', 'aadmi', 'admi', 'banda'),
  phoneWord: set('number', 'nambar', 'nanbar', 'phone', 'fon', 'mobile', 'mobail', 'mob'),
  perDay: set('roz', 'roj', 'rozana', 'rojana', 'daily', 'din', 'dihadi', 'per'),
  settle: set('hisaab', 'hisab', 'settlement', 'settle'),
  show: set('dekhav', 'dekhaw', 'dekhai', 'dikhao', 'dikha', 'dikhaao', 'batao', 'kholo', 'show', 'dikhaiye'),
  week: set('hafte', 'hafta', 'haftey', 'week', 'saptah'),
  undo: set('hatao', 'hata', 'hatado', 'undo', 'mitao', 'mita', 'cancel', 'wapas'),
  paidAll: set('sabkar', 'sabka', 'sabko', 'sabki', 'sabke', 'sab', 'everyone', 'everybody', 'all'),
  money: set('paid', 'payments', 'paisa', 'paise', 'paisaa', 'payment', 'pement', 'hisaab', 'hisab', 'bhugtan', 'tankhah', 'majduri', 'mazduri'),
  deduct: set('cut', 'minus', 'katal', 'katail', 'katenge', 'katega', 'kategi', 'kat', 'kaat', 'kaato', 'kaata', 'kaate', 'kaati', 'kata', 'kate', 'kati', 'katauti', 'katoti', 'jurmana', 'deduction', 'deduct'),
  overtime: set('oti', 'overtime', 'ovartaaim', 'ovartaim', 'ovartime', 'ot', 'extra', 'ekstra', 'fazil'),
  hour: set('ghanta', 'ghante', 'ghanton', 'ghanto', 'hour', 'hours', 'hors', 'haurs', 'havars', 'avars', 'avar', 'ghanta'),
  hazri: set('shift', 'hazri', 'haazri', 'hajri', 'haajri', 'haziri', 'haaziri', 'hajiri', 'haajiri', 'dihadi', 'dihaadi', 'dihari', 'dihaari', 'attendance'),
  double: set('double', 'dabal', 'dugni', 'duguni', 'duguna', 'dugna', 'dohri'),
  dateWord: set('tareekh', 'tarikh', 'taarikh', 'taareekh', 'date', 'th', 'st', 'nd', 'rd'),
  closed: set('band', 'bandh', 'closed'),
  rate: set('rate', 'wage', 'wages', 'ret', 'dihadi', 'dihaadi', 'dihari', 'dihaari', 'bhaav', 'bhav'),
  leave: set('chhod', 'chhor', 'chod', 'chor', 'hata', 'hatao', 'nikaal', 'nikal', 'nikaalo', 'bhag', 'bhaag'),
  ask: set('katna', 'katni', 'kitte', 'kahiya', 'kawan', 'kavan', 'kitna', 'kitne', 'kitni', 'ketna', 'ketne', 'ketni', 'kaun', 'kon', 'kisko', 'kiska', 'kab', 'who', 'what', 'how', 'when'),
  done: set('paid', 'been', 'gail', 'dihni', 'dihin', 'ho', 'gaya', 'diya', 'diye', 'de', 'chukta', 'done', 'kar'),
};

const STOP = set(
  'aaj', 'aj', 'kal', 'ko', 'ne', 'ka', 'ki', 'ke', 'se', 'mein', 'men', 'me', 'par', 'pe', 'tha', 'the', 'thi', 'hai', 'hain', 'hua', 'hue',
  'bhi', 'bhee', 'to', 'toh', 'sirf', 'keval', 'bas', 'phir', 'fir', 'ji', 'jee', 'bhai', 'bhaiya', 'sahab', 'saab', 'wala', 'wale', 'vala',
  'kaam', 'kam', 'kiya', 'kiye', 'kar', 'karo', 'karna', 'liya', 'liye', 'lo', 'le', 'gaya', 'gaye', 'gae', 'ho', 'hona', 'raha', 'rahe',
  'din', 'roz', 'roj', 'site', 'saait', 'naam', 'name', 'ek', 'yeh', 'ye', 'woh', 'wo', 'vo', 'unko', 'usko', 'inko', 'isko', 'apna', 'mera',
  'meri', 'mere', 'humne', 'maine', 'main', 'hum', 'aap', 'aapka', 'today', 'is', 'the', 'a', 'an', 'to', 'of', 'and', 'or', 'with', 'for',
  'only', 'also', 'day', 'days', 'work', 'worked', 'jo', 'jab', 'tab', 'abhi', 'pichhla', 'pichla', 'pichhle', 'pichle', 'aa', 'gai',
  'raat', 'subah', 'shaam', 'dopahar', 'time', 'samay', 'ghante', 'ghanta', 'baje', 'kuch', 'koi', 'aisa', 'waise', 'achha', 'accha',
  'khana', 'khane', 'khaana', 'khaane', 'chai', 'nashta', 'dawai', 'davai', 'kiraya', 'petrol', 'baarish', 'barish', 'wajah', 'vajah', 'karan', 'chot',
  'khali', 'khaali', 'behan', 'bahan', 'bhaijan', 'bhaijaan', 'dada', 'kaka', 'mausi', 'amma', 'baba', 'miyan', 'miya', 'bhabhi', 'beta', 'achha', 'accha', 'hmm', 'hm', 'umm', 'um', 'helo', 'hello', 'suno', 'sunie', 'kya', 'are', 'arey', 'yaar', 'yar', 'chalo', 'namaste', 'namaskar', 'didi', 'bai', 'chacha', 'chachi', 'isliye', 'bolo', 'boliye', 'holi', 'divali', 'diwali', 'lanch', 'sori', 'sorry', 'matlab', 'yani', 'yaani', 'not', 'note', 'drop', 'table', 'script', 'alert',
  'chay', 'chaay', 'chae', 'nashta', 'kiraya', 'bhada', 'night', 'including', 'incl', 'samet', 'sahit', 'galti', 'galati', 'galat', 'mistake', 'vas', 'was', 'rahlan', 'rahalan', 'rahlas', 'kailas', 'kailan', 'kaile', 'okra', 'okar', 'ohkar', 'jane', 'duno', 'dunu', 'dunon', 'from', 'shri', 'shree', 'sri', 'ustad', 'ustaad', 'infinity', 'nan', 'undefined', 'null', 'workers', 'constructor', 'proto', 'prototype', 'achchha', 'achchhaa', 'achha', 'achhaa', 'sun', 'likho', 'likh', 'likhiye', 'minat', 'minit', 'islie', 'isliye', 'hamm', 'hmm', 'acha', 'die', 'dia', 'diye', 'diya', 'dihal', 'dihli', 'pada', 'padi', 'para', 'pari', 'did', 'does', 'was', 'were', 'has', 'have', 'had', 'been', 'took', 'take', 'both', 'nobody', 'none', 'him', 'her', 'his', 'them', 'they', 'he', 'she', 'it', 'job',
  'from', 'give', 'gave', 'went', 'left', 'early', 'after', 'before', 'lunch', 'please', 'today', 'so', 'because', 'but', 'except', 'who', 'what', 'how', 'when', 'much', 'many',
  'barkha', 'barsat', 'barsal', 'paral', 'pani', 'rain', 'raining', 'tabiyat', 'tabiyat', 'tabiyt', 'kharab', 'ghare', 'ganve', 'gaanve', 'kono', 'kauno', 'kawno', 'chhori', 'floor', 'manzil', 'bori', 'bora', 'boriyan', 'int', 'inte', 'eent', 'bag', 'trip', 'chakkar', 'disambar', 'disanbar', 'navambar', 'navanbar', 'aktubar', 'sitambar', 'sitanbar', 'janvari', 'farvari', 'julai', 'agast', 'pahile', 'teeno', 'tino', 'tinon', 'charon', 'chaaro', 'donon', 'dono', 'pahle', 'pehle', 'ago', 'dupahariya', 'duphariya', 'noon', 'kehu', 'log', 'logon', 'people', 'ba', 'bani', 'rahe', 'rahal', 'ke', 'ki', 'apne', 'apna', 'jaldi', 'gav', 'gaon', 'ganv', 'ghar', 'bazar', 'bajar', 'thike', 'theke', 'simet', 'siment', 'int', 'masala', 'mausam', 'kharab',
  'dofar', 'dophar', 'dopahar', 'donon', 'dono', 'lekar', 'let', 'late', 'lekin', 'magar', 'par', 'bas', 'hun', 'hoon', 'hu', 'chala', 'chali', 'chale',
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
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  du: 2, doo: 2, dui: 2, duee: 2, tini: 3, chhav: 6, chhau: 6, chhah: 6, egarah: 11, egaarah: 11, panrah: 15, pandrah: 15, sorah: 16, solah: 16,
  ego: 1, dugo: 2, duigo: 2, tingo: 3, teengo: 3, chargo: 4, paanchgo: 5,
};
const MULT = { k: 1000, sai: 100, sau: 100, hundred: 100, hazaar: 1000, hajaar: 1000, hazar: 1000, hajar: 1000, thousand: 1000, lakh: 100000, laakh: 100000 };
const FRACTION = { dedh: 1.5, derh: 1.5, der: 1.5, dhaai: 2.5, dhai: 2.5, adhai: 2.5, arhai: 2.5, arhaai: 2.5, addhai: 2.5, sava: 1.25, savaa: 1.25, paune: 0.75, paune: 0.75, paun: 0.75 };
// sava/paune before a number: "सवा दो सौ" = 225, "पौने दो सौ" = 175. Alone they are a factor ("सवा सौ" = 125).
const MODIFY = { sava: 0.25, savaa: 0.25, paune: -0.25, paun: -0.25 };
const PLUS_HALF = set('saadhe', 'sadhe', 'saarhe', 'sarhe');

const NUMW = Object.fromEntries(Object.entries(NUM_WORDS).map(([k, v]) => [wkey(k), v]));
const HINDI_NUMBERS = 'ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे'.split(' ');
const NUMR = Object.fromEntries(HINDI_NUMBERS.map((w, i) => [translit(w).toLowerCase(), i + 11]));
// spoken spellings (also matched by key: Chrome writes बाइस, छबीस, उनइस)
const NUMK = { unais: 19, unnais: 19, ikais: 21, ekais: 21, bais: 22, chhabis: 26, satais: 27, sataais: 27, athais: 28 };
for (const [w, v] of Object.entries({ unais: 19, unnais: 19, ikais: 21, ekais: 21, chhabis: 26, satais: 27, sataais: 27, athais: 28, untees: 29, ikkis: 21, bais: 22, teis: 23, chaubis: 24, pachis: 25, pachchis: 25, chhabbis: 26, sattais: 27, atthais: 28, untis: 29, battis: 32, paintis: 35, chhattis: 36, chalis: 40, paintalis: 45, pachpan: 55, chhappan: 56, sath: 60, painsath: 65, pachhattar: 75, pachattar: 75, pachasi: 85, nabbe: 90 })) NUMR[w] = v;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k); // never Object.prototype ("constructor")
const numOf = (t) => (own(NUMR, t.roman) ? NUMR[t.roman] : own(NUMW, t.k) ? NUMW[t.k] : own(NUMK, t.k) ? NUMK[t.k] : undefined);
const MULTW = Object.fromEntries(Object.entries(MULT).map(([k, v]) => [wkey(k), v]));
const FRACW = Object.fromEntries(Object.entries(FRACTION).map(([k, v]) => [wkey(k), v]));
const MODW = Object.fromEntries(Object.entries(MODIFY).map(([k, v]) => [wkey(k), v]));

const isDigits = (t) => /^\d+(\.\d+)?$/.test(t);
const isNumWord = (k) => own(NUMW, k) || own(MULTW, k) || own(FRACW, k) || own(MODW, k) || PLUS_HALF.has(k);
const isNumTok = (t) => isNumWord(t.k) || own(NUMR, t.roman) || own(NUMK, t.k);

const ALL_KEYWORDS = new Set();
for (const s of Object.values(KW)) for (const w of s) ALL_KEYWORDS.add(w);

export function tokenize(text) {
  const cleaned = String(text || '')
    .replace(/[\u200b\u200c\ufeff]/g, ' ')
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    // Chrome writes "साढ़े सात सौ" as "7:30 सौ", "सवा सात सौ" as "7:15 सौ", "पौने आठ सौ" as "7:45 सौ"
    .replace(/(\d{1,2})[:.](15|30|45)\s*(सौ|सो|sau|so|hundred|हज़ार|हजार|hazar|hazaar|hajar|thousand)(?=\s|$|[,.।])/gi, (m, h, mm, u) => `${Math.round((Number(h) + Number(mm) / 60) * (/^(सौ|सो|sau|so|hundred)$/i.test(u) ? 100 : 1000))}`)
    // "साढ़े 7 सौ", "sadhe 7 sau", "सवा 2 हज़ार", "पौने 3 सौ"
    .replace(/(साढ़े|साढे|sadhe|saadhe|sarhe|saarhe|सवा|sava|savaa|पौने|paune)\s*(\d{1,2})\s*(सौ|सो|sau|so|hundred|हज़ार|हजार|hazar|hazaar|hajar|thousand)(?=\s|$|[,.।])/gi, (m, f, n, u) => { const add = /^(स|sa)(?!v)/i.test(f) && !/^(सवा|sava)/i.test(f) ? 0.5 : /^(सवा|sava)/i.test(f) ? 0.25 : -0.25; return `${Math.round((Number(n) + add) * (/^(सौ|सो|sau|so|hundred)$/i.test(u) ? 100 : 1000))}`; })
    // "5 सो" is 500 ("सो" after a number is सौ)
    .replace(/(\d)\s*(सो)(?=\s|$|[,.।])/g, '$1 सौ')
    // "3000500" is Chrome's "तीन हज़ार पाँच सौ", "200500" its "दो हज़ार पाँच सौ"
    .replace(/\b([1-9]\d?)000([1-9]\d{2})\b/g, (m, a, b) => String(Number(a) * 1000 + Number(b)))
    .replace(/\b([1-9]\d?)00([1-9]\d{2})\b/g, (m, a, b) => String(Number(a) * 1000 + Number(b)))
    // "और टाइम", "aur time", "over time": overtime
    .replace(/(और|aur|over|ओवर)\s*(टाइम|time)/gi, ' overtime ')
    .replace(/\b(\d{1,2})\/(\d{1,2})(\/\d{2,4})?\b/g, (m, d, mo) => (Number(mo) >= 1 && Number(mo) <= 12 ? `${d} ${['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'][mo - 1]}` : m))
    .replace(/(\d),(?=\d{2,3}\b|\d{3}\.)/g, '$1')
    .replace(/(\d)\.00\b/g, '$1')
    .replace(/\b(\d{1,2})[:.](\d{2})\s*(baje|बजे|am|pm)?\b/gi, (m, h, mm, b) => (b || /:/.test(m) ? `${h} baje ` : m))
    .replace(/(\d)\.(\d)/g, '$1DECIMALPOINT$2')
    .replace(/₹\s*/g, ' ₹ ')
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1')
    .replace(/(\w)['’]s\b/g, '$1')
    .replace(/(\w)['’](\w)/g, '$1$2')
    .replace(/[-–—_/]/g, ' ')
    .replace(/([,।!?;:.])/g, ' , ')
    .replace(/["'“”‘’()]/g, ' ')
    .replace(/\+91/g, ' ');
  const orig = cleaned.replace(/DECIMALPOINT/g, '.').split(/\s+/).filter(Boolean);
  const out = [];
  for (const o of orig) {
    // split digit/letter combos like "500rs" or "500₹"
    const parts = o.match(/\d+(?:\.\d+)?|[^\d]+/g) || [o];
    for (const p of parts) {
      const roman = translit(p).toLowerCase();
      const k = wkey(roman);
      // "डे" (day) and "दे" (give) are both "de" in Roman: keep them apart
      out.push({ orig: p, roman, k: k === 'not' && /[ऀ-ॿ]/.test(p) ? 'note' : p === 'डे' ? 'day' : k });
    }
  }
  return out;
}

// Read a number starting at i. Returns {value, end, wordy} or null.
// "one and a half", "two and half": add the half
export function readNumber(tokens, i) {
  const n = readNumber0(tokens, i);
  if (!n || n.phone) return n;
  const e = n.end;
  const half = tokens[e]?.k === 'and' && (tokens[e + 1]?.k === 'half' ? e + 2 : tokens[e + 1]?.k === 'a' && tokens[e + 2]?.k === 'half' ? e + 3 : 0);
  if (!half) return n;
  const mult = tokens[half] && own(MULTW, tokens[half].k) ? MULTW[tokens[half].k] : 0; // "two and a half thousand"
  const raw = (n.raw + 0.5) * (mult || 1);
  return { ...n, raw, value: Math.round(raw), end: mult ? half + 1 : half };
}

function readNumber0(tokens, i) {
  const t = tokens[i];
  if (!t) return null;
  if (isDigits(t.k)) {
    // a 10-digit number is a phone number, never money
    if (/^\d{10,}$/.test(t.k)) return { value: 0, raw: 0, end: i + 1, wordy: false, phone: true };
    const next = tokens[i + 1];
    if (!(next && MULTW[next.k])) return { value: parseFloat(t.k), raw: parseFloat(t.k), end: i + 1, wordy: false };
  } else if (!isNumTok(t)) return null;
  // "दो" is also "give" ("एडवांस दे दो", "रहने दो"): a number only before a multiplier or another number
  if (t.k === 'das' && i > 0 && nameLike(tokens[i - 1]) && !(tokens[i + 1] && (MULTW[tokens[i + 1].k] || KW.dayWord.has(tokens[i + 1].k) || KW.rupee.has(tokens[i + 1].k) || KW.hour.has(tokens[i + 1].k)))) return null;
  if (t.k === 'do' && tokens[i + 1]?.k === 'do' && ['de', 'kar', 'karo', 'jor', 'jod', 'likh', 'hata', 'bata', 'rakh'].includes(tokens[i - 1]?.k)) return null;
  if (t.k === 'do' && !(tokens[i + 1] && (MULTW[tokens[i + 1].k] || numOf(tokens[i + 1]) !== undefined || isDigits(tokens[i + 1].k)))) {
    const prev = tokens[i - 1]?.k;
    if (!tokens[i + 1] || ['de', 'dena', 'rahne', 'rehne', 'jane', 'kar', 'karo', 'likh', 'bata', 'hata', 'chhor', 'chhod', 'mat', 'ruk', 'sun', 'dikha', 'bol', 'aane', 'hone', 'lene', 'pakad', 'rakh', 'jor'].includes(prev) || ['na', 'ji', 'bhai', 'yar', 'please'].includes(tokens[i + 1]?.k)) return null;
  }
  const digitStart = isDigits(t.k);
  let total = 0, current = 0, end = i, sawMult = false, addHalf = false, any = false, modify = 0; // eslint-disable-line prefer-const
  while (end < tokens.length) {
    const k = tokens[end].k;
    if (PLUS_HALF.has(k)) { addHalf = true; end++; continue; }
    // "सवा दो सौ" / "पौने तीन हजार": adjust the number right after
    if (k in MODW && tokens[end + 1] && (numOf(tokens[end + 1]) !== undefined || isDigits(tokens[end + 1].k))) { modify = MODW[k]; end++; continue; }
    if (k in FRACW) { current += FRACW[k]; any = true; end++; continue; }
    const nv = numOf(tokens[end]);
    if (nv !== undefined && tokens[end].k === 'do' && sawMult && !(tokens[end + 1] && (MULTW[tokens[end + 1].k] || numOf(tokens[end + 1]) !== undefined || isDigits(tokens[end + 1].k)))) break;
    if (nv !== undefined) {
      // "two fifty" / "do pachaas" spoken as a price means 250
      if (current >= 1 && current <= 9 && !sawMult && nv >= 10 && nv % 10 === 0 && end === i + 1 && !tokens[end + 1]?.k?.match(/^(sau|hundred|hazar|hajar|thousand)$/)) { current = current * 100 + nv; any = true; end++; sawMult = true; continue; }
      current += nv + (addHalf ? 0.5 : 0) + modify; addHalf = false; modify = 0; any = true; end++; continue;
    }
    // "three hundred and fifty": "and" inside a number
    if ((k === 'and' || k === 'aur') && any && sawMult && tokens[end + 1] && numOf(tokens[end + 1]) !== undefined && numOf(tokens[end + 1]) < 100) { end++; continue; }
    if (isDigits(k)) { current += parseFloat(k) + modify; modify = 0; any = true; end++; continue; }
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
  return { value: Math.round(total + current), raw: total + current, end, wordy: !digitStart, sawMult };
}

function firstName(w) { return w.name.trim().split(/\s+/)[0]; }
function lastName(w) { const p = w.name.trim().split(/\s+/); return p.length > 1 ? p[p.length - 1] : null; }

// Try to match a worker name at token i.
function matchName(tokens, i, workers) {
  const t = tokens[i];
  if (!t || STOP.has(t.k) || ALL_KEYWORDS.has(t.k) || isDigits(t.k) || isNumTok(t) || t.k.length < 2) return null;
  const next = tokens[i + 1];
  const dev = /[\u0900-\u097F]/.test(t.orig);
  const sameEnd = (w) => !(dev && w.nameHi) || !longEnd(translit(w.nameHi.split(/\s+/)[0])) || longEnd(translit(t.orig));
  const joined = (w) => /\s/.test(w.name.trim()) && (soundsLike(t.roman, w.name.replace(/\s+/g, '')) || (w.nameHi && soundsLike(t.roman, translit(w.nameHi.replace(/\s+/g, '')))));
  const whole = workers.filter(joined);
  if (whole.length === 1) return { key: whole[0].id, workerId: whole[0].id, used: 1 }; // Chrome joins names: श्यामलाल
  const cands = workers.filter((w) => (soundsLike(t.roman, firstName(w)) || (w.nameHi && soundsLike(t.roman, translit(w.nameHi.split(/\s+/)[0])))) && sameEnd(w));
  if (cands.length === 0) {
    // Only a surname ("Yadav aaya", or Chrome wrote शाम for श्याम in "श्याम लाल"): fine if it is unique.
    const prevPlain = tokens[i - 1] && /^[a-z]+$/.test(tokens[i - 1].k) && tokens[i - 1].k.length >= 2 && !STOP.has(tokens[i - 1].k) && !ALL_KEYWORDS.has(tokens[i - 1].k) && !isNumTok(tokens[i - 1]);
    const bySurname = prevPlain ? [] : workers.filter((w) => lastName(w) && soundsLike(t.roman, lastName(w)));
    if (bySurname.length === 1) return { key: bySurname[0].id, workerId: bySurname[0].id, used: 1 };
    if (bySurname.length > 1) return { key: `amb:${nkey(t.roman)}`, ambiguous: bySurname.map((w) => w.id), heard: t.orig, used: 1 };
    return null;
  }
  if (cands.length === 1) {
    const w = cands[0];
    const ln = lastName(w);
    const surnameNext = next && (STRICT_SURNAMES.has(next.k) || workers.some((x) => x !== w && lastName(x) && soundsLike(next.roman, lastName(x)))) && !readNumber(tokens, i + 1);
    if (surnameNext && !(ln && soundsLike(next.roman, ln))) return null;
    const otherSurname = next && workers.some((x) => x !== w && lastName(x) && soundsLike(next.roman, lastName(x)));
    const used = next && ((ln && soundsLike(next.roman, ln)) || otherSurname) ? 2 : 1;
    return { key: w.id, workerId: w.id, used };
  }
  if (next) {
    const exact = cands.filter((w) => lastName(w) && soundsLike(next.roman, lastName(w)));
    if (exact.length === 1) return { key: exact[0].id, workerId: exact[0].id, used: 2 };
  }
  // "रमेश पाल" when the Rameshes are Yadav and Kumar: someone new
  if (next && !readNumber(tokens, i + 1) && (STRICT_SURNAMES.has(next.k) || workers.some((x) => lastName(x) && soundsLike(next.roman, lastName(x))))) return null;
  // "कुमार वाला रमेश": the surname came first
  const p1 = tokens[i - 1], p2 = tokens[i - 2];
  if (p2 && p1 && ['wala', 'vala', 'wale', 'vale', 'wali', 'vali'].includes(p1.k)) {
    const before = cands.filter((w) => lastName(w) && soundsLike(p2.roman, lastName(w)));
    if (before.length === 1) return { key: before[0].id, workerId: before[0].id, used: 1 };
  }
  return { key: `amb:${nkey(t.roman)}`, ambiguous: cands.map((w) => w.id), heard: t.orig, used: 1 };
}

// Second words that make a full name with the word before, and first words that pair up.
const SURNAMES = set('kumar', 'prasad', 'singh', 'sinh', 'yadav', 'lal', 'das', 'ram', 'devi', 'bai', 'pal', 'sharma', 'verma', 'varma', 'gupta', 'khan', 'ali', 'ahmad', 'ahmed', 'ansari', 'chand', 'nath', 'paswan', 'maurya', 'mishra', 'tiwari', 'pandey', 'pandit', 'chauhan', 'rajput', 'rahim', 'rahman', 'babu', 'bhai', 'prakash', 'shankar', 'narayan', 'kishor', 'kishore', 'bahadur', 'om');
const STRICT_SURNAMES = set('kumar', 'prasad', 'singh', 'yadav', 'lal', 'pal', 'sharma', 'verma', 'varma', 'gupta', 'khan', 'ahmad', 'ahmed', 'ansari', 'paswan', 'maurya', 'mishra', 'tiwari', 'pandey', 'chauhan', 'rajput', 'prakash', 'shankar', 'narayan', 'kishor', 'kishore', 'bahadur');
const longEnd = (s) => /(aa|ii|ee|i)$/.test(s.toLowerCase());
const PAIR_FIRST = set('ram', 'shyam', 'hari', 'shiv', 'krishna', 'radhe', 'jai', 'jay', 'ganga', 'raj', 'sita', 'gita', 'mohammad', 'md', 'abdul');
const NAME_FOLLOWERS = new Set([...KW.ko, ...KW.list, ...KW.present, ...KW.half, ...KW.neg, ...KW.absent, ...KW.full, ...set('ji', 'bhi', 'bhee')]);

// A word that could be a name at all (not a keyword, filler, number or day).
export function nameLike(t) {
  if (!t || t.k.length < 3 || STOP.has(t.k) || ALL_KEYWORDS.has(t.k) || isDigits(t.k) || isNumTok(t) || !/^[a-z]+$/.test(t.k)) return false;
  return !(WEEKDAYS.some((w) => w.has(t.k)) && LONG_DAY.test(t.k));
}

export function looksLikeUnknownName(tokens, i, workers = []) {
  const t = tokens[i];
  if (t && WEEKDAYS.some((w) => w.has(t.k)) && LONG_DAY.test(t.k)) return false;
  if (!t || t.k.length < 3 || STOP.has(t.k) || ALL_KEYWORDS.has(t.k) || isDigits(t.k) || isNumTok(t)) return false;
  if (!/^[a-z]+$/.test(t.k)) return false;
  const next = tokens[i + 1];
  const prev = tokens[i - 1];
  if (next && NAME_FOLLOWERS.has(next.k)) return true;
  if (prev && KW.list.has(prev.k)) return true;
  if (next && next.k === 'a' && workers.length && tokens[i + 2] && matchName(tokens, i + 2, workers)) return true;
  if (prev && prev.k === 'a' && i > 1 && workers.length && matchName(tokens, i - 2, workers)) return true;
  if (next && workers.length && matchName(tokens, i + 1, workers)) return true;
  if (prev && workers.length && i > 0 && matchName(tokens, i - 1, workers) && (tokens[i + 1] === undefined || NAME_FOLLOWERS.has(tokens[i + 1].k) || matchName(tokens, i + 1, workers))) return true;
  return false;
}

// "gopaal" is written "Gopal", "raajoo" "Raju": the usual English spelling of a name
function titleCase(s) { const x = /[a-z]/.test(s) ? s.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u') : s; return x.charAt(0).toUpperCase() + x.slice(1); }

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

// "पूरा हिसाब बताओ", "कितना देना बाकी है", "summary", "अब तक कितना दिया": the contractor's whole picture
function summaryAsk(ks, tokens) {
  const any = (list) => ks.some((k) => list.includes(k));
  const amount = tokens.some((t, i) => { const n = readNumber(tokens, i); return n && n.value >= 10; });
  if (amount || any(['hafte', 'hafta', 'hapta', 'week', 'weekly'])) return false;
  if (any(['summary', 'samri', 'sumri', 'samari', 'report', 'riport', 'saransh', 'overview'])) return true;
  const hisab = any(['hisab', 'hisaab', 'account']);
  const doneWords = any(['ho', 'gaya', 'gayi', 'kar', 'karo', 'kardo', 'kiya', 'chukta', 'chukata', 'saf', 'saaf', 'clear', 'settle', 'paid', 'do', 'de', 'dedo']);
  if (hisab && any(['pura', 'poora', 'pure', 'sara', 'saara', 'sare', 'kul', 'total', 'full', 'whole', 'sabka', 'sabke']) && !doneWords) return true;
  if (hisab && any(['sunao', 'sunaiye', 'sunaie', 'suna', 'sunado'])) return true;
  const howMuch = any(['kitna', 'kitne', 'kitni', 'ketna']) || (ks.includes('how') && ks.includes('much'));
  if (howMuch && any(['dena', 'dene', 'owe', 'chukana'])) return true;
  if (howMuch && any(['baki', 'bakaya', 'due']) && any(['mere', 'mera', 'mujh', 'mujhpe', 'upar', 'hamare', 'hamar', 'i', 'me'])) return true;
  if (howMuch && any(['kul', 'total']) || (howMuch && ks.includes('ab') && ks.includes('tak'))) return any(['diya', 'diye', 'di', 'gaya', 'gaye', 'paid', 'given', 'paisa', 'paise', 'kharch', 'spent']);
  return false;
}

export function detectIntent(tokens, { screen, workers } = {}) {
  const ks = tokens.map((t) => t.k);
  const has = (s) => ks.some((k) => s.has(k));
  if (screen !== 'settle' && summaryAsk(ks, tokens) && !(workers && namedWorker(tokens, workers)?.workerId)) return 'summary';
  if (workers) {
    const named = namedWorker(tokens, workers);
    const amount = tokens.some((t, i) => { const n = readNumber(tokens, i); return n && n.value >= 50; });
    const paidWords = has(KW.advance) || has(KW.payment) || has(KW.deduct);
    // questions: never an entry, so they can never mark anyone present
    if (has(KW.ask) && !amount) {
      if (named) return 'ask_worker';
      // "गोपाल का कितना बाकी है" with no Gopal: still a question, never an entry
      if (ks.some((k) => ['baki', 'bakaya', 'hisab', 'hisaab', 'balance', 'bailens', 'due'].includes(k))) return has(KW.all) || has(KW.paidAll) ? 'settlement' : 'ask_worker';
      // "आज कितने लोग आए"
      if (ks.some((k) => ['kitne', 'kitna', 'ketna', 'how'].includes(k)) && ks.some((k) => ['log', 'logon', 'majdur', 'mazdoor', 'people', 'workers', 'admi'].includes(k)) && (has(KW.present) || has(KW.absent) || has(KW.neg))) return 'ask_who';
      if (ks.some((k) => ['kaun', 'kon', 'who', 'kiski', 'kiska', 'kiske', 'kisko', 'kisne'].includes(k)) && (has(KW.present) || has(KW.absent) || has(KW.neg))) return 'ask_who';
    }
    if (!amount && ks.some((k) => ['kiski', 'kiska', 'kiske', 'kisko', 'kaun', 'kon'].includes(k)) && (has(KW.present) || has(KW.absent))) return 'ask_who';
    const tagQ = ks.length > 2 && ks[ks.length - 1] === 'na' && ks[ks.length - 2] === 'ki';
    if (named && !amount && ks.some((k, i) => ['kai', 'kae'].includes(k) && ['din', 'dinwa'].includes(ks[i + 1]))) return 'ask_worker';
    if (named && tagQ) return 'ask_worker';
    if (!named && !amount && ks.includes('kavan') && (has(KW.present) || has(KW.absent) || has(KW.neg))) return 'ask_who';
    // "क्या पप्पू को 500 दिए थे", "सुरेश आया था क्या": a question, never an entry
    if (named && (ks[0] === 'kya' || ks[ks.length - 1] === 'kya')) return 'ask_worker';
    // "पप्पू का बैलेंस", "पप्पू का हिसाब बताओ"
    if (named && !amount && (ks.some((k) => ['bailens', 'balance'].includes(k)) || (ks.some((k) => ['hisab', 'hisaab'].includes(k)) && ks.some((k) => ['batao', 'bataiye', 'bata', 'bolo', 'sunao'].includes(k))))) return 'ask_worker';
    // "पप्पू को अब से 500 रोज़ मिलेगा"
    if (named && amount && ks.some((k) => ['roz', 'roj', 'rozana', 'daily'].includes(k)) && ks.some((k) => ['milega', 'milenge', 'milegi', 'dunga', 'denge', 'se'].includes(k)) && !has(KW.advance)) return 'set_rate';
    const setWords = ks.some((x) => ['kar', 'karo', 'kardo', 'kijiye', 'set', 'badlo', 'badal', 'ho', 'hogi', 'hoga'].includes(x));
    if (named && amount && has(KW.rate) && !paidWords && !has(KW.present) && !has(KW.give)) return 'set_rate';
    // "mazdoori 600 kar do": mazdoori is a rate here, not a payment
    if (named && amount && setWords && ks.some((x) => ['majduri', 'mazduri', 'majdoori', 'mazdoori'].includes(x)) && !has(KW.advance) && !has(KW.present) && !ks.some((x) => ['diya', 'diye', 'di', 'mila', 'mile'].includes(x))) return 'set_rate';
    const exceptAll = has(KW.all) || ks.some((k) => ['sab', 'baki'].includes(k));
    const partDay = ks.some((k) => ['dopahar', 'dopehar', 'dofar', 'dufar', 'dupahar', 'lanch', 'lunch', 'khana', 'baje', 'jaldi', 'sham', 'shaam', 'subah', 'aaj', 'aj', 'kal'].includes(k));
    if (named && !amount && !exceptAll && !partDay && has(KW.leave) && !has(KW.ask) && (has(KW.undo) || ks.some((k) => ['nikal', 'nikalo', 'chhod', 'chhor', 'chod', 'chor', 'bhag'].includes(k)))) return 'remove_worker';
    if (named && !amount && !exceptAll && (ks.includes('quit') || ks.includes('remove') || ks.includes('fire') || (ks.includes('left') && ks.some((k) => ['job', 'work', 'kam'].includes(k))))) return 'remove_worker';
    // "सुरेश का पूरा हिसाब चुकता कर दिया", "Suresh fully paid", "clear Suresh's account": pay one person all that is due
    const asked = ks.includes('kya') || has(KW.ask) || ['has', 'have', 'is', 'was', 'did'].includes(ks[0]);
    const notDone = has(KW.neg) || ks.includes('not') || ks.some((k) => ['karna', 'karne', 'karenge', 'dena', 'denge'].includes(k));
    const clearWord = ks.some((k) => ['saf', 'saaf', 'clear', 'chukta', 'chukata'].includes(k));
    if (screen === 'settle' && clearWord && !asked && !notDone && !amount) { if (named) return 'settle_one'; if (has(KW.all) || has(KW.paidAll)) return 'all_paid'; }
    // Settle screen: "पप्पू का पेमेंट हो गया", "paid Pappu", "पप्पू को पैसे दे दिए"
    if (screen === 'settle' && named && !amount && !asked && !notDone && (has(KW.payment) || has(KW.money) || ks.includes('paid')) && (has(KW.done) || ks.includes('paid'))) return 'settle_one';
    if (named && !amount && !asked && !notDone && (ks.some((k) => ['chukta', 'chukata', 'clear', 'settled'].includes(k)) || (ks.includes('fully') && ks.includes('paid')) || (has(KW.full) && (has(KW.money) || has(KW.payment)) && (has(KW.give) || has(KW.done))))) return 'settle_one';
    // Bhojpuri "आज के ना आइल": के = who
    if (!named && !amount && ks.length <= 6 && ks.includes('ke') && ks.indexOf('ke') <= 1 && !has(KW.all) && (has(KW.neg) || has(KW.present))) return 'ask_who';
    // "what is Pappu's balance", "how much does Pappu have left"
    if (named && !amount && (ks.some((k) => ['balance', 'pending', 'due', 'baki'].includes(k)) || (ks.includes('how') && ks.includes('much'))) && (has(KW.ask) || ks.includes('kya'))) return 'ask_worker';
  }
  for (let i = 0; i < ks.length - 1; i++) {
    if (KW.newWord.has(ks[i]) && KW.worker.has(ks[i + 1])) return 'add_worker';
  }
  if (ks[0] && ['add', 'jodo', 'joro', 'jor', 'jod'].includes(ks[0]) && ks.length > 1) return 'add_worker';
  // "रमेश यादव को जोड़ो": a new name and "जोड़ो" at the end
  if (['jodo', 'joro', 'jodiye', 'joriye', 'jod', 'jor', 'add'].includes(ks[ks.length - 1] === 'do' ? ks[ks.length - 2] : ks[ks.length - 1]) && !(workers && namedWorker(tokens, workers)?.workerId) && !ks.some((k) => KW.present.has(k) || KW.advance.has(k))) return 'add_worker';
  if (ks.some((k) => ['jodo', 'joro', 'jodiye', 'joriye', 'jod', 'jor'].includes(k)) && ks.some((k) => ['roz', 'roj', 'rozana', 'dihari', 'rate', 'majduri', 'mazduri'].includes(k)) && !ks.some((k) => KW.present.has(k) || KW.advance.has(k))) return 'add_worker';
  const named0 = workers && namedWorker(tokens, workers);
  const undoWord = has(KW.undo) || ks.some((k) => ['delete', 'kainsil', 'kainsal', 'mita', 'mitao', 'mitado', 'kat', 'kaat'].includes(k));
  if (undoWord && !named0 && (ks.some((k) => ['pichla', 'pichhla', 'pichhli', 'pichli', 'last', 'previous', 'aakhri', 'akhri', 'entri', 'entry', 'galti', 'abhi'].includes(k)) || ks.length <= 4)) return 'undo';
  const anyAmount = tokens.some((t, i) => { const n = readNumber(tokens, i); return n && n.value >= 10 && !n.phone; });
  // never on a question or a "not": "क्या सबका हिसाब हो गया", "सबको पैसा नहीं दिया", "has everyone been paid"
  const askOrNot = ks.includes('kya') || has(KW.ask) || has(KW.neg) || ks.includes('not') || ['has', 'have', 'is', 'did'].includes(ks[0]);
  const payAllWords = (has(KW.paidAll) && has(KW.money) && has(KW.done)) || (ks.includes('pay') && ks.some((k) => ['everyone', 'everybody', 'all'].includes(k))) || (has(KW.paidAll) && ks.some((k) => ['tankhvah', 'tanakhvah', 'tankhah', 'chukta'].includes(k)) && (has(KW.done) || ks.includes('di')));
  if (payAllWords && !askOrNot && !has(KW.present) && !anyAmount) return 'all_paid';
  if (has(KW.settle) && (has(KW.show) || has(KW.week))) return 'settlement';
  if (screen === 'settle' && has(KW.settle)) return 'settlement';
  return 'daily';
}

export function parseAddWorker(text) {
  const tokens = tokenize(text);
  let i = tokens.findIndex((t, idx) => KW.worker.has(t.k) && idx > 0 && KW.newWord.has(tokens[idx - 1].k));
  if (i < 0) i = tokens.findIndex((t) => ['add', 'jodo', 'joro', 'jod', 'jor', 'jodiye', 'joriye'].includes(t.k));
  i = i < 0 ? 0 : i + 1;
  // "हाँ जोड़ो" is a yes, never a worker called हाँ
  const notName = (k) => KW.yes.has(k) || KW.no.has(k) || ['add', 'jodo', 'joro', 'jod', 'jor', 'jodiye', 'joriye', 'worker', 'naya', 'nayaa', 'new', 'naam', 'nam', 'name', 'karo', 'do', 'kar', 'roz', 'roj'].includes(k) || KW.worker.has(k) || KW.newWord.has(k);
  const nameTokens = [];
  let j = i;
  for (; j < tokens.length; j++) {
    const t = tokens[j];
    if (isDigits(t.k) || isNumWord(t.k) || KW.rupee.has(t.k) || KW.phoneWord.has(t.k) || t.k === ',') break;
    if (STOP.has(t.k) || KW.ko.has(t.k) || notName(t.k)) { if (nameTokens.length) break; continue; }
    nameTokens.push(t);
  }
  // "राजू को जोड़ो 600 रोज़": the name came before the add word
  if (!nameTokens.length && i > 0) for (let x = 0; x < i - 1; x++) { const t = tokens[x]; if (STOP.has(t.k) || KW.ko.has(t.k) || notName(t.k) || isDigits(t.k) || isNumWord(t.k)) { if (nameTokens.length) break; continue; } nameTokens.push(t); }
  const rest = tokens.slice(j);
  // phone: digits after a phone word, or any run of digits that adds up to 10
  let phone = '';
  const pIdx = rest.findIndex((t) => KW.phoneWord.has(t.k));
  const digitOf = (t) => (/^\d+$/.test(t.k) ? t.k : ['shunya', 'shuny', 'sunya', 'zero', 'jiro'].includes(t.k) ? '0' : (numOf(t) !== undefined && numOf(t) <= 9 && numOf(t) >= 1 && !MULTW[t.k] ? String(numOf(t)) : null));
  const digitRun = (from) => {
    let s = '';
    for (let x = from; x < rest.length && digitOf(rest[x]) !== null; x++) s += digitOf(rest[x]);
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
    if (/^\d+$/.test(rest[x].k) && rest[x].k.length >= 6) continue; // part of the phone
    const n = readNumber(rest, x);
    if (n && !n.phone && n.value >= 50 && n.value <= 5000) { rate = n.value; break; }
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
  ['ravivar', 'raviwar', 'itvar', 'itwar', 'etvar', 'atvar', 'atwar', 'etwar', 'sunday', 'sun', 'ravi'],
  ['somvar', 'somwar', 'somar', 'somaar', 'monday', 'mon', 'som'],
  ['mangalvar', 'mangalwar', 'mangar', 'mangal', 'tuesday', 'tue', 'tues'],
  ['budhvar', 'budhwar', 'budh', 'wednesday', 'wed'],
  ['guruvar', 'guruwar', 'brihaspativar', 'veervar', 'virvar', 'bife', 'biphe', 'bihphe', 'bihfe', 'biyfe', 'bispat', 'thursday', 'thu', 'thurs', 'guru', 'brihaspat'],
  ['shukravar', 'shukrawar', 'sukravar', 'suk', 'sukk', 'shuk', 'sukkar', 'shukkar', 'sukar', 'shukra', 'shukr', 'friday', 'fri'],
  ['shanivar', 'shaniwar', 'sanichar', 'sanichchar', 'sanicchar', 'shanichar', 'shani', 'saturday', 'sat'],
].map((list) => new Set(list.map(wkey)));

// Short day names that are not people's names count on the thekedar side too.
const LONG_DAY = /(v|w)ar$|day$|^(somar|mangar|budh|bife|biphe|bihphe|bihfe|biyfe|bispat|suk|sukk|shuk|sukkar|shukkar|sukar|sanichar|sanichchar|sanicchar|shanichar|itwar|etwar|atvar|atwar|mon|tue|tues|wed|thu|thurs|fri|sat)$/;

// A date said in words: aaj, kal, parson, somvar, "25 tareekh". Returns ISO or null.
// Is token i a day-of-month ("5 तारीख", "5th", "5 दिसंबर", "दिसंबर 5", "5 को")? Returns {day, month, end} or null.
export function dayAt(tokens, i) {
  if (['pahli', 'pehli', 'pahla', 'first'].includes(tokens[i]?.k) && tokens[i + 1] && KW.dateWord.has(tokens[i + 1].k)) return { day: 1, month: undefined, end: i + 2 };
  const n = readNumber(tokens, i);
  if (!n || n.wordy === undefined || n.phone) return null;
  const v = n.value;
  if (!(v >= 1 && v <= 31) || n.raw !== Math.round(n.raw)) return null;
  // "पहली तारीख" is the 1st
  const next = tokens[n.end]?.k;
  const prevMonth = monthOf(tokens[i - 1]?.k);
  if (next && KW.dateWord.has(next)) {
    if (['th', 'st', 'nd', 'rd'].includes(next) && ['flur', 'floor', 'manzil', 'manjil', 'number', 'class', 'klas'].includes(tokens[n.end + 1]?.k)) return null;
    return { day: v, month: monthOf(tokens[n.end + 1]?.k) ?? prevMonth, end: n.end + 1 };
  }
  const m = monthOf(next);
  if (m !== undefined) return { day: v, month: m, end: n.end + 1 };
  if (prevMonth !== undefined) return { day: v, month: prevMonth, end: n.end };
  // "5 को सुरेश आया", "सुरेश को 5 को 500 दिए": a small bare number followed by को is a day
  if (!n.wordy && ['ko', 'ke'].includes(next) && !tokens.slice(n.end + 1, n.end + 3).some((x) => KW.advance.has(x.k) || KW.payment.has(x.k) || KW.rupee.has(x.k))) return { day: v, month: undefined, end: n.end + 1 };
  return null;
}
const MONTHS = [
  ['janvari', 'janwari', 'january', 'jan'], ['farvari', 'farwari', 'february', 'feb'], ['march', 'mar'], ['april', 'apr', 'aprail'],
  ['mai', 'may'], ['jun', 'june'], ['julai', 'july', 'jul'], ['agast', 'august', 'aug'], ['sitambar', 'sitanbar', 'september', 'sep', 'sept'],
  ['aktubar', 'aktoobar', 'october', 'oct'], ['navambar', 'navanbar', 'november', 'nov'], ['disambar', 'disanbar', 'december', 'dec'],
].map((l) => new Set(l.map(wkey)));
function monthOf(k) { if (!k) return undefined; const i = MONTHS.findIndex((m) => m.has(k)); return i < 0 ? undefined : i; }

// Words that say the entry is about a day still to come.
export const FUTURE = set('ayega', 'aayega', 'aaega', 'ayegi', 'aayegi', 'aayenge', 'aaenge', 'ayenge', 'rahega', 'rahegi', 'rahenge', 'dena', 'denge', 'dunga', 'karega', 'karenge', 'will', 'tomorrow', 'agle', 'agla', 'next', 'aane', 'aaib', 'aib', 'aawe');

export function findDate(tokens, today, { shortDays = false, workers = [] } = {}) {
  // "not today, yesterday" / "yesterday not today": drop the day right after "not"
  const notAt = tokens.findIndex((t, i) => t.k === 'not' && tokens[i + 1] && (KW.today.has(tokens[i + 1].k) || KW.yesterday.has(tokens[i + 1].k) || WEEKDAYS.some((w) => w.has(tokens[i + 1].k))));
  if (notAt >= 0) return findDate([...tokens.slice(0, notAt), ...tokens.slice(notAt + 2)], today, { shortDays, workers });
  const ks = tokens.map((t) => t.k);
  const base = new Date(today + 'T12:00:00');
  const back = (n) => { const d = new Date(base); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  // "आज नहीं कल", "सोमवार नहीं मंगलवार": the day after "nahi" is the one meant
  const dayK = (k) => KW.today.has(k) || KW.yesterday.has(k) || KW.dayBefore.has(k);
  const endNeg = ks.length - 1;
  if (KW.neg.has(ks[endNeg]) && ks.slice(Math.max(0, endNeg - 3), endNeg).some(dayK)) {
    const dropAt = ks.slice(0, endNeg).map((k, i) => (dayK(k) ? i : -1)).filter((i) => i >= endNeg - 3).pop();
    const rest = tokens.filter((_, i) => i !== dropAt && i !== endNeg);
    if (rest.some((x) => dayK(x.k))) return findDate(rest, today, { shortDays, workers });
  }
  const negAt = ks.findIndex((k, i) => i > 0 && KW.neg.has(k) && i < ks.length - 1);
  if (negAt > 0) {
    const after = findDate(tokens.slice(negAt + 1), today, { shortDays });
    const before = findDate(tokens.slice(0, negAt), today, { shortDays });
    if (after && before && after !== before) return after;
  }
  for (let i = 0; i < tokens.length; i++) {
    const d = dayAt(tokens, i);
    if (d) {
      if (d.month !== undefined) {
        // the latest such date that is not in the future
        for (let y = base.getFullYear(); y >= base.getFullYear() - 1; y--) {
          const c = new Date(y, d.month, d.day, 12);
          if (c.getDate() === d.day && c <= base) return c.toISOString().slice(0, 10);
        }
      } else {
        for (let x = 0; x < 62; x++) if (Number(back(x).slice(8)) === d.day) return back(x);
      }
    }
  }
  // "2 दिन पहले", "do din pehle", "2 days ago"
  for (let i = 0; i < tokens.length; i++) {
    const n = readNumber(tokens, i);
    if (n && n.value >= 1 && n.value <= 31 && KW.dayWord.has(tokens[n.end]?.k ?? '') || (n && tokens[n.end]?.k === 'days')) {
      if (['pahle', 'pehle', 'ago', 'pahile', 'pahile'].includes(tokens[n.end + 1]?.k)) return back(n.value);
    }
    if (n) i = n.end - 1;
  }
  const thisWeek = ks.some((k) => ['is', 'this', 'ehi', 'ei'].includes(k));
  for (let wi = 0; wi < ks.length; wi++) {
    const k = ks[wi];
    const idx = WEEKDAYS.findIndex((s) => s.has(k));
    // "मंगल को सुरेश आया": a short day name before "को" is the day, unless a worker has that name
    // "सात सौ" is 700, not Saturday: a number word written in Devanagari is never a day
    if (isNumTok(tokens[wi]) && /[\u0900-\u097F]/.test(tokens[wi].orig)) continue;
    const shortOk = ['ko', 'ke'].includes(ks[wi + 1]) && !workers.some((w) => soundsLike(tokens[wi].roman, w.name.split(' ')[0]));
    if (idx < 0 || (!shortDays && !LONG_DAY.test(k) && !shortOk)) continue;
    const diff = (base.getDay() - idx + 7) % 7;
    // "आज सोमवार है" / "इस सोमवार" on a Monday: today, not last week
    if (diff === 0 && (thisWeek || ks.some((x) => KW.today.has(x)))) return today;
    return back(diff === 0 ? 7 : diff);
  }
  if (ks.some((k) => KW.today.has(k))) return today;
  if (ks.some((k) => ['narson', 'narso', 'atarson'].includes(k))) return back(3);
  if (ks.some((k, i) => k === 'last' && ['night', 'evening', 'day'].includes(ks[i + 1]))) return back(1);
  if (ks.some((k, i) => k === 'day' && ks[i + 1] === 'before' && KW.yesterday.has(ks[i + 2]))) return back(2);
  if (ks.some((k) => KW.dayBefore.has(k))) return back(2);
  if (ks.some((k) => KW.yesterday.has(k))) return back(1);
  return null;
}

function dateFromTokens(tokens, baseDate, workers) {
  const said = findDate(tokens, baseDate, { workers });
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
  let exceptMode = false;
  const namedBefore = new Set(); // names said aloud (not just covered by "सब")
  const namedAt = new Map();
  let otSeen = false;
  let lastMoney = null; // the last amount written to a person (for "X को भी") // after "3 घंटे ओवरटाइम", "पप्पू ने एक घंटा" is overtime too
  const excluded = new Set(); // "X को छोड़कर": left out of what is said for everyone
  const fromAll = new Set(); // statuses that came from "सब आए" (a later "मोहन नहीं" may change them)
  let halfSaid = false;
  let floating = null; // a status said before any name: "नहीं आया सुरेश", "आधा दिन पप्पू"
  let lastStatus = null;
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
      const pool = workers.map((w) => w.id).filter((id) => !excluded.has(id) && (!items[id] || !items[id].status));
      for (const id of pool) { ensure(id, { workerId: id }).status = status; fromAll.add(id); }
      lastStatus = status;
      // "कमला को छोड़कर सब आए": the one left out did not come (and the other way round)
      for (const id of excluded) if (!items[id].status) items[id].status = status === 'full' ? 'absent' : status === 'absent' ? 'full' : null;
      allFlag = false; negate = false;
      return;
    }
    // "पप्पू आधा दिन नहीं पूरा दिन": a "not" then a status corrects the last one
    if (!targets.length && last && (status !== 'full' || !items[last].status || negate)) targets = [last];
    if (!targets.length && !last) { floating = status; negate = false; return; }
    for (const k of targets) { items[k].status = status; items[k].ownStatus = true; }
    lastStatus = status;
    pending = [];
    negate = false;
    allFlag = false;
  };

  for (let i = 0; i < tokens.length; i++) {
    if (consumed.has(i)) continue;
    // "except Mohan. Pappu got 300": the except-list ends at a pause or a money clause
    if (exceptMode && (tokens[i].k === ',' || readNumber(tokens, i) || KW.advance.has(tokens[i].k) || KW.payment.has(tokens[i].k))) exceptMode = false;
    const t = tokens[i];
    const k = t.k;

    // "aadha ghanta overtime"
    if (KW.half.has(k) && tokens[i + 1] && KW.hour.has(tokens[i + 1].k) && tokens.slice(i + 2, i + 5).some((x) => ['let', 'late', 'der', 'deri', 'pahle', 'pehle', 'early', 'jaldi'].includes(x.k))) { consumed.add(i + 1); continue; }
    if (KW.half.has(k) && tokens[i + 1] && KW.hour.has(tokens[i + 1].k)) { addOvertime(0.5); consumed.add(i + 1); continue; }
    // "dopahar tak" = half day
    if (['till', 'until'].includes(k) && tokens[i + 1] && (/^d[ou](pa?h|ph|f)a?r/.test(tokens[i + 1].k) || ['lunch', 'lanch', 'noon', 'afternoon'].includes(tokens[i + 1].k))) { consumed.add(i + 1); halfSaid = true; applyStatus('half'); continue; }
    if ((/^d[ou](pa?h|ph|f)a?r/.test(k) || k === 'dofar' || k === 'lunch' || k === 'lanch' || k === 'noon') && (['tak', 'le', 'talak', 'till', 'until'].includes(tokens[i + 1]?.k) || tokens.slice(i + 1, i + 4).some((x) => ['chal', 'chala', 'chali', 'bhag', 'bhaga', 'nikal', 'nikla', 'nikal', 'gaya'].includes(x.k) || (x.k === 'gail')))) { consumed.add(i + 1); halfSaid = true; applyStatus('half'); continue; }
    // "double hazri"
    if (KW.double.has(k) && tokens[i + 1] && KW.hazri.has(tokens[i + 1].k)) { consumed.add(i + 1); addHazri(1); continue; }

    // "गांव गया" / "घर चला गया" without coming: absent. "जल्दी चला गया": left early, half day.
    if (['gav', 'gaon', 'ganv', 'gaanv', 'ghar', 'ghare', 'ganve', 'gaanve', 'village'].includes(k) && tokens.slice(i + 1, i + 4).some((x) => KW.goneAfterAa.has(x.k))) {
      consumed.add(i);
      if (halfSaid) continue;
      // "आया और फिर घर चला गया": came, then left = half day; otherwise he went home = absent
      // "दोपहर में घर चला गया": he came and left in the day = half
      applyStatus(tokens.slice(0, i).some((x) => KW.present.has(x.k) || /^d[ou](pa?h|ph|f)a?r/.test(x.k) || ['lanch', 'lunch', 'khana', 'baje', 'sham', 'shaam', 'jaldi'].includes(x.k)) ? 'half' : 'absent');
      continue;
    }
    if ((['khana', 'khane', 'lanch'].includes(k) || (k === 'baje' && i > 0)) && tokens.slice(i + 1, i + 6).some((x) => ['chala', 'chali', 'chale', 'chal', 'gail', 'nikla', 'nikal'].includes(x.k) || (x.k === 'bad' && tokens.slice(i + 1, i + 7).some((y) => KW.goneAfterAa.has(y.k))))) { halfSaid = true; applyStatus('half'); continue; }
    if (['jaldi', 'early'].includes(k) && tokens.slice(i + 1, i + 4).some((x) => KW.goneAfterAa.has(x.k) || ['chala', 'chali', 'chale', 'chal', 'nikal', 'nikla'].includes(x.k))) { applyStatus('half'); continue; }
    // "दोपहर के बाद चला गया": half day
    if (['dofar', 'dophar', 'dopahar', 'lunch', 'lanch'].includes(k) && tokens.slice(i + 1, i + 4).some((x) => x.k === 'bad')) { halfSaid = true; applyStatus('half'); continue; }
    // "कमला को छोड़कर सब आए": the names so far are absent, everyone else came
    if (['chhorkar', 'chhodkar', 'chorkar', 'chodkar', 'chhorike', 'sivay', 'siway', 'siva', 'sivaa', 'bina', 'alava', 'alawa'].includes(k)) {
      for (const key of pending) { excluded.add(key); if (fromAll.has(key)) items[key].status = items[key].status === 'full' ? 'absent' : items[key].status; }
      pending = [];
      allFlag = true;
      continue;
    }
    // "आज कोई नहीं आया" / "केहू ना आइल" / "nobody came" / "no one came": nobody came
    if (['koi', 'kisi', 'kehu', 'kehoo', 'kono', 'kauno', 'kawno'].includes(k) && tokens.slice(i + 1, i + 3).some((x) => KW.neg.has(x.k))) { allFlag = true; continue; }
    // "तबियत खराब" (unwell): absent
    if (['tabiyat', 'tabiyt', 'tabiat'].includes(k) && tokens.slice(i + 1, i + 3).some((x) => x.k === 'kharab')) { applyStatus('absent'); continue; }
    if (k === 'ek' && tokens[i + 1]?.k === 'bhi' && tokens.slice(i + 2, i + 5).some((x) => KW.neg.has(x.k))) { consumed.add(i + 1); allFlag = true; continue; }
    if (k === 'nobody' || (k === 'no' && tokens[i + 1]?.k === 'one')) { if (k === 'no') consumed.add(i + 1); allFlag = true; negate = true; continue; }
    // "everyone came except Kamla": names after "except" are absent
    if (['except', 'eksept', 'iksept', 'excluding', 'besides'].includes(k) || (k === 'but' && tokens[i + 1] && matchName(tokens, i + 1, workers))) { exceptMode = true; continue; }
    // "कमला के छोड़ के सब आइल" (Bhojpuri, two words)
    if (['chhor', 'chhod', 'chor', 'chod', 'chhori', 'chhodi'].includes(k) && ['ke', 'kar', 'kai'].includes(tokens[i + 1]?.k)) {
      consumed.add(i + 1);
      for (const key of pending) excluded.add(key);
      pending = [];
      allFlag = true;
      continue;
    }
    // "half an hour overtime": half of an hour, not a half day
    if (KW.half.has(k) && ['an', 'a'].includes(tokens[i + 1]?.k) && tokens[i + 2] && KW.hour.has(tokens[i + 2].k)) { addOvertime(0.5); consumed.add(i + 1); consumed.add(i + 2); continue; }
    // "left early", "went home early", "left after lunch": half day
    if (['left', 'went'].includes(k) && tokens.slice(i + 1, i + 4).some((x) => ['early', 'jaldi'].includes(x.k) || x.k === 'after')) { applyStatus('half'); continue; }
    // "double shift"
    if (KW.double.has(k) && tokens[i + 1]?.k === 'shift') { consumed.add(i + 1); addHazri(1); continue; }

    const num = readNumber(tokens, i);
    // "300 नहीं 400": the second amount replaces the first. English says it the other way
    // round: "600 not 500" keeps 600, so the "not 500" part is dropped.
    if (num && tokens[num.end] && KW.neg.has(tokens[num.end].k) && readNumber(tokens, num.end + 1)) {
      if (tokens[num.end].k === 'not') {
        const wrong = readNumber(tokens, num.end + 1);
        for (let x = num.end; x < wrong.end; x++) consumed.add(x);
      } else {
        for (let x = i; x <= num.end; x++) consumed.add(x);
        i = num.end;
        continue;
      }
    }
    // a day of the month ("5 को", "5 दिसंबर", "5th") or a phone number: not money
    const asDay = dayAt(tokens, i);
    if (asDay) { for (let x = i; x < asDay.end; x++) consumed.add(x); i = asDay.end - 1; continue; }
    if (num && num.phone) { consumed.add(i); continue; }
    // numbers that are not money: hours, o'clock, dates, hazri counts
    if (num && tokens[num.end]) {
      const nk = tokens[num.end].k;
      const skip = (extra = 1) => { for (let x = i; x < num.end + extra; x++) consumed.add(x); };
      if (KW.hour.has(nk)) {
        const around = tokens.slice(Math.max(0, i - 3), num.end + 4).map((x) => x.k);
        const otWord = around.some((x) => KW.overtime.has(x) || ['zyada', 'jyada', 'jada', 'upar', 'more'].includes(x)) || (otSeen && !around.includes('kam'));
        const workWord = around.some((x) => ['kam', 'kiya', 'kaile', 'kaini', 'worked'].includes(x));
        if (around.some((x) => ['let', 'late', 'der', 'deri'].includes(x))) { skip(); continue; }
        if (around.some((x) => ['pahle', 'pehle', 'early', 'jaldi'].includes(x)) && around.some((x) => KW.goneAfterAa.has(x) || ['chala', 'chal', 'left'].includes(x))) { applyStatus('half'); skip(); continue; }
        if (otWord) { addOvertime(num.raw); otSeen = true; if (around.some((x) => ['aur', 'more', 'extra', 'bhi'].includes(x)) && last && items[last]) items[last].otAdd = true; }
        else if (workWord) { if (num.raw <= 5) applyStatus('half'); else { applyStatus('full'); if (num.raw > 8) addOvertime(num.raw - 8); } }
        skip(); continue;
      }
      // "2 बजे चला गया": left in the day, half
      // only a midday hour: "शाम 6 बजे गया" is a full day
      if (nk === 'baje' && last && [11, 12, 1, 2, 3, 4].includes(num.raw) && !tokens.slice(Math.max(0, i - 2), i).some((x) => ['sham', 'shaam', 'raat', 'evening', 'night'].includes(x.k)) && tokens.slice(num.end + 1, num.end + 5).some((x) => ['chala', 'chali', 'chale', 'chal', 'gail', 'nikla', 'nikal', 'bhag', 'bhaga', 'left'].includes(x.k) || KW.goneAfterAa.has(x.k))) { halfSaid = true; applyStatus('half'); skip(); continue; }
      if (nk === 'baje' || KW.dateWord.has(nk)) { skip(); continue; }
      if (['minat', 'minit', 'minute', 'minutes', 'mins', 'min', 'sekand', 'second', 'seconds'].includes(nk)) { skip(); continue; } // "10 मिनट लेट"
      if (KW.hazri.has(nk) && num.raw >= 1 && num.raw <= 3) { addHazri(num.raw - 1); skip(); continue; }
      if (['log', 'logon', 'admi', 'jan', 'jane', 'people', 'majdur', 'mazdur', 'majdoor', 'mazdoor', 'workers', 'worker', 'bori', 'bora', 'boriyan', 'bag', 'int', 'inte', 'eent', 'trip', 'chakkar', 'floor', 'manzil', 'gadi', 'truck', 'tractor', 'ghanta'].includes(nk) && num.raw < 10000) { skip(); continue; }
      // "2 दिन नहीं आया": a count of days, not rupees (unless rupees are said)
      if ((KW.dayWord.has(nk) || nk === 'days') && !tokens.slice(Math.max(0, i - 2), num.end + 3).some((x) => KW.rupee.has(x.k) || KW.advance.has(x.k) || KW.payment.has(x.k))) { skip(); continue; }
    }
    // money amount
    if (num) {
      const after = tokens.slice(num.end, num.end + 4).map((x) => x.k);
      const before = tokens.slice(Math.max(0, i - 2), i).map((x) => x.k);
      const near = [...before, ...after];
      const moneyish = !num.wordy || num.sawMult || (KW.ko.has(tokens[i - 1]?.k ?? '') && last && i - lastAt <= 2) || near.some((x) => KW.rupee.has(x) || KW.advance.has(x) || KW.payment.has(x));
      // "मोहन का दो ... ओवरटाइम": ₹2 is never meant; a tiny amount needs the word rupee
      const tiny = num.value < 10 && !near.some((x) => KW.rupee.has(x));
      if (moneyish && num.value > 0 && !tiny) {
        const pronoun = tokens.slice(Math.max(0, i - 3), num.end + 3).some((x) => ['him', 'her', 'usko', 'use', 'unko', 'unhe', 'inko', 'isko', 'okra', 'ohke', 'uska', 'unka'].includes(x.k));
        // several people named together, then one amount for each: "सुरेश और पप्पू दोनों को 200", "200 200"
        const group = pending.length > 1 && (tokens.slice(Math.max(0, i - 3), num.end + 2).some((x) => ['donon', 'dono', 'teeno', 'tino', 'tinon', 'charon', 'chaaro', 'both', 'each', 'sabko', 'har'].includes(x.k)) || (readNumber(tokens, num.end)?.value === num.value));
        if (group) {
          let typeG = null;
          for (let x = num.end; x < Math.min(tokens.length, num.end + 6); x++) { const kk = tokens[x].k; if (KW.advance.has(kk)) { typeG = 'advance'; break; } if (KW.payment.has(kk)) { typeG = 'payment'; break; } if (KW.deduct.has(kk)) { typeG = 'deduction'; break; } }
          for (const key of pending) items[key][typeG || defaultMoney] += num.value;
          let end = num.end;
          while (readNumber(tokens, end)?.value === num.value) end = readNumber(tokens, end).end; // "200 200"
          for (let x = i; x < end; x++) consumed.add(x);
          pending = [];
          i = end - 1;
          continue;
        }
        let target = !allFlag && last && (i - lastAt <= 10 || pronoun) ? last : null;
        for (let x = num.end; x < Math.min(tokens.length, num.end + 4); x++) {
          if (!['from', 'to'].includes(tokens[x].k)) continue;
          const m = matchName(tokens, x + 1, workers);
          if (m) { target = m.key; registerMention(m, x + 1); for (let c = 0; c < m.used; c++) consumed.add(x + 1 + c); consumed.add(x); }
          break;
        }
        if (!target && !allFlag) {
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
          if (matchName(tokens, x, workers) || (x > num.end && readNumber(tokens, x))) break; // the next amount has its own word
        }
        if (!type) for (const kk of before) { if (KW.advance.has(kk)) type = 'advance'; if (KW.payment.has(kk)) type = 'payment'; if (KW.deduct.has(kk)) type = 'deduction'; }
        if (!type && target && items[target]?.needsAmount) type = items[target].needsAmount; // "फुल पेमेंट कर दिया 3500"
        const guessed = !type;
        type = type || defaultMoney;
        if (target) {
          const it = ensure(target);
          // an amount said for one person after "everyone got X" replaces X for that person
          if (it.fromAll?.[type]) { it[type] -= it.fromAll[type]; delete it.fromAll[type]; }
          it[type] += num.value;
          lastMoney = { type, value: num.value };
          if (guessed) it.guessedType = true;
          if (it.needsAmount === type) it.needsAmount = null;
          pending = pending.filter((p) => p !== target);
        } else if (allFlag) { // "sabko 200 kharchi di", "बाकी सबको 100", "X को छोड़कर सबको 100"
          for (const w of workers) {
            if (excluded.has(w.id) || (items[w.id] && items[w.id][type] > 0)) continue;
            const it = ensure(w.id, { workerId: w.id });
            it[type] += num.value;
            it.fromAll = { ...(it.fromAll || {}), [type]: num.value };
          }
          allFlag = false;
        } else {
          warnings.push({ code: 'amount_no_name', amount: num.value, type });
        }
        for (let x = i; x < num.end; x++) consumed.add(x);
        i = num.end - 1;
        continue;
      }
    }

    // "कुमार वाला रमेश": the surname belongs to the next name
    if (['wala', 'vala', 'wale', 'vale'].includes(tokens[i + 1]?.k) && tokens[i + 2] && !matchName(tokens, i, workers)?.ambiguous && workers.some((w) => lastName(w) && soundsLike(t.roman, lastName(w)))) continue;
    if (['wala', 'vala', 'wale', 'vale', 'wali', 'vali'].includes(k)) continue;

    // names
    const m = matchName(tokens, i, workers);
    if (m?.ambiguous && ['donon', 'dono', 'both', 'duno', 'dunu'].includes(tokens[i - 1]?.k)) {
      for (const id of m.ambiguous) registerMention({ key: id, workerId: id, used: 1 }, i);
      continue;
    }
    if (m) {
      registerMention(m, i);
      i += m.used - 1;
      continue;
    }
    // "मंगल को ...": the day, already read by findDate
    if (WEEKDAYS.some((w) => w.has(k)) && ['ko', 'ke'].includes(tokens[i + 1]?.k) && !workers.some((w) => soundsLike(t.roman, w.name.split(' ')[0]))) { consumed.add(i + 1); continue; }
    // A new name of two words ("राम रहीम आया"): one person, never drop the first word.
    const plain = (x) => x && x.k.length >= 2 && /^[a-z]+$/.test(x.k) && !STOP.has(x.k) && !ALL_KEYWORDS.has(x.k) && !isDigits(x.k) && !isNumTok(x) && !matchName(tokens, tokens.indexOf(x), workers);
    const fullName = (a, b) => SURNAMES.has(b.k) || PAIR_FIRST.has(a.k);
    // "राम दास": दास here is a name, not 10
    const dasName = tokens[i + 1]?.k === 'das' && !readNumber(tokens, i + 1) && (NAME_FOLLOWERS.has(tokens[i + 2]?.k) || !tokens[i + 2]);
    if (plain(t) && (dasName || (looksLikeUnknownName(tokens, i + 1, workers) && plain(tokens[i + 1]))) && fullName(t, tokens[i + 1])) {
      const n = tokens[i + 1];
      const key = `new:${t.k}${n.k}`;
      unknown[key] = { key, heard: `${t.orig} ${n.orig}`, name: `${titleCase(t.roman)} ${titleCase(n.roman)}` };
      registerMention({ key }, i);
      consumed.add(i + 1);
      i++;
      continue;
    }
    if (looksLikeUnknownName(tokens, i, workers)) {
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
    // "ना" is a "not" only right before a verb ("सुरेश ना आइल"); elsewhere it is a filler or a tag
    if ((k === 'na' || k === 'naa') && !(tokens[i + 1] && (KW.present.has(tokens[i + 1].k) || KW.goneAfterAa.has(tokens[i + 1].k) || ['a', 'aa', 'aaye', 'gaya'].includes(tokens[i + 1].k)))) continue;
    // "सुरेश नहीं मोहन आया", "सुरेश सॉरी मोहन", "सुरेश मतलब मोहन", "मोहन आया अरे नहीं गोपाल": the first name was a slip
    if ((KW.neg.has(k) || ['sori', 'sorry', 'matlab', 'yani', 'yaani'].includes(k)) && last && i - lastAt <= 3) {
      let j = i + 1;
      while (tokens[j] && (KW.neg.has(tokens[j].k) || ['are', 'arey', 'matlab', 'sori'].includes(tokens[j].k))) j++;
      const m = tokens[j] && matchName(tokens, j, workers);
      if (m && m.key !== last) {
        const slip = last;
        order.splice(order.indexOf(slip), 1);
        delete items[slip];
        pending = pending.filter((x) => x !== slip);
        last = null;
        negate = false;
        i = j - 1;
        continue;
      }
    }
    // "आज नहीं कल": that "not" only fixes the day
    const isDay = (x) => x && (KW.today.has(x.k) || KW.yesterday.has(x.k) || KW.dayBefore.has(x.k) || WEEKDAYS.some((w) => w.has(x.k)));
    if (KW.neg.has(k) && isDay(tokens[i - 1]) && isDay(tokens[i + 1])) continue;
    if (KW.neg.has(k)) { negate = true; continue; }
    // "सुरेश भी" after a status: the same for him
    // "पप्पू को 500 एडवांस, सलीम को भी": the same money for him, no attendance change
    if (['bhi', 'bhee', 'too', 'also'].includes(k) && last && items[last] && !items[last].status && !['advance', 'payment', 'deduction'].some((f) => items[last][f]) && lastMoney && KW.ko.has(tokens[i - 1]?.k ?? '')) {
      items[last][lastMoney.type] += lastMoney.value;
      pending = pending.filter((p) => p !== last);
      continue;
    }
    // "..., everyone else too" / "बाकी सब भी": the same status for the rest
    if (['bhi', 'bhee', 'too', 'tu', 'also'].includes(k) && allFlag && lastStatus) { applyStatus(lastStatus); continue; }
    if (k === 'bhi' && last && !items[last].status && lastStatus) { items[last].status = lastStatus; pending = pending.filter((x) => x !== last); continue; }
    // "सबकी हाजिरी लगा दो": present; "हाजिरी मत लगाना": absent
    if (KW.hazri.has(k) && tokens.slice(i + 1, i + 3).some((x) => /^laga/.test(x.k))) { applyStatus(tokens.slice(i + 1, i + 3).some((x) => x.k === 'mat' || KW.neg.has(x.k)) ? 'absent' : 'full'); continue; }
    if (KW.all.has(k)) { allFlag = true; continue; }
    if (KW.rest.has(k)) { allFlag = true; continue; }
    if (KW.half.has(k)) {
      if (tokens[i + 1] && KW.dayWord.has(tokens[i + 1].k)) consumed.add(i + 1);
      applyStatus('half');
      continue;
    }
    if (KW.full.has(k) && tokens[i + 1] && (KW.payment.has(tokens[i + 1].k) || KW.money.has(tokens[i + 1].k))) continue;
    // "मोहन ने ओवरटाइम किया": he worked, so he came
    if (KW.overtime.has(k) && !['extra', 'ekstra'].includes(k)) { if (last && !items[last].status && !negate) { items[last].status = 'full'; pending = pending.filter((p) => p !== last); } continue; }
    if (KW.full.has(k)) {
      if (tokens[i + 1] && KW.dayWord.has(tokens[i + 1].k)) consumed.add(i + 1);
      applyStatus('full');
      continue;
    }
    if (KW.absent.has(k)) { applyStatus('absent'); continue; }
    if (KW.present.has(k) && tokens[i + 1] && (KW.half.has(tokens[i + 1].k) || (['for', 'a', 'on'].includes(tokens[i + 1].k) && tokens[i + 2] && KW.half.has(tokens[i + 2].k)))) continue; // "X and Y came half day"
    if (KW.present.has(k)) {
      const after = tokens[i + 1];
      const negAfter = after && KW.neg.has(after.k) && !['na', 'naa'].includes(after.k) && !(tokens[i + 2] && (KW.present.has(tokens[i + 2].k) || readNumber(tokens, i + 2)));
      if (negAfter) consumed.add(i + 1);
      applyStatus(negate || negAfter ? 'absent' : 'full');
      continue;
    }
    // "सुरेश को एडवांस नहीं दिया": no advance, nothing to ask
    const negNext = [tokens[i + 1], tokens[i + 2]].some((x) => x && (KW.neg.has(x.k) || x.k === 'not' || x.k === 'no'));
    if ((KW.advance.has(k) || /^(adv|edv|adw)/.test(k) || KW.payment.has(k)) && negNext && !readNumber(tokens, i + 1)) { consumed.add(i + 1); continue; }
    if (KW.advance.has(k) || /^(adv|edv|adw)/.test(k)) {
      if (last && !items[last].advance) { items[last].needsAmount = 'advance'; pending = pending.filter((p) => p !== last); }
      continue;
    }
    if (['paisa', 'paise', 'pesa', 'paisaa', 'rupaye', 'rupee'].includes(k) && last && !items[last].advance && !items[last].payment && tokens.slice(i + 1, i + 4).some((x) => ['diya', 'diye', 'die', 'dia', 'de', 'dena', 'dihal', 'dihni', 'gave', 'given'].includes(x.k)) && !tokens.some((x, j) => j > lastAt && readNumber(tokens, j))) {
      items[last].needsAmount = defaultMoney; pending = pending.filter((p) => p !== last); continue;
    }
    if (KW.payment.has(k)) {
      if (last && !items[last].payment) { items[last].needsAmount = 'payment'; pending = pending.filter((p) => p !== last); }
      continue;
    }
  }

  // "Aaj baarish mein kaam band tha": nobody is absent, the site was closed.
  // "काम बंद था", "no work today because of rain", "पानी बरसल काम ना भइल"
  const workWord = tokens.some((t) => ['kam', 'sait', 'site', 'saait', 'work', 'kaam'].includes(t.k));
  const rain = tokens.some((t) => ['barish', 'barkha', 'barsat', 'barsal', 'paral', 'rain', 'raining', 'pani'].includes(t.k));
  const holiday = !order.length && tokens.some((t) => t.k === 'chhutti' || t.k === 'chutti') && tokens.some((t) => KW.today.has(t.k) || ['thi', 'hai', 'rahi'].includes(t.k));
  if (holiday || (!order.length && workWord && tokens.some((t) => KW.neg.has(t.k)) && !tokens.some((t) => KW.advance.has(t.k) || KW.payment.has(t.k))) || !order.length && workWord && (tokens.some((t) => KW.closed.has(t.k)) || (rain && tokens.some((t) => KW.neg.has(t.k) || t.k === 'no')) || (tokens[0]?.k === 'no' && tokens[1]?.k === 'work'))) {
    for (const w of workers) ensure(w.id, { workerId: w.id }).status = 'closed';
  }

  // Only one or two unknown words and nothing else ("राम रहीम", "Bhola"): a name, so ask about it.
  const words = tokens.filter((x) => x.k !== ',');
  if (!order.length && !warnings.length && words.length >= 1 && words.length <= 2 && words.every((x) => x.k.length >= 2 && /^[a-z]+$/.test(x.k) && !STOP.has(x.k) && !ALL_KEYWORDS.has(x.k) && !isNumTok(x) && !WEEKDAYS.some((w) => w.has(x.k)))) {
    const key = `new:${words.map((x) => x.k).join('')}`;
    unknown[key] = { key, heard: words.map((x) => x.orig).join(' '), name: words.map((x) => titleCase(x.roman)).join(' ') };
    registerMention({ key }, 0);
  }

  // names said but never given a status ("Ramesh, Suresh" and nothing else) count as present,
  // unless the sentence ended in a "not" ("Mohan came, Sohan did not")
  for (const k of pending) {
    if (negate) items[k].status = 'absent';
    else if (!items[k].status || fromAll.has(k)) items[k].status = items[k].status && fromAll.has(k) && !floating ? items[k].status : floating || 'full';
  }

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
    const included = ['including', 'incl', 'samet', 'sahit'].includes(tokens[idx - 1]?.k) && lastStatus;
    if (namedBefore.has(mm.key) && pending.some((p) => p !== mm.key)) {
      for (const p of pending) if (p !== mm.key && items[p] && !items[p].status) items[p].status = 'full';
      pending = [];
    }
    namedBefore.add(mm.key);
    namedAt.set(mm.key, idx);
    if (included) { const it0 = ensure(mm.key, { workerId: mm.workerId }); it0.status = lastStatus; it0.ownStatus = true; last = mm.key; lastAt = idx; return it0; }
    const it = ensure(mm.key, { workerId: mm.workerId });
    if (exceptMode) { it.status = 'absent'; last = mm.key; lastAt = idx; return it; }
    if (mm.ambiguous) ambiguous[mm.key] = { key: mm.key, heard: mm.heard, candidates: mm.ambiguous };
    if (!pending.includes(mm.key)) pending.push(mm.key);
    last = mm.key;
    lastAt = idx;
    return it;
  }

  if (allFlag && !order.some((k) => items[k].status) && tokens.some((x) => ['too', 'tu', 'also', 'bhi'].includes(x.k))) applyStatus('full');

  // sanity checks
  for (const key of order) {
    const it = items[key];
    const w = workers.find((x) => x.id === it.workerId);
    if (w && it.advance > 3 * (w.rate || 0)) warnings.push({ code: 'big_advance', key, amount: it.advance, rate: w.rate });
  }

  // an entry about a day still to come is never saved; the app says so
  // "कल सुरेश आया, आज नहीं आया": two days in one entry. It goes on one day, so say so.
  {
    const dayAtTok = (i) => {
      const k = tokens[i].k;
      if (KW.today.has(k) || KW.yesterday.has(k) || KW.dayBefore.has(k) || ['narson', 'narso'].includes(k)) return findDate([tokens[i]], today);
      if (WEEKDAYS.some((w) => w.has(k)) && (LONG_DAY.test(k) || ['ko', 'ke'].includes(tokens[i + 1]?.k))) return findDate(tokens.slice(i, i + 2), today, { shortDays: true });
      return null;
    };
    const days = tokens.map((_, i) => ({ i, d: dayAtTok(i) })).filter((x) => x.d);
    for (let a = 1; a < days.length; a++) {
      const between = tokens.slice(days[a - 1].i + 1, days[a].i).filter((x) => x.k !== ',' && !KW.neg.has(x.k) && x.k !== 'not' && !['ka', 'ki', 'ke', 'ko', 'wala', 'vala'].includes(x.k));
      if (days[a].d !== days[a - 1].d && between.length) { warnings.push({ code: 'two_dates', dates: [days[a - 1].d, days[a].d] }); break; }
    }
  }
  if (tokens.some((x) => FUTURE.has(x.k)) && !tokens.some((x) => ['tha', 'thi', 'the', 'diya', 'diye', 'die', 'aaya', 'aaye', 'aya', 'came', 'gave', 'pada', 'padi', 'para', 'pari', 'gaya', 'gayi', 'gae', 'liya', 'liye'].includes(x.k))) warnings.push({ code: 'future' });
  const mentioned = new Set(order.map((k) => items[k].workerId).filter(Boolean));
  const unmentioned = workers.filter((w) => !mentioned.has(w.id) && !w.inactive).map((w) => w.id);

  // a status that only came from "सब"/"बाकी सब" never overwrites a day already saved (see rowsToSave)
  for (const k of fromAll) {
    const at = namedAt.get(k);
    const also = at !== undefined && ([tokens[at + 1], tokens[at + 2]].some((x) => x && ['bhi', 'bhee', 'too', 'tu', 'also', 'olso'].includes(x.k)) || ['including', 'incl', 'samet', 'sahit'].includes(tokens[at - 1]?.k));
    if (items[k] && also && items[k].status) items[k].ownStatus = true;
  }
  for (const k of fromAll) if (items[k] && !items[k].ownStatus) items[k].viaAll = true;

  return {
    intent: 'daily',
    text,
    future: tokens.some((x) => FUTURE.has(x.k)) && !tokens.some((x) => ['tha', 'thi', 'the', 'diya', 'diye', 'die', 'aaya', 'aaye', 'aya', 'came', 'gave', 'pada', 'padi', 'para', 'pari', 'gaya', 'gayi', 'gae', 'liya', 'liye'].includes(x.k)),
    date: dateFromTokens(tokens, today, workers),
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
  const ks = tokenize(text).map((t) => t.k).filter((k) => k !== ',');
  const yes = ks.some((k) => KW.yes.has(k)) || (ks.includes('ho') && ks.some((k) => ['gaya', 'gaye', 'gai', 'gayi', 'gail', 'gayil'].includes(k))) || (ks.includes('go') && ks.includes('ahead'));
  // a long "हाँ भाई सब सही है जल्दी से सेव कर दो यार" is fine when it starts with yes or says save
  const max = KW.yes.has(ks[0]) || ks.some((k) => ['save', 'sev'].includes(k)) ? 14 : 8;
  const but = ks.some((k) => ['lekin', 'magar', 'but', 'pehle', 'pahle', 'parantu'].includes(k));
  return ks.length > 0 && ks.length <= max && yes && !but && !ks.some((k) => KW.no.has(k));
}

export function isNo(text) {
  const ks = tokenize(text).map((t) => t.k);
  // Bhojpuri "रहे दीं", "जाए दीं", "छोड़ द": let it be
  if (ks.some((k, i) => ['rahe', 'jae', 'jane', 'chhor', 'chhod'].includes(k) && ['din', 'di', 'da', 'do', 'dijiye'].includes(ks[i + 1]))) return true;
  return ks.some((k) => KW.no.has(k));
}

// A listed worker whose name is close to an unknown, probably misheard, name.
export function closestWorker(name, workers) {
  if (/\s/.test(name.trim())) { const one = closestWorker(name.trim().split(/\s+/)[0], workers); if (one) return one; const same = workers.filter((w) => !w.inactive && soundsLike(name.trim().split(/\s+/)[0], w.name.split(' ')[0])); if (same.length === 1) return same[0]; }
  const near = workers.filter((w) => !w.inactive && (closeName(name, w.name.split(' ')[0]) || (w.nameHi && closeName(translit(name), translit(w.nameHi.split(' ')[0])))));
  return near.length === 1 ? near[0] : null;
}

// Just a number ("paanch sau", "500") — used when the app asks "kitna advance diya?"
export function parseAmount(text) {
  // the reply "7:30" to "how much?" is Chrome's साढ़े सात (सौ)
  const clock = String(text || '').match(/^\s*(\d{1,2})[:.](15|30|45)\s*$/);
  if (clock) return Math.round((Number(clock[1]) + Number(clock[2]) / 60) * 100);
  const tokens = tokenize(text);
  const found = [];
  for (let i = 0; i < tokens.length; i++) {
    const day = dayAt(tokens, i);
    if (day) { i = day.end - 1; continue; }
    const n = readNumber(tokens, i);
    if (!n) continue;
    const next = tokens[n.end]?.k;
    const timeUnit = ['minat', 'minit', 'minute', 'minutes', 'sekand', 'second', 'seconds', 'sec', 'pal'].includes(next);
    if (n.value > 0 && !n.phone && !timeUnit && next !== 'baje' && !KW.hour.has(next ?? '') && !(KW.dayWord.has(next ?? '') && n.value < 32)) found.push({ ...n, next, prev: tokens[i - 1]?.k });
    i = n.end - 1;
  }
  if (!found.length) return null;
  const kept = found.filter((n) => !(KW.neg.has(n.next ?? '') && n.next !== 'not') && n.prev !== 'not');
  return (kept.length ? kept : found)[kept.length ? kept.length - 1 : 0].value;
}
