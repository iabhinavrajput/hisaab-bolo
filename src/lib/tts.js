// Picks a voice for text-to-speech. An English voice given Devanagari skips the
// letters and reads only the punctuation ("question mark, question mark"), so when
// the device has no Hindi voice the text is spoken in Roman letters instead.
import { translit, hasDevanagari } from './translit.js';

const norm = (l) => String(l || '').replace('_', '-').toLowerCase();

// Device voices known to be a woman's or a man's (Chrome, Edge, macOS, Windows, Android)
const FEMALE = /female|woman|lekha|veena|kalpana|heera|neerja|swara|ananya|aditi|raveena|kajal|isha|priya|samantha|karen|moira|tessa|zira|google (हिन्दी|hindi)|google uk english female|google us english/i;
const MALE = /\bmale\b|\bman\b|rishi|hemant|ravi|prabhat|madhur|kunal|aarav|daniel|alex|fred|david|mark|google uk english male/i;
const genderOf = (v) => (MALE.test(v.name) && !/female/i.test(v.name) ? 'male' : FEMALE.test(v.name) ? 'female' : null);

export function pickVoice(list, lang, gender = null) {
  const want = norm(lang);
  const base = want.slice(0, 2);
  // the right language first, then the chosen woman/man voice, then one on the device
  const rank = (v) => (norm(v.lang) === want ? 0 : 4) + (gender && genderOf(v) !== gender ? 2 : 0) + (v.localService ? 0 : 1);
  return list.filter((v) => norm(v.lang).split('-')[0] === base).sort((a, b) => rank(a) - rank(b))[0] || null;
}

// What to actually say, in which language and with which voice.
export function speechPlan(text, lang, list, gender = null) {
  const voice = pickVoice(list, lang, gender);
  const clean = hasDevanagari(text) ? text.replace(/\s*\?+/g, '।') : text;
  if (voice || !list.length || !hasDevanagari(text)) return { text: clean, lang, voice };
  const roman = translit(clean.replace(/[।,;:!]+/g, ' , ')).replace(/\s+,/g, ',').replace(/(,\s*)+/g, ', ').replace(/,\s*$/, '').trim();
  return { text: roman, lang: 'en-IN', voice: pickVoice(list, 'en-IN', gender) };
}
