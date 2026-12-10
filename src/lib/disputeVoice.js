// The thekedar answers a worker's complaint by voice. An answer is final (the worker is told
// at once), so this reads the whole sentence: how it starts, and what each "not" belongs to.
import { tokenize, KW, isYes, parseAmount } from './parser.js';

const SEEN = ['oke', 'okey', 'dekh', 'dekha', 'dekhi', 'seen', 'saw', 'noted', 'okay', 'ok', 'thik', 'theek'];
// words that say "I agree" (a "not" next to them turns them into a no)
const AGREE = ['bilkul', 'zarur', 'jarur', 'man', 'maan', 'manlo', 'maanlo', 'manjur', 'manzur', 'manzoor', 'manjoor', 'accept', 'accepted', 'approve', 'approved', 'agree', 'agreed', 'sahi', 'true', 'sach', 'right', 'correct', ...SEEN];
// words that act on the complaint ("दे दो", "जोड़ दो", "give"): yes when said as an order
const ACT = ['give', 'de', 'dedo', 'jod', 'jor', 'jodo', 'joro', 'jodiye', 'dijiye', 'dijie', 'add', 'vapas', 'wapas', 'lauta', 'lautao'];
const PAST = ['tha', 'thi', 'the', 'rahe', 'rahi', 'rahni', 'was', 'had'];
// what the worker's claim is about: for these, "वो नहीं आया" is a no
const DAY_KINDS = ['attendance', 'fullday', 'overtime', 'leave'];
const DAY_VERBS = ['aaya', 'aya', 'aae', 'aaye', 'aye', 'ail', 'aail', 'came', 'come', 'kiya', 'kiye', 'kaam', 'kam', 'work', 'worked', 'milegi', 'milega'];
// forms of मानना only ("मंगलवार", "मनीष", "मनरेगा" are not agreeing)
const MAAN = ['man', 'maan', 'manlo', 'maanlo', 'mano', 'maano', 'maniye', 'manie', 'manta', 'manti', 'mante', 'manunga', 'manungi', 'manenge', 'manab', 'manbo', 'maanab', 'manle', 'manli', 'mana_'];
const YESW = ['haan', 'han', 'ha', 'yes'];
// "मना कर दो", "रिजेक्ट", "झूठ बोल रहा है", "नामंज़ूर", "he is lying" ("mana" is not "maan")
const NO = ['mana', 'manaa', 'reject', 'rejected', 'rijekt', 'riject', 'deny', 'denied', 'refuse', 'refused', 'decline', 'declined', 'false', 'lying', 'liar', 'jhuth', 'jhooth', 'jhoot', 'namanzur', 'namanjur', 'kharij', 'khariz', 'galat', 'wrong'];
const NEG = ['nahi', 'nahin', 'naheen', 'nhi', 'not', 'no', 'dont', 'didnt', 'na', 'naa', 'nai', 'mat', 'naikhe', 'never'];
// set phrases that contain a "no" but mean "fine": "कोई बात नहीं", "no problem"
const IDIOMS = [['koi', 'bat', 'nahin'], ['koi', 'bat', 'nahi'], ['koi', 'baat', 'nahi'], ['koi', 'dikkat', 'nahin'], ['koi', 'dikkat', 'nahi'], ['no', 'problem'], ['no', 'issue'], ['no', 'worries'], ['kauno', 'bat', 'naikhe']];

export function decideDispute(text, kind = 'attendance') {
  let toks = tokenize(text).filter((x) => x.k !== ',');
  // drop the idioms first
  for (const id of IDIOMS) {
    for (let i = 0; i + id.length <= toks.length; i++) {
      if (id.every((w, j) => toks[i + j].k === w || toks[i + j].orig.toLowerCase() === w)) { toks = [...toks.slice(0, i), ...toks.slice(i + id.length)]; i--; }
    }
  }
  const ks = toks.map((x) => (/^मान/.test(x.orig) ? 'maan' : x.k));
  const raw = toks.map((x) => x.orig.toLowerCase()); // English words before the Hindi key ("seen" is not "sin")
  const is = (i, list) => i >= 0 && i < ks.length && (list.includes(ks[i]) || list.includes(raw[i]));
  const has = (list) => ks.some((_, i) => is(i, list));
  const isNeg = (i) => is(i, NEG) || ["don't", "didn't", 'never'].includes(raw[i]) || (i >= 0 && i < ks.length && KW.neg.has(ks[i]));

  if (/पता नहीं|मालूम नहीं|not sure|don'?t know|बाद में|later/i.test(text) || has(['ruko', 'rukiye', 'wait', 'thahro'])) return { action: 'ask' };
  // an injury has no "reject": only "seen"
  if (kind === 'injury') return !has(NO) && (has(SEEN) || isYes(text) || has(['aspatal', 'hospital', 'doctor', 'daktar', 'dawai', 'davai', 'dava', 'davaai', 'karva', 'karwa', 'karvao', 'ilaj', 'ilaaj', 'patti', 'pattee', 'bandage', 'marham', 'le', 'jao', 'bhejo', 'dekhta', 'dekhunga'])) ? { action: 'accept' } : { action: 'seenOnly' };

  const amount = parseAmount(text); // "पांच सौ नहीं तीन सौ दे दो" gives 300
  const give = amount && amount >= 10 && kind !== 'overtime' ? { amount } : {};
  const agreeAt = ks.map((k, i) => (is(i, AGREE) || MAAN.includes(k) ? i : -1)).filter((i) => i >= 0);
  // "हाँ नहीं", "ओके नहीं": a yes taken back
  const yesNot = ks.some((k, i) => (YESW.includes(k) || ['oke', 'ok', 'okay', 'thik', 'theek'].includes(k)) && isNeg(i + 1) && i + 1 === ks.length - 1);
  // "मंजूर नहीं", "सही नहीं है", "I do not agree", "not true", "हम ना मानब"
  const negAgree = agreeAt.some((i) => (isNeg(i - 1) && !is(i - 2, NO)) || (isNeg(i + 1) && !is(i + 2, NO)) || (isNeg(i - 2) && ['do', 'did', 'karta', 'karte'].includes(ks[i - 1]))) || yesNot;
  // a NO word that is itself negated ("झूठ नहीं बोल रहा", "he is not lying") is a yes
  const noAt = ks.map((_, i) => (is(i, NO) ? i : -1)).filter((i) => i >= 0);
  const notBefore = (i) => i >= 0 && (['not', "isn't", "wasn't", 'never'].includes(raw[i]) || ks[i] === 'not');
  const firstAgreeAt = agreeAt.length ? agreeAt[0] : -1;
  const realNo = noAt.some((i) => !(notBefore(i - 1) || isNeg(i + 1) || (notBefore(i - 2) && ['is', 'was', 'tha', 'hai'].includes(ks[i - 1])) || (isNeg(i + 2) && ['bol', 'bolta', 'bol raha'].includes(ks[i + 1]))));
  const negatedNo = noAt.length > 0 && !realNo;
  const first = ks.find((k) => !['ji', 'thekedar', 'bhai', 'are', 'arey', 'achha', 'accha'].includes(k)) || '';
  const fi = ks.indexOf(first);
  // an act said in the past ("मैंने पैसे दे दिए थे", "सही काटा था") defends the entry: not a yes
  const pastAt = (i) => ks.slice(i + 1, i + 4).some((k) => PAST.includes(k)) || ['die', 'diye', 'diya', 'dihal', 'kata', 'kaata', 'liya', 'lia'].includes(ks[i + 1]);
  const pastAct = (i) => (is(i, ['de', 'dedo', 'diya', 'die', 'diye', 'dihal', 'sahi', 'thik', 'liya', 'lia', 'le', 'mil', 'mila', 'mile', 'kata', 'kaata']) && pastAt(i) && !MAAN.includes(ks[i - 1]) && !is(i - 1, AGREE))
    || is(i, ['gave', 'paid', 'took', 'already']) || (is(i, ['correct', 'right', 'sahi', 'thik']) && ['was', 'tha', 'thi', 'the'].includes(ks[i - 1]));
  // "दे दिया" is the very answer to an advance request: it gives, it does not defend
  const defends = kind !== 'advance_request' && ks.some((k, i) => pastAct(i)) && !ks.some((k, i) => isNeg(i));
  const yesFirst = !defends && !is(fi, ['bilkul']) && (KW.yes.has(first) || is(fi, AGREE) || is(fi, ACT) || ['haan', 'ha', 'han', 'yes'].includes(first));
  // "मंगलवार को आया था हाँ": a yes at the very end counts like one at the start
  const yesLast = !defends && ks.length > 1 && ['haan', 'ha', 'han', 'yes', 'ji'].includes(ks[ks.length - 1]) && !isNeg(ks.length - 2);
  // "हाँ वो नहीं आया था" on a day claim: a no, whatever word came first
  // "हाँ उस दिन छुट्टी पर था" too: he was off that day
  const dayDenied = DAY_KINDS.includes(kind) && kind !== 'leave' && (ks.some((k, i) => isNeg(i) && (is(i + 1, DAY_VERBS) || is(i - 1, DAY_VERBS) || is(i + 2, DAY_VERBS))) || ks.some((k) => KW.absent.has(k)))
    || (kind === 'leave' && ks.some((k, i) => isNeg(i) && (is(i + 1, DAY_VERBS) || is(i - 1, DAY_VERBS) || is(i + 2, DAY_VERBS))));
  const halfSaid = ks.some((k, i) => KW.half.has(k) && !isNeg(i + 1) && !isNeg(i + 2) && !(ks[i + 2] === 'bhi' && isNeg(i + 3)));
  const noFirst = (is(fi, NEG) || is(fi, NO)) && !negatedNo;

  if (negAgree || defends) return { action: 'reject' };
  // a full-day claim answered "only half": that is a no
  if (kind === 'fullday' && halfSaid) return { action: 'reject' };
  // "कल दे देंगे": a promise, not an answer now
  if (kind === 'advance_request' && !ks.some((_, i) => isNeg(i)) && ks.some((k) => ['baad', 'kal', 'later', 'tomorrow', 'parson', 'agle'].includes(k))) return { action: 'ask' };
  // "उसका पैसा मत काटो" on a deduction: agrees with the worker
  if (kind === 'deduction' && ks.some((k, i) => isNeg(i) && ['kat', 'kato', 'kaato', 'katna', 'kaatna', 'cut'].includes(ks[i + 1]))) return { action: 'accept', ...give };
  // "नहीं नहीं, वो सही है", "मैं मानता हूं": an agree word nobody negated
  const plainAgree = agreeAt.length > 0 && !realNo;
  if (kind === 'attendance' && halfSaid) return { action: 'accept', half: true }; // "नहीं, आधा दिन था"
  if (dayDenied) return { action: 'reject' };
  // "हाँ, उसने एडवांस नहीं दिया था": it starts with yes, the rest tells what happened
  if ((yesFirst || yesLast || plainAgree) && !realNo) return { action: 'accept', ...give };
  if (negatedNo) return { action: 'accept', ...give };
  // "नहीं", "मत दो", "नहीं मानूंगा"
  if (noFirst || realNo || ks.some((k, i) => isNeg(i) && ['man', 'maan', 'manunga', 'manta', 'de', 'do', 'dena', 'denge', 'jodo', 'joro', 'give'].includes(ks[i + 1]))) return { action: 'reject' };
  if (kind === 'leave' && has(['jane', 'jaane', 'jae'])) return { action: 'accept' }; // "जाने दो"
  if (has(AGREE) || has(ACT)) return { action: 'accept', ...give };
  if (ks.some((_, i) => isNeg(i))) return { action: 'reject' };
  // an amount alone: for a rate it must be what the worker asked ("500 ही मिलेगा" is a no)
  if (amount && amount >= 10) return ks.includes('hi') || ks.includes('hee') ? { action: 'reject' } : { action: 'accept', ...give };
  return { action: 'ask' };
}
