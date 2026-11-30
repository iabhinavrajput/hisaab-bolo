// Picks a voice for text-to-speech. An English voice given Devanagari skips the
// letters and reads only the punctuation ("question mark, question mark"), so when
// the device has no Hindi voice the text is spoken in Roman letters instead.
import { translit, hasDevanagari } from './translit.js';

const norm = (l) => String(l || '').replace('_', '-').toLowerCase();

export function pickVoice(list, lang) {
  const want = norm(lang);
  const base = want.slice(0, 2);
  const rank = (v) => (norm(v.lang) === want ? 0 : 2) + (v.localService ? 0 : 1);
  return list.filter((v) => norm(v.lang).split('-')[0] === base).sort((a, b) => rank(a) - rank(b))[0] || null;
}

// What to actually say, in which language and with which voice.
export function speechPlan(text, lang, list) {
  const voice = pickVoice(list, lang);
  const clean = hasDevanagari(text) ? text.replace(/\s*\?+/g, '।') : text;
  if (voice || !list.length || !hasDevanagari(text)) return { text: clean, lang, voice };
  const roman = translit(clean.replace(/[।,;:!]+/g, ' , ')).replace(/\s+,/g, ',').replace(/(,\s*)+/g, ', ').replace(/,\s*$/, '').trim();
  return { text: roman, lang: 'en-IN', voice: pickVoice(list, 'en-IN') };
}
