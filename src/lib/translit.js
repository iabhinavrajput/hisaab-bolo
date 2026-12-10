// Devanagari -> rough Roman transliteration, plus matching keys.
// Chrome's hi-IN speech recognition returns Devanagari ("रमेश सुरेश आए"),
// while people typing use Roman Hinglish ("Ramesh Suresh aaye").
// Everything is converted to one Roman form before parsing.

const VOWELS = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};
const MATRAS = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const CONSONANTS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};
const NUKTA_MAP = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f' };
const DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
const VIRAMA = '्';
const NUKTA = '़';

export function hasDevanagari(s) {
  return /[ऀ-ॿ]/.test(s);
}

// Split a word into units: {c: consonant roman | '', v: vowel roman | 'A' (inherent) | '', tail: 'n'|'h'|''}
function units(word) {
  const chars = [...word];
  const list = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const next = chars[i + 1];
    const cur = list[list.length - 1];
    if (DIGITS[c]) { list.push({ c: DIGITS[c], v: '', tail: '', raw: true }); continue; }
    if (CONSONANTS[c] !== undefined) {
      let base = CONSONANTS[c];
      if (next === NUKTA && NUKTA_MAP[c]) { base = NUKTA_MAP[c]; i++; }
      list.push({ c: base, v: 'A', tail: '' });
      continue;
    }
    if (MATRAS[c] && cur && cur.v === 'A') { cur.v = MATRAS[c]; continue; }
    if (c === VIRAMA && cur) { cur.v = ''; continue; }
    if ((c === 'ं' || c === 'ँ') && cur) { cur.tail = 'n'; continue; }
    if (c === 'ः' && cur) { cur.tail = 'h'; continue; }
    if (VOWELS[c]) { list.push({ c: '', v: VOWELS[c], tail: '' }); continue; }
    if (c === NUKTA) continue;
    list.push({ c, v: '', tail: '', raw: true });
  }
  return list;
}

function translitWord(word) {
  const u = units(word);
  const hasVowel = (x) => x && (x.v !== '');
  // Final schwa deletion (रमेश -> ramesh); single-syllable words keep it (न -> na).
  const last = u[u.length - 1];
  if (u.length > 1 && last.c && last.v === 'A' && !last.tail) last.v = '';
  // Medial schwa deletion, right to left: V C(a) C V -> drop the a (कमला -> kamla, मंगलवार -> mangalvar).
  for (let i = u.length - 2; i >= 1; i--) {
    const x = u[i];
    if (x.c && x.v === 'A' && !x.tail && hasVowel(u[i - 1]) && u[i + 1].c && hasVowel(u[i + 1])) {
      x.v = '';
      i--; // never delete two in a row
    }
  }
  return u.map((x) => x.c + (x.v === 'A' ? 'a' : x.v) + x.tail).join('');
}

export function translit(text) {
  if (!hasDevanagari(text)) return text;
  return text.replace(/[ऀ-ॿ]+/g, (w) => translitWord(w));
}

// Light key for keywords: long vowels collapsed, so "diyaa" == "diya", "aaye" == "aye".
export function wkey(word) {
  return word
    .toLowerCase()
    .replace(/ph/g, 'f')
    .replace(/aa+/g, 'a')
    .replace(/ee+|ii+/g, 'i')
    .replace(/oo+|uu+/g, 'u');
}

// Phonetic key for names: tolerant of spelling and accent differences
// ("Pappoo" == "Pappu", "Shyam" == "Syam", "Ramesha" == "Ramesh").
export function nkey(word) {
  let s = wkey(word.normalize('NFC'));
  s = s.replace(/chh/g, 'C').replace(/ch/g, 'C');
  s = s
    .replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/jh/g, 'j')
    .replace(/th/g, 't').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/ph/g, 'f')
    .replace(/sh/g, 's').replace(/z/g, 'j').replace(/q/g, 'k').replace(/w/g, 'v')
    .replace(/x/g, 'ks').replace(/c/g, 'k').replace(/C/g, 'c')
    .replace(/[^a-z]/g, '');
  s = s.replace(/(.)\1+/g, '$1'); // pp -> p
  if (s.length > 3 && s.endsWith('a')) s = s.slice(0, -1);
  return s;
}

// A worker whose name is close to a misheard one (Chrome wrote प्रभु for पप्पू): for a
// "did you mean?" question only, never for a silent match.
export const closeName = (a, b) => {
  const ka = nkey(a), kb = nkey(b);
  if (ka.length < 3 || kb.length < 3) return false;
  const d = levenshtein(ka, kb);
  // one letter off (Sohan/Mohan), or two off with the same first sound (Prabhu/Pappu)
  // also names that differ only in vowels (Kamal/Kamla, Mohini/Mohan): ask, do not guess
  const sk = (s) => s[0] + s.slice(1).replace(/[aeiou]/g, '');
  return d <= 1 || (d === 2 && ka[0] === kb[0] && Math.min(ka.length, kb.length) >= 4) || (sk(ka) === sk(kb) && sk(ka).length >= 3);
};

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Same-sounding names: the same phonetic key, or the same consonants in the same order
// with the same first letter (कमला "kamala" = typed "Kamla"). Names that differ in a
// consonant are different people: Sohan is not Mohan, Rakesh is not Ramesh.
export function soundsLike(a, b) {
  let ka = nkey(a), kb = nkey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  // Bhojpuri "-वा" nickname: मोहनवा = Mohan, गोपलवा = Gopal
  const nick = (x) => x.length >= 4 && x.endsWith('v');
  if (nick(ka) && !nick(kb)) ka = ka.slice(0, -1);
  else if (nick(kb) && !nick(ka)) kb = kb.slice(0, -1);
  if (ka === kb) return true;
  // Only a dropped short "a" (कमला "kamala" vs typed "Kamla"): the longer one minus some a's is the shorter.
  const [long, short] = ka.length > kb.length ? [ka, kb] : [kb, ka];
  if (long.length === short.length || short.length < 3 || long[0] !== short[0]) return false;
  let j = 0;
  for (let i = 0; i < long.length; i++) {
    if (long[i] === short[j]) j++;
    else if (long[i] !== 'a') return false;
  }
  return j === short.length;
}
