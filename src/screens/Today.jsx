import { useEffect, useMemo, useRef, useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import Icon, { StatusIcon } from '../components/Icon.jsx';
import { understand } from '../lib/understand.js';
import { think, toDraft, draftForAI, saidNumbers, heardPhone, phoneTried, pickedOption, unsaidMoney, niceName } from '../lib/brain.js';
import { stopSpeaking, whenQuiet } from '../lib/voice.js';
import { KW, readNumber, detectIntent, namedWorker, findDate, tokenize, parseAddWorker, parseDaily, applyCorrection, resolvePlaceholder, dropPlaceholder, isYes, isNo, parseAmount, nameLike } from '../lib/parser.js';
import { questionsFor, readbackText, rowsToSave, restOf, prettyDay } from '../lib/readback.js';
import { soundsLike, closeName } from '../lib/translit.js';
import { formatINR, attendanceOn, attEarn, weekSummary, balance } from '../lib/ledger.js';
import { api, saveBatch, currentBook } from '../lib/api.js';
import { errorText } from '../lib/i18n.js';

const nextStatus = { full: 'half', half: 'absent', absent: 'full', closed: 'full', null: 'full', undefined: 'full' };

// "एक मिनट रुको", "wait", "एक सेकंड": the speaker needs a moment. Nothing is dropped.
const WAIT = new Set(['ruko', 'rukiye', 'rukie', 'ruk', 'wait', 'minat', 'minit', 'minute', 'sekand', 'second', 'thahro', 'thahriye', 'thahrin']);
function waitOnly(text) {
  const ks = tokenize(text).map((x) => x.k);
  if (ks.length > 5 || ks.some((k) => ['nahi', 'nahin', 'mat', 'cancel', 'radd', 'let', 'late', 'der', 'ruka', 'ruki', 'tha', 'thi', 'aaya', 'aya', 'one', 'dusra'].includes(k))) return false;
  // "रुको", "wait", "एक मिनट", "एक सेकंड" (but "second one" is an answer, and "सुरेश दस मिनट लेट" an entry)
  const unit = ks.findIndex((k) => ['minat', 'minit', 'minute', 'sekand', 'second'].includes(k));
  return ks.some((k) => ['ruko', 'rukiye', 'rukie', 'ruk', 'wait', 'thahro', 'thahriye', 'thahrin'].includes(k)) || (unit > 0 && ['ek', 'do', 'a', 'just', 'bas'].includes(ks[unit - 1]));
}
const WEEKDAY_WORD = /^(som|mangal|mangar|budh|guru|bife|bihfe|shukra|sukra|shani|sanichar|ravi|itvar|etvar|atvar|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)/;

export default function Today({ ctx }) {
  const { db, t, lang, today, voice, say, listen, toast, setDb, goTab, aiEnabled, autoListen } = ctx;
  // A button tapped instead of speaking: stop listening for the spoken answer and stop talking
  const quiet = () => { voice.cancel(); stopSpeaking(); };
  // an unsaved entry survives a tab change or a reload (same day only)
  // only for the same khata and day, and only if every person in it is still in this khata
  const [parse, setParse] = useState(() => {
    try {
      const x = JSON.parse(sessionStorage.getItem('hb_draft') || 'null');
      if (!x || x.savedOn !== today || x.book !== currentBook()) return null;
      const ids = new Set(db.workers.map((w) => w.id));
      return Object.values(x.p.items || {}).every((it) => !it.workerId || ids.has(it.workerId)) ? x.p : null;
    } catch { return null; }
  });
  useEffect(() => { try { if (parse) sessionStorage.setItem('hb_draft', JSON.stringify({ p: parse, savedOn: today, book: currentBook() })); else sessionStorage.removeItem('hb_draft'); } catch { /* private mode */ } }, [parse, today]);
  const [addDraft, setAddDraft] = useState(null);
  const hadReview = useRef(false);
  useEffect(() => {
    const open = Boolean(parse || addDraft);
    if (hadReview.current && !open) voice.cancel(); // back on the home screen: the mic is off
    hadReview.current = open;
  }, [parse, addDraft]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cmd, setCmd] = useState(null); // a spoken command waiting for yes/no
  const cmdRef = useRef(null);
  cmdRef.current = cmd;
  const [lowConf, setLowConf] = useState(null);
  const [busy, setBusy] = useState(false);
  const parseRef = useRef(null);
  parseRef.current = parse;
  const addRef = useRef(null);
  addRef.current = addDraft;

  const workers = db.workers.filter((w) => !w.inactive);
  const byId = (id) => dbRef.current.workers.find((w) => w.id === id);
  const nm = (w) => (!w ? '?' : lang === 'en' ? w.name : w.nameHi || w.name);

  const questions = useMemo(() => (parse ? questionsFor(parse, db.workers, t, lang) : []), [parse, db.workers, t, lang]);

  // ---- speaking back -------------------------------------------------------
  const dbRef = useRef(db);
  dbRef.current = db;
  const promptFor = (p, d = dbRef.current) => {
    const qs = questionsFor(p, d.workers, t, lang);
    return qs.length ? qs[0].text : readbackText(p, d.workers, t, lang, today, d);
  };
  // "Failed to fetch" is said as "no internet"
  const errText = (e) => errorText(t, lang, e);
  const askAndListen = async (text) => {
    const finished = await say(text);
    if (autoListen && finished !== false) listen(onSpeech, { continuous: false });
  };

  // ---- main voice handler: the AI reads every sentence first --------------------
  // The model gets what was said and what the screen is doing, and answers with one action.
  // If it cannot be reached (no key, no internet, quota), the built-in rules below answer instead.
  async function onSpeech(text, meta = {}) {
    if (!aiEnabled) return onSpeechRules(text, meta);
    setLowConf(null);
    const p = parseRef.current;
    const state = cmdRef.current ? 'confirm' : addRef.current ? 'add' : p ? 'review' : 'home';
    const q = state === 'review' ? questionsFor(p, dbRef.current.workers, t, lang)[0] || null : null;
    const context = {
      state,
      question: q && { type: q.type, text: q.text, key: q.key, options: q.options?.map((o) => ({ id: o.id, name: o.label })), name: q.name, heard: q.heard, suggest: q.suggest || null, moneyType: q.moneyType || null },
      draft: p ? draftForAI(p, dbRef.current.workers) : null,
      newWorker: addRef.current ? { name: addRef.current.name, nameHi: addRef.current.nameHi, rate: addRef.current.rate || null, phone: addRef.current.phone || '' } : null,
      pendingCommand: cmdRef.current?.text || null,
    };
    setBusy(true);
    const a = await think('today', text, context, today);
    setBusy(false);
    if (!a?.action) return onSpeechRules(text, meta); // AI not reachable: the backup reads it
    return actOn(a, text, state, q);
  }

  const tellIt = (m) => { toast(m); return say(m); };
  const validId = (id) => dbRef.current.workers.some((w) => w.id === id && !w.inactive);
  // an amount the model gives must have been said (never one it made up)
  const saidAmount = (a, text) => { const n = Math.round(Number(a?.amount ?? a?.rate) || 0); return n > 0 && saidNumbers(text).has(n) ? n : 0; };
  const digitsSpoken = (p) => p.split('').join(' ');
  const addLine = (x) => (lang === 'en'
    ? `${x.name || '?'}, ${x.rate ? formatINR(x.rate) + ' a day' : 'rate not said'}${x.phone ? `, phone ${digitsSpoken(x.phone)}` : ''}${x.language && x.language !== 'hi' ? `, speaks ${t.langs[x.language] || x.language}` : ''}. Correct?`
    : `${x.nameHi || x.name || '?'}, ${x.rate ? x.rate + ' रुपए रोज़' : 'मज़दूरी नहीं बताई'}${x.phone ? `, फ़ोन ${digitsSpoken(x.phone)}` : ''}${x.language && x.language !== 'hi' ? `, भाषा ${t.langs[x.language] || x.language}` : ''}। सही है?`);
  const okLang = (l) => (['hi', 'en'].includes(l) ? l : '');

  // ---- any question, and many tasks in one sentence -------------------------------
  const QUESTION = ['ask', 'ask_worker', 'ask_who'];
  const DEEP_Q = /\b(last|kab|when|which|date|tarikh|tareekh|month|mahin|pichh?l|previous|since|compare|kitni baar|how often)\b|(कब|आखिरी|आख़िरी|पिछल|महीन|तारीख|कौन से दिन|किस दिन)/i;
  const okDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') && d <= today ? d : today);
  // "सबसे ज़्यादा किसका बाकी है?": the app adds it all up, the AI reads the numbers and answers in words
  async function answerQuestion(question) {
    setBusy(true);
    const r = await think('ask', question, { lang: lang === 'en' ? 'en' : 'hi' }, today);
    setBusy(false);
    return tellIt(typeof r?.answer === 'string' && r.answer.trim() ? r.answer.trim().slice(0, 600) : t.notUnderstood);
  }
  function answerOnly(s, text) {
    if (s.action === 'ask') return answerQuestion(String(s.question || text).slice(0, 300));
    if (s.action === 'ask_who') return whoCame(okDate(s.date), Boolean(s.absent));
    if (s.action === 'ask_worker' && DEEP_Q.test(text)) return answerQuestion(String(text).slice(0, 300)); // "Kamla last kab aayi?": needs the full answer, not the weekly summary
    const cands = (s.candidates || []).filter(validId);
    if (!validId(s.workerId) && cands.length > 1) return tellIt(`${t.whichOne(nm(byId(cands[0])).split(' ')[0])} ${t.fullName}`);
    return validId(s.workerId) ? aboutWorker(byId(s.workerId)) : tellIt(t.notUnderstood);
  }
  // what the app was asking before a side question, asked again
  const askAgain = (state, q) => (state === 'confirm' ? cmdRef.current?.text : state === 'add' ? (addRef.current?.rate ? addLine(addRef.current) : t.newRate(lang === 'en' ? addRef.current?.name : addRef.current?.nameHi || addRef.current?.name)) : state === 'review' && parseRef.current ? promptFor(parseRef.current) : null);
  // "Ramesh aaya, Pappu ko 500 advance, aur Suresh ka kitna baaki hai?": questions are answered first,
  // then the first task starts; the rest wait until that one is finished (saved, added or cancelled)
  const queueRef = useRef([]);
  const queueText = useRef('');
  async function runMulti(a, text, state, q) {
    const steps = (Array.isArray(a.steps) ? a.steps : []).filter((x) => x && typeof x === 'object' && typeof x.action === 'string' && x.action !== 'multi').slice(0, 6);
    if (!steps.length) return tellIt(t.notUnderstood);
    const asks = steps.filter((x) => QUESTION.includes(x.action));
    const away = ['summary', 'settle', 'all_paid', 'settle_one']; // these open another tab: last
    const acts = [...steps.filter((x) => !QUESTION.includes(x.action) && !away.includes(x.action)), ...steps.filter((x) => away.includes(x.action)).slice(0, 1)];
    for (const x of asks) await answerOnly(x, text); // eslint-disable-line no-await-in-loop
    if (!acts.length) { const again = askAgain(state, q); return again ? askAndListen(again) : undefined; }
    queueRef.current = acts.slice(1);
    queueText.current = text;
    return actOn(acts[0], text, state, q);
  }
  // the next waiting task starts once the screen is free and the app has finished speaking
  useEffect(() => {
    if (parse || addDraft || cmd || busy || !queueRef.current.length) return undefined;
    let gone = false;
    whenQuiet().then(() => setTimeout(() => {
      if (gone || parseRef.current || addRef.current || cmdRef.current || !queueRef.current.length) return;
      const next = queueRef.current.shift();
      actOn(next, queueText.current, 'home', null);
    }, 400));
    return () => { gone = true; };
  }, [parse, addDraft, cmd, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  async function actOn(a, text, state, q) {
    const A = a.action;
    if (A === 'multi') return runMulti(a, text, state, q);
    if (A === 'ask') { await answerQuestion(String(a.question || text).slice(0, 300)); const again = askAgain(state, q); return again ? askAndListen(again) : undefined; }
    if (A === 'wait') return askAndListen(t.waitOk);
    if (state === 'confirm') {
      if (A === 'yes' || (cmdRef.current.undo && A === 'undo')) return runCmd();
      if (A === 'no' || A === 'cancel') { setCmd(null); return say(t.cancelled); }
      if (A !== 'entry') return askAndListen(cmdRef.current.text);
      setCmd(null); cmdRef.current = null; // "आज सलीम आया": an entry, not an answer
      return startEntry(a, text);
    }
    if (state === 'add') return addReplyAI(a, text);
    if (state === 'review') return reviewReplyAI(a, text, q);
    if (A === 'entry') return startEntry(a, text);
    if (A === 'add_worker') {
      const r0 = saidAmount({ rate: a.rate }, text);
      const d = { name: niceName(String(a.name || '').slice(0, 40)), nameHi: String(a.nameHi || '').slice(0, 40), rate: validRate(r0) ? r0 : null, phone: heardPhone(a.phone, text), language: okLang(a.language) || 'hi', transcript: text };
      if (!d.name && !d.nameHi) return tellIt(t.notUnderstood);
      if (!d.name) d.name = d.nameHi;
      setAddDraft(d);
      if (!d.rate) return askAndListen(t.newRate(lang === 'en' ? d.name : d.nameHi || d.name));
      return askAndListen(addLine(d));
    }
    if (A === 'undo') { const c = { text: t.confirmUndo, undo: true }; setCmd(c); return askAndListen(c.text); }
    if (A === 'summary') { goTab('report', { speak: true }); return; }
    if (['settle', 'all_paid', 'settle_one'].includes(A)) { goTab('settle', text); return; }
    if (A === 'ask_who') return whoCame(/^\d{4}-\d{2}-\d{2}$/.test(a.date || '') && a.date <= today ? a.date : today, Boolean(a.absent));
    if (['ask_worker', 'set_rate', 'remove_worker'].includes(A)) {
      const cands = (a.candidates || []).filter(validId);
      if (!validId(a.workerId) && cands.length > 1) return tellIt(`${t.whichOne(nm(byId(cands[0])).split(' ')[0])} ${t.fullName}`);
      const w = validId(a.workerId) && byId(a.workerId);
      if (!w) return tellIt(t.notUnderstood);
      if (A === 'ask_worker') return aboutWorker(w);
      const rate = A === 'set_rate' ? Math.round(Number(a.rate) || 0) : 0;
      if (A === 'set_rate' && !validRate(rate)) return tellIt(t.rateRange);
      return confirmChange(A, w, rate);
    }
    return tellIt(t.notUnderstood);
  }

  function startEntry(a, text) {
    const p = toDraft(a, dbRef.current.workers, today, text);
    if (!p.understood && !p.unknown.length && !p.ambiguous.length) return tellIt(t.notUnderstood);
    if (p.future) return tellIt(t.futureEntry); // "कल सुरेश आएगा": written on the day it happens
    setParse(p);
    return askAndListen(promptFor(p));
  }

  // nothing in the draft changed that matters (who, which day, status, money)
  const sameDraft = (x, y) => {
    const pick = (d) => JSON.stringify([d.date, [...d.order].sort().map((k) => { const it = d.items[k] || {}; return [it.workerId || k, it.status || null, it.advance || 0, it.payment || 0, it.deduction || 0, it.otHours || 0, it.extra || 0]; })]);
    return pick(x) === pick(y);
  };
  async function reviewReplyAI(a, text, q) {
    const A = a.action;
    const p = parseRef.current;
    let next = p;
    if (A === 'cancel') { setParse(null); return say(t.cancelled); }
    if (A === 'ask_who') { await whoCame(/^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : p.date, Boolean(a.absent)); return askAndListen(promptFor(p)); }
    if (A === 'ask_worker' && validId(a.workerId)) { await aboutWorker(byId(a.workerId)); return askAndListen(promptFor(p)); }
    // "Yadav wala" to "which Ramesh?" must be a pick, even if the model sent it back as a whole corrected entry
    if (q?.type === 'ambiguous' && ['fix', 'entry'].includes(A)) {
      const chosen = pickedOption(q.options.map((o) => byId(o.id) || { id: o.id, name: o.label }), text);
      if (chosen) return reviewReplyAI({ action: 'pick', workerIds: [chosen] }, text, q);
    }
    // "how much advance to Suresh?" answered "three hundred", sent back as a whole entry: it is the amount
    if (q?.type === 'amount' && ['fix', 'entry'].includes(A) && parseAmount(text) >= 10 && !/\b(nahi|nahin|no|not)\b|नहीं/i.test(text)) return reviewReplyAI({ action: 'amount', amount: parseAmount(text) }, text, q);
    // "add Gopal?" answered with his wage ("paanch sau"): that is a yes, with the rate
    if (q?.type === 'unknown' && ['amount', 'rate'].includes(A) && validRate(saidAmount(a, text))) return confirmUnknown(q, text, saidAmount(a, text));
    if (A === 'fix' || (A === 'entry' && !q)) {
      next = toDraft(a, dbRef.current.workers, today, text, p);
      if (next.future) return askAndListen(t.futureEntry);
      // "teen sau" with no name: never put money on someone who was not named
      if (A === 'fix' && p && unsaidMoney(p, next, text, dbRef.current.workers, q?.key).length && sameDraft(p, next)) {
        return askAndListen(lang === 'en' ? 'Whose money? Please say it with the name.' : 'किसका पैसा? नाम के साथ बोलिए।');
      }
    } else if (q?.type === 'ambiguous') {
      const ids = (a.workerIds || (a.workerId ? [a.workerId] : [])).filter((id) => q.options.some((o) => o.id === id));
      if ((A === 'pick' || A === 'existing') && ids.length) {
        next = resolvePlaceholder(p, q.key, ids[0]);
        for (const id of ids.slice(1)) if (!next.items[id]) { next.items[id] = { ...next.items[ids[0]], key: id, workerId: id, advance: 0, payment: 0, deduction: 0 }; next.order.push(id); next.unmentioned = next.unmentioned.filter((x) => x !== id); }
      } else if (['skip', 'no'].includes(A)) next = dropPlaceholder(p, q.key);
      else return askAndListen(q.text);
    } else if (q?.type === 'unknown') {
      const id = a.workerId || a.workerIds?.[0];
      if ((A === 'existing' || A === 'pick') && validId(id)) next = resolvePlaceholder(p, q.key, id);
      else if (A === 'new_worker' || (A === 'yes' && !q.suggest)) return confirmUnknown(q, text, saidAmount(a, text));
      else if (A === 'yes' && q.suggest) next = resolvePlaceholder(p, q.key, q.suggest); // "did you mean Pappu?" yes
      else if (A === 'no' && q.suggest) { next = structuredClone(p); next.unknown.find((u) => u.key === q.key).noSuggest = true; }
      else if (A === 'no' || A === 'skip') next = dropPlaceholder(p, q.key);
      else return askAndListen(q.text);
    } else if (q?.type === 'newRate') {
      const rate = saidAmount(a, text);
      if (validRate(rate)) return addUnknown(q, rate);
      if (['no', 'skip'].includes(A)) next = dropPlaceholder(p, q.key);
      else return askAndListen(rate ? t.rateRange : q.text);
    } else if (q?.type === 'amount') {
      const amt = saidAmount(a, text);
      if (A === 'no') { next = structuredClone(p); next.items[q.key].needsAmount = null; } // "नहीं दिया": no money after all
      else if (amt >= 10) { next = structuredClone(p); next.items[q.key][q.moneyType] = amt; next.items[q.key].needsAmount = null; }
      else return askAndListen(q.text);
    } else if (A === 'yes') return doSave(p);
    else if (A === 'no') return askAndListen(lang === 'en' ? 'What should change? Please say it.' : 'क्या बदलना है? बोलिए।');
    else return askAndListen(readbackText(p, dbRef.current.workers, t, lang, today, dbRef.current));
    if (!next.order.length && !next.unknown.length && !next.ambiguous.length) { setParse(null); return say(t.cancelled); }
    setParse(next);
    return askAndListen(promptFor(next));
  }

  function addReplyAI(a, text) {
    const d = addRef.current;
    let A = a.action;
    // "yes" to "Mohan, ₹600 a day. Correct?" sometimes comes back as the same worker again: that is a yes
    const sameName = !a.name || String(a.name).toLowerCase() === String(d.name || '').toLowerCase();
    if (sameName && (A === 'new_worker' || (A === 'add_worker' && !saidAmount(a, text) && !heardPhone(a.phone, text)))) A = 'yes';
    if (A === 'cancel' || A === 'no') { setAddDraft(null); return say(t.cancelled); }
    const rate = saidAmount(a, text);
    const phone = heardPhone(a.phone, text);
    // a number was said for the phone, but it is not a 10-digit mobile number
    if (!phone && phoneTried(text)) return askAndListen(`${t.phoneBad} ${addLine(d)}`);
    if (A === 'add_worker' && a.name && d.name && String(a.name).toLowerCase() !== d.name.toLowerCase()) {
      const n = { name: niceName(String(a.name).slice(0, 40)), nameHi: String(a.nameHi || '').slice(0, 40), rate: validRate(rate) ? rate : null, phone, language: okLang(a.language) || 'hi', transcript: text };
      setAddDraft(n);
      const left = t.notAddedYet(lang === 'en' ? d.name : d.nameHi || d.name) + ' ';
      return askAndListen(left + (n.rate ? addLine(n) : t.newRate(lang === 'en' ? n.name : n.nameHi || n.name)));
    }
    if (rate && !validRate(rate)) return askAndListen(t.rateRange);
    // "नाम राजेश है", "मज़दूरी 600", "नंबर 98765 43210", "he speaks English": that field changes
    const edit = A === 'worker_edit' ? a : {};
    const newName = edit.name ? niceName(String(edit.name).slice(0, 40)) : '';
    const changes = {
      ...(rate ? { rate } : {}),
      ...(phone ? { phone } : {}),
      ...(newName ? { name: newName, nameHi: String(edit.nameHi || '').slice(0, 40) } : edit.nameHi ? { nameHi: String(edit.nameHi).slice(0, 40) } : {}),
      ...(okLang(edit.language) ? { language: edit.language } : {}),
    };
    if (Object.keys(changes).length || ['worker_edit', 'amount', 'add_worker'].includes(A)) {
      const n = { ...d, ...changes };
      setAddDraft(n);
      if (A === 'yes' && n.rate) return doAddWorker(n); // "haan, 600 roz": add him
      return askAndListen(n.rate ? addLine(n) : t.newRate(lang === 'en' ? n.name : n.nameHi || n.name));
    }
    if (A === 'yes') return d.rate ? doAddWorker(d) : askAndListen(t.newRate(lang === 'en' ? d.name : d.nameHi || d.name));
    return askAndListen(d.rate ? addLine(d) : t.newRate(lang === 'en' ? d.name : d.nameHi || d.name));
  }

  // ---- the backup: the built-in rules, used when the AI cannot be reached ----------
  async function onSpeechRules(text, meta = {}) {
    const workers = dbRef.current.workers.filter((w) => !w.inactive); // the list as it is now (a worker may have just been added)
    // A low "confidence" is not a reason to drop it: everything is read back before saving.
    setLowConf(null);
    if (waitOnly(text)) return askAndListen(t.waitOk); // "एक मिनट रुको": keep everything, listen again
    if (cmdRef.current) {
      // "मत हटाओ" is a no, even though it has the undo word
      if (isNo(text)) { setCmd(null); return say(t.cancelled); }
      if (isYes(text) || (cmdRef.current.undo && detectIntent(tokenize(text), { screen: 'today', workers }) === 'undo')) return runCmd();
      const entry = parseDaily(text, workers, { today });
      if (!entry.order.some((k) => entry.items[k].workerId && (entry.items[k].status || entry.items[k].advance || entry.items[k].payment))) return askAndListen(cmdRef.current.text);
      setCmd(null); cmdRef.current = null; // "आज सलीम आया": an entry, not an answer
    }
    if (addRef.current) return onAddReply(text);
    if (parseRef.current) return onReviewReply(text);
    const intent = detectIntent(tokenize(text), { screen: 'today', workers });
    if (['ask_worker', 'ask_who', 'set_rate', 'remove_worker'].includes(intent)) return onCommand(intent, text);
    if (intent === 'add_worker') {
      const d = parseAddWorker(text);
      setAddDraft({ ...d, language: 'hi', transcript: text });
      if (d.name && !d.rate) return askAndListen(t.newRate(lang === 'en' ? d.name : d.nameHi || d.name)); // "रमेश यादव को जोड़ो"
      const line = lang === 'en'
        ? `${d.name || '?'}, ${d.rate ? formatINR(d.rate) + ' a day' : 'rate not said'}. Correct?`
        : `${d.nameHi || d.name || '?'}, ${d.rate ? d.rate + ' रुपए रोज़' : 'मज़दूरी नहीं बताई'}। सही है?`;
      return askAndListen(line);
    }
    if (intent === 'undo') { const c = { text: t.confirmUndo, undo: true }; setCmd(c); return askAndListen(c.text); } // never removes without a yes
    if (intent === 'summary') { goTab('report', { speak: true }); return; } // the picture, said aloud
    if (intent === 'settlement' || intent === 'all_paid' || intent === 'settle_one') {
      goTab('settle', text); // the Settle screen answers it (a total, or a yes/no before paying)
      return;
    }
    setBusy(true);
    const p = await understand(text, workers, { today, aiEnabled });
    setBusy(false);
    if (!p.understood) { toast(t.notUnderstood); say(t.notUnderstood); return; }
    // "कल सुरेश आएगा": attendance and money are written on the day they happen
    if (p.future) { toast(t.futureEntry); say(t.futureEntry); return; }
    // "बाकी सब आए" later in the day: people already written for that day keep their record (and are not read back)
    for (const k of [...p.order]) {
      const it = p.items[k];
      if (!it.viaAll || it.ownStatus || it.status === 'half' || !db.attendance.some((a) => a.workerId === it.workerId && a.date === p.date)) continue;
      if (!it.advance && !it.payment && !it.deduction) { delete p.items[k]; p.order = p.order.filter((x) => x !== k); }
      else it.status = null; // "सब आए, पप्पू को 500": only his money is new
    }
    setParse(p);
    askAndListen(promptFor(p));
  }

  // "तीन सौ नहीं चार सौ" or "नहीं, एडवांस नहीं दिया" without a name: fine when only one
  // person has money in this entry, so it is clear whose amount is meant.
  function moneyOnlyCorrection(p, text, corr) {
    if (corr.order.length) return null;
    const fields = ['advance', 'payment', 'deduction'];
    const toks = tokenize(text);
    const typeOf = (k) => (KW.advance.has(k) ? 'advance' : KW.payment.has(k) ? 'payment' : KW.deduct.has(k) ? 'deduction' : null);
    // "एडवांस नहीं पेमेंट था": the same money, another kind
    const types = toks.map((x) => typeOf(x.k)).filter(Boolean);
    if (types.length === 2 && types[0] !== types[1] && toks.some((x) => KW.neg.has(x.k))) {
      const from = types[0], to = types[1];
      const keys = p.order.filter((k) => p.items[k][from]);
      if (keys.length === 1) { const next = structuredClone(p); next.items[keys[0]][to] += next.items[keys[0]][from]; next.items[keys[0]][from] = 0; return next; }
    }
    // "200 नहीं 250": change the amount that was 200
    const nums = []; for (let i = 0; i < toks.length; i++) { const n = readNumber(toks, i); if (n && n.value > 0) { nums.push({ v: n.value, end: n.end }); i = n.end - 1; } }
    if (nums.length === 2 && toks[nums[0].end] && KW.neg.has(toks[nums[0].end].k)) {
      const [oldV, newV] = toks[nums[0].end].k === 'not' ? [nums[1].v, nums[0].v] : [nums[0].v, nums[1].v];
      const hits = []; for (const k of p.order) for (const f of fields) if (p.items[k][f] === oldV) hits.push([k, f]);
      if (hits.length === 1) { const next = structuredClone(p); next.items[hits[0][0]][hits[0][1]] = newV; return next; }
    }
    const withMoney = p.order.filter((k) => fields.some((f) => p.items[k][f]));
    if (withMoney.length !== 1) return null;
    const it = p.items[withMoney[0]];
    const field = ['advance', 'payment', 'deduction'].find((f) => it[f]);
    const amt = corr.warnings.filter((w) => w.code === 'amount_no_name').map((w) => w.amount).pop();
    
    const next = structuredClone(p);
    if (amt) { next.items[withMoney[0]][field] = amt; return next; }
    const negSaid = toks.some((tk) => KW.neg.has(tk.k) || tk.k === 'no');
    // "नहीं, वो पेमेंट था" on an advance: the same money, the kind said now
    if (negSaid && types.length === 1 && types[0] !== field) { next.items[withMoney[0]][types[0]] += it[field]; next.items[withMoney[0]][field] = 0; return next; }
    // "एडवांस नहीं दिया", "no advance": no money after all
    if (negSaid && types.length === 1) { next.items[withMoney[0]][field] = 0; return next; }
    return null;
  }

  // Questions and commands about a worker. Changes always ask for a yes first.
  function whoCame(day, away) {
    const att = dbRef.current.attendance.filter((a) => a.date === day);
    if (!att.length) return tellIt(t.noAtt);
    const names = att.filter((a) => (away ? a.status === 'absent' : ['full', 'half'].includes(a.status))).map((a) => byId(a.workerId)).filter(Boolean).map(nm);
    const dayWord = day === today ? (lang === 'en' ? 'today' : 'आज') : prettyDay(day, today, lang).replace(/ को$/, '');
    return tellIt(away ? t.notCame(names, dayWord) : t.came(names, dayWord));
  }
  function aboutWorker(w) {
    const s = weekSummary(dbRef.current, w, today);
    return tellIt(t.workerSays(nm(w), s.days, formatINR(s.advance), formatINR(Math.max(0, s.balance))));
  }
  function confirmChange(intent, w, rate) {
    const due = balance(db, w);
    const c = intent === 'set_rate'
      ? { text: t.confirmRate(nm(w), formatINR(rate)), id: w.id, patch: { rate } }
      : { text: t.confirmRemove(nm(w), due > 0 ? formatINR(due) : ''), id: w.id, patch: { inactive: true } };
    setCmd(c);
    return askAndListen(c.text);
  }

  function onCommand(intent, text) {
    const workers = dbRef.current.workers.filter((w) => !w.inactive); // the list as it is now (a worker may have just been added)
    const tell = tellIt;
    if (intent === 'ask_who') {
      const day = findDate(tokenize(text), today, { workers }) || today;
      return whoCame(day, tokenize(text).some((x) => KW.neg.has(x.k) || KW.absent.has(x.k) || x.k === 'no'));
    }
    const who = namedWorker(tokenize(text), workers);
    if (who?.ambiguous) return tell(`${t.whichOne(who.heard)} ${t.fullName}`);
    const w = who && byId(who.workerId);
    if (!w) {
      const nameTok = tokenize(text).find((x, i, a) => nameLike(x) && ['ka', 'ki', 'ke', 'ko', 's'].includes(a[i + 1]?.k));
      return tell(nameTok ? t.nameNotInList(nameTok.orig) : t.notUnderstood);
    }
    if (intent === 'ask_worker') return aboutWorker(w);
    let rate = parseAmount(text);
    // "दिहाड़ी 50 रुपये बढ़ा दो" / "50 कम कर दो": a change, not the new rate
    const rks = tokenize(text).map((x) => x.k);
    if (rate && rate < 300 && rks.some((k) => ['badha', 'barha', 'badhao', 'barhao', 'badhado', 'increase', 'raise', 'jyada', 'zyada'].includes(k))) rate = (w.rate || 0) + rate;
    else if (rate && rate < 300 && rks.some((k) => ['ghata', 'ghatao', 'ghatado', 'decrease', 'reduce'].includes(k) || (k === 'kam' && rks.includes('kar')))) rate = (w.rate || 0) - rate;
    return confirmChange(intent, w, rate);
  }

  async function runCmd() {
    const c = cmdRef.current;
    setCmd(null);
    if (c.undo) return doUndo();
    try {
      const r = await api('PATCH', `/api/workers/${c.id}`, c.patch);
      setDb(r.state); toast(t.doneCmd); say(t.doneCmd);
    } catch (e) { const m = errText(e); toast(m); say(m); }
  }

  async function onReviewReply(text) {
    const workers = dbRef.current.workers.filter((w) => !w.inactive); // the list as it is now (a worker may have just been added)
    const p = parseRef.current;
    const qs = questionsFor(p, dbRef.current.workers, t, lang);
    const q = qs[0];
    let next = p;
    if (q?.type === 'ambiguous') {
      const toks = tokenize(text);
      // a surname followed by "नहीं" (maybe after "वाला") is the one NOT meant: "यादव नहीं कुमार", "कुमार वाला, यादव नहीं"
      const negAfter = (i) => [toks[i + 1], toks[i + 2]].some((x, j) => x && (KW.neg.has(x.k) || x.k === 'not') && (j === 0 || ['wala', 'vala', 'wali', 'vali', 'one'].includes(toks[i + 1].k)));
      const hits = (o) => { const w = byId(o.id); const parts = w.name.split(' ').slice(1); return toks.map((tk, i) => (parts.some((pp) => soundsLike(tk.roman, pp) || closeName(tk.roman, pp)) ? i : -1)).filter((i) => i >= 0); };
      const notMeant = q.options.filter((o) => hits(o).length && hits(o).every(negAfter));
      const said = (o) => hits(o).some((i) => !negAfter(i)) || (notMeant.length === 1 && q.options.length === 2 && notMeant[0] !== o);
      const ord = (words) => toks.some((tk) => words.includes(tk.k)) || words.some((w) => text.includes(w));
      const pick = q.options.find(said)
        || (ord(['pehla', 'pahla', 'pehle', 'pahle', 'pahli', 'pehli', 'pahila', 'pahilka', 'pahilaka', 'pahlka', 'first', 'ek number', 'एक नंबर']) ? q.options[0] : null)
        || (ord(['dusra', 'doosra', 'second', 'dusre', 'dusraka', 'dusarka', 'dusrka', 'dosar', 'dusar', 'do number', 'दो नंबर']) ? q.options[1] : null);
      if (!pick && toks.some((tk) => ['donon', 'dono', 'both'].includes(tk.k))) {
        // "दोनों": both came
        next = resolvePlaceholder(p, q.key, q.options[0].id);
        for (const o of q.options.slice(1)) if (!next.items[o.id]) { next.items[o.id] = { ...next.items[q.options[0].id], key: o.id, workerId: o.id, advance: 0, payment: 0, deduction: 0 }; next.order.push(o.id); next.unmentioned = next.unmentioned.filter((x) => x !== o.id); }
      } else if (!pick && (/पता नहीं|not sure|don'?t know|maloom nahi|मालूम नहीं|पता ना/i.test(text))) {
        return askAndListen(`${q.text} ${lang === 'en' ? 'Or say skip.' : 'या बोलिए छोड़ दो।'}`);
      } else if (!pick && isNo(text)) next = dropPlaceholder(p, q.key); // "रहने दो", "छोड़ दो"
      else if (!pick) return askAndListen(q.text);
      else next = resolvePlaceholder(p, q.key, pick.id);
    } else if (q?.type === 'unknown' && namedWorker(tokenize(text), workers)?.workerId) {
      // "नहीं, वो सुरेश था", "पप्पू ही था", "वही पप्पू": the name said in the answer is the person
      next = resolvePlaceholder(p, q.key, namedWorker(tokenize(text), workers).workerId);
    } else if (q?.type === 'unknown') {
      // "जोड़ो" / "जोड़ दो" / "add" alone means yes, add this person (ड़ is written "r": jodo = "joro")
      const uks = tokenize(text).map((tk) => tk.k);
      const addWord = uks.some((k) => ['jodo', 'jod', 'joro', 'jor', 'joriye', 'jodiye', 'jorie', 'add'].includes(k));
      // "मत जोड़ो", "नहीं जोड़ो मत", "don't add", "गलती से बोला": drop the name
      if ((addWord && uks.some((k) => ['mat', 'dont', 'not', 'nahi', 'nahin', 'na'].includes(k))) || uks.some((k) => ['galti', 'galati', 'mistake'].includes(k))) { next = dropPlaceholder(p, q.key); setParse(next); return askAndListen(promptFor(next)); }
      const wantsNew = addWord || uks.some((k) => ['naya', 'nayaa', 'nayka', 'new', 'dusra', 'doosra', 'alag', 'another', 'different'].includes(k)) || (uks.length === 1 && ['nai', 'nayi', 'naee'].includes(uks[0]));
      if (wantsNew) return confirmUnknown(q, text); // also "नहीं, नया है", "नहीं ये दूसरा है"
      if (q.suggest && isYes(text)) next = resolvePlaceholder(p, q.key, q.suggest); // "did you mean Pappu?" yes
      else if (isYes(text)) return confirmUnknown(q, text);
      else if (q.suggest && isNo(text)) { next = structuredClone(p); next.unknown.find((u) => u.key === q.key).noSuggest = true; }
      else if (isNo(text)) next = dropPlaceholder(p, q.key);
      else return askAndListen(q.text);
    } else if (q?.type === 'newRate') {
      const rate = parseAmount(text);
      if (validRate(rate)) return addUnknown(q, rate);
      if (isNo(text)) next = dropPlaceholder(p, q.key);
      else return askAndListen(rate ? t.rateRange : q.text);
    } else if (q?.type === 'amount') {
      const amt = parseAmount(text);
      if (!amt && isNo(text)) { // "नहीं दिया": no money after all
        next = structuredClone(p);
        next.items[q.key].needsAmount = null;
        setParse(next);
        return askAndListen(promptFor(next));
      }
      if (!amt || amt < 10) return askAndListen(q.text);
      next = structuredClone(p);
      next.items[q.key][q.moneyType] = amt;
      next.items[q.key].needsAmount = null;
    } else {
      const toks = tokenize(text);
      // "नहीं, कल का है" / "हाँ कल का है" / "no, it was yesterday": change the day (and any correction said with it)
      let saidDay = toks.some((x) => x.k === 'bhi') ? null : findDate(toks, today, { workers });
      // "सोमवार को ..." said on a Monday means today, not a week back
      if (saidDay && saidDay !== today) { const back = (new Date(today) - new Date(saidDay)) / 864e5; if (back === 7 && toks.some((x) => WEEKDAY_WORD.test(x.k))) saidDay = today; }
      if (saidDay && saidDay !== p.date) {
        next = structuredClone(p);
        next.date = saidDay;
        const also = parseDaily(text, workers, { today: saidDay });
        if (also.order.length) next = { ...applyCorrection(next, also), date: saidDay };
        setParse(next);
        return askAndListen(promptFor(next));
      }
      const asked = detectIntent(toks, { screen: 'today', workers });
      if (['ask_worker', 'ask_who'].includes(asked)) { await onCommand(asked, text); return askAndListen(promptFor(p)); }
      const changeWords = toks.some((x) => KW.present.has(x.k) || KW.absent.has(x.k) || KW.half.has(x.k) || KW.full.has(x.k) || KW.neg.has(x.k) || KW.advance.has(x.k) || KW.payment.has(x.k));
      if (isYes(text) && !parseAmount(text) && (!parseDaily(text, workers, { today: p.date }).order.length || !changeWords)) return doSave(p);
      // "पप्पू को हटा दो", "पप्पू को छोड़ दो": take him out of this entry; "सुरेश का एडवांस कैंसल करो": that money only
      const who = namedWorker(toks, workers);
      const dropWord = toks.some((x, i) => ['hata', 'hatao', 'hatado', 'cancel', 'kainsal', 'kainsil', 'radd', 'mita', 'mitao', 'remove'].includes(x.k) || (['chhod', 'chhor'].includes(x.k) && ['do', 'de', 'dijiye'].includes(toks[i + 1]?.k)));
      if (who?.workerId && dropWord && p.items[who.workerId]) {
        next = structuredClone(p);
        const kind = toks.map((x) => (KW.advance.has(x.k) ? 'advance' : KW.payment.has(x.k) ? 'payment' : KW.deduct.has(x.k) ? 'deduction' : null)).find(Boolean);
        if (kind) { next.items[who.workerId][kind] = 0; next.items[who.workerId].needsAmount = null; }
        else { delete next.items[who.workerId]; next.order = next.order.filter((k) => k !== who.workerId); next.unmentioned = [...next.unmentioned, who.workerId]; }
        setParse(next);
        return askAndListen(promptFor(next));
      }
      // "रद्द करो", "कैंसल करो", "cancel it": drop this entry, nothing saved
      const letGo = toks.some((x, i) => ['rahne', 'rehne', 'rahe', 'chhod', 'chhor', 'jane', 'jae'].includes(x.k) && ['do', 'dijiye', 'de', 'yar', 'yaar', 'd', 'da', 'di', 'din'].includes(toks[i + 1]?.k));
      if ((letGo || toks.some((x) => ['radd', 'rad', 'cancel', 'kainsal', 'kainsil', 'kensal'].includes(x.k))) && !namedWorker(toks, workers)) { setParse(null); return say(t.cancelled); }
      const lost = p.warnings.find((x) => x.code === 'amount_no_name');
      const whom = lost && namedWorker(toks, workers);
      if (whom?.workerId && !toks.some((x) => KW.present.has(x.k) || KW.absent.has(x.k) || KW.half.has(x.k) || KW.neg.has(x.k))) {
        next = structuredClone(p);
        if (!next.items[whom.workerId]) { next.items[whom.workerId] = { key: whom.workerId, workerId: whom.workerId, status: null, advance: 0, payment: 0, deduction: 0 }; next.order.push(whom.workerId); next.unmentioned = next.unmentioned.filter((x) => x !== whom.workerId); }
        next.items[whom.workerId][lost.type || 'advance'] += lost.amount;
        next.warnings = next.warnings.filter((x) => x !== next.warnings.find((y) => y.code === 'amount_no_name'));
        setParse(next);
        return askAndListen(promptFor(next));
      }
      const corr = parseDaily(text, workers, { today: p.date });
      // "सुरेश को 400 दिया था" on a payment: the same kind of money, now 400
      for (const k of corr.order) {
        const c = corr.items[k], old = p.items[k];
        if (!c.workerId || !old || !c.guessedType) continue;
        const had = ['advance', 'payment', 'deduction'].filter((f) => old[f]);
        const said = ['advance', 'payment', 'deduction'].filter((f) => c[f]);
        if (had.length === 1 && said.length === 1 && had[0] !== said[0]) { c[had[0]] = c[said[0]]; c[said[0]] = 0; }
      }
      const money = moneyOnlyCorrection(p, text, corr);
      if (money) next = money;
      else if (corr.order.length) {
        next = applyCorrection(p, corr);
        // "पप्पू नहीं मोहन आया": Pappu was a slip, take him out
        for (let i = 0; i < toks.length - 2; i++) {
          const a = namedWorker(toks.slice(i, i + 1), workers);
          let j = i + 1; while (toks[j] && (KW.neg.has(toks[j].k) || ['are', 'matlab', 'sori'].includes(toks[j].k))) j++;
          const b = j > i + 1 && toks[j] && namedWorker(toks.slice(j, j + 2), workers);
          if (a?.workerId && b?.workerId && a.workerId !== b.workerId && next.items[a.workerId] && !corr.items[a.workerId]?.status) {
            delete next.items[a.workerId]; next.order = next.order.filter((k) => k !== a.workerId); next.unmentioned = [...new Set([...next.unmentioned, a.workerId])];
          }
        }
        // "भुगतान था, एडवांस नहीं": that kind is wiped for the person named
        const negKind = toks.map((x, i) => ((KW.advance.has(x.k) || KW.payment.has(x.k)) && toks[i + 1] && (KW.neg.has(toks[i + 1].k) || toks[i + 1].k === 'not') ? (KW.advance.has(x.k) ? 'advance' : 'payment') : null)).find(Boolean);
        if (negKind && who?.workerId && next.items[who.workerId] && (['advance', 'payment'].some((f) => f !== negKind && next.items[who.workerId][f]) || !parseAmount(text))) { next.items[who.workerId][negKind] = 0; next.items[who.workerId].needsAmount = null; }
      }
      else if (isNo(text)) return askAndListen(lang === 'en' ? 'What should change? Please say it.' : 'क्या बदलना है? बोलिए।');
      else return askAndListen(readbackText(p, dbRef.current.workers, t, lang, today, dbRef.current));
    }
    if (!next.order.length && !next.unknown.length && !next.ambiguous.length) { setParse(null); return say(t.cancelled); }
    setParse(next);
    askAndListen(promptFor(next));
  }

  function onAddReply(text) {
    const workers = dbRef.current.workers.filter((w) => !w.inactive); // the list as it is now (a worker may have just been added)
    const d = addRef.current;
    const toks = tokenize(text);
    const line = addLine;
    if (phoneTried(text)) return askAndListen(`${t.phoneBad} ${line(d)}`);
    // "वो अंग्रेज़ी बोलता है" / "he speaks Hindi": the language of his messages
    const langWord = toks.find((x) => ['english', 'angrezi', 'angreji', 'inglish', 'hindi'].includes(x.k));
    if (langWord && !parseAmount(text)) { const n = { ...d, language: langWord.k === 'hindi' ? 'hi' : 'en' }; setAddDraft(n); return askAndListen(line(n)); }
    // "600 कर दो", "हाँ पर रेट 600 है": the wage changes
    const rate = parseAmount(text);
    // "नहीं, नाम राजेश है" / "name is Rajesh": the name changes
    const ni = toks.findIndex((x) => ['nam', 'naam', 'name'].includes(x.k));
    const nameToks = [];
    if (ni >= 0) for (let x = ni + 1; x < toks.length; x++) { const k = toks[x].k; if (k === ',' || readNumber(toks, x) || ['roz', 'roj', 'rupaye', 'rupees', 'phon', 'fon', 'phone', 'mobile', 'number'].includes(k)) break; if (!['hai', 'is', 'h', 'ba', 'ka', 'ki'].includes(k)) nameToks.push(toks[x]); }
    const fresh0 = parseAddWorker(text);
    if (fresh0.phone && !d.phone) { const n = { ...d, phone: fresh0.phone }; setAddDraft(n); if (isYes(text) && !validRate(rate) && !nameToks.length) return doAddWorker(n); if (!validRate(rate) && !nameToks.length) return askAndListen(line(n)); d.phone = fresh0.phone; }
    if (validRate(rate) || nameToks.length) {
      const n = { ...d, ...(validRate(rate) ? { rate } : {}), ...(nameToks.length ? { name: nameToks.map((x) => x.roman.charAt(0).toUpperCase() + x.roman.slice(1)).join(' '), nameHi: /[\u0900-\u097F]/.test(nameToks[0].orig) ? nameToks.map((x) => x.orig).join(' ') : '' } : {}) };
      setAddDraft(n);
      return askAndListen(line(n));
    }
    // "रमेश कुमार को जोड़ो" while another add waits: that is a new add
    const fresh1 = parseAddWorker(text);
    if (fresh1.name && fresh1.name !== d.name && detectIntent(toks, { screen: 'today', workers }) === 'add_worker') {
      const n = { ...fresh1, language: 'hi', transcript: text };
      setAddDraft(n);
      const left = d.name ? t.notAddedYet(lang === 'en' ? d.name : d.nameHi || d.name) + ' ' : '';
      return askAndListen(left + (n.rate ? line(n) : t.newRate(lang === 'en' ? n.name : n.nameHi || n.name)));
    }
    if (!d.rate && (isYes(text) || toks.some((x) => ['jodo', 'jod', 'joro', 'jor', 'add'].includes(x.k)))) return askAndListen(t.newRate(lang === 'en' ? d.name : d.nameHi || d.name));
    // "हाँ", "जोड़ दो", "add him"
    if (isYes(text) || (toks.some((x) => ['jodo', 'jod', 'joro', 'jor', 'joriye', 'jodiye', 'add'].includes(x.k)) && !isNo(text))) return doAddWorker(d);
    if (isNo(text)) { setAddDraft(null); say(t.cancelled); return; }
    const fresh = parseAddWorker(text);
    if (fresh.phone) { const n = { ...d, phone: fresh.phone }; setAddDraft(n); return askAndListen(line(n)); }
    askAndListen(line(d));
  }

  // ---- actions -----------------------------------------------------------------
  // "Haan" to a new name: someone who left and came back keeps his account;
  // anyone else is added only after the thekedar says the daily wage. Never a guess.
  const validRate = (r) => r >= 50 && r <= 10000;
  const formerWorker = (q) => dbRef.current.workers.find((w) => w.inactive && soundsLike(w.name.split(' ')[0], q.name));
  function confirmUnknown(q, text = '', aiRate = 0) {
    if (formerWorker(q)) return addUnknown(q);
    const said = aiRate || parseAmount(text); // "haan, 600 roz"
    if (validRate(said)) return addUnknown(q, said);
    const n = structuredClone(parseRef.current);
    const u = n.unknown.find((x) => x.key === q.key);
    if (u) u.askRate = true;
    setParse(n);
    return askAndListen(promptFor(n));
  }

  async function addUnknown(q, rate) {
    try {
      const old = formerWorker(q);
      if (old) {
        const back = await api('PATCH', `/api/workers/${old.id}`, { inactive: false });
        setDb(back.state);
        dbRef.current = back.state;
        const n = resolvePlaceholder(parseRef.current, q.key, old.id);
        setParse(n);
        return askAndListen(promptFor(n, back.state));
      }
      if (!validRate(rate)) return askAndListen(t.newRate(lang === 'en' ? q.name : q.heard));
      const r = await api('POST', '/api/workers', { name: q.name, nameHi: /[ऀ-ॿ]/.test(q.heard) ? q.heard : '', rate });
      setDb(r.state);
      dbRef.current = r.state;
      const next = resolvePlaceholder(parseRef.current, q.key, r.worker.id);
      setParse(next);
      toast(t.addedAt(lang === 'en' ? q.name : q.heard, formatINR(rate)));
      askAndListen(promptFor(next, r.state));
    } catch (e) { const m = errText(e); toast(m); askAndListen(m); }
  }

  async function doAddWorker(d) {
    const workers = dbRef.current.workers.filter((w) => !w.inactive); // the list as it is now (a worker may have just been added)
    if (!d?.name || !d.rate) { askAndListen(lang === 'en' ? 'Please say name and daily rate.' : 'नाम और रोज़ की मज़दूरी बोलिए।'); return; }
    // a second रमेश without a surname could never be told apart by voice
    const first = (x) => x.split(' ')[0].toLowerCase();
    if (workers.some((w) => (w.name.toLowerCase() === d.name.toLowerCase()) || (first(w.name) === first(d.name) && (d.name.split(' ').length < 2 || w.name.split(' ').length < 2)))) {
      return askAndListen(t.sameName(lang === 'en' ? d.name.split(' ')[0] : (d.nameHi || d.name).split(' ')[0]));
    }
    try {
      const r = await api('POST', '/api/workers', { name: d.name, nameHi: d.nameHi, rate: d.rate, phone: d.phone, language: d.language || 'hi' });
      setDb(r.state);
      setAddDraft(null);
      const msg = lang === 'en' ? `${d.name} added.` : `${d.nameHi || d.name} जुड़ गए।`;
      toast(msg); say(msg);
    } catch (e) { const m = errText(e); toast(m); say(m); }
  }

  async function doSave(p) {
    const qs = questionsFor(p, dbRef.current.workers, t, lang);
    if (qs.length) return askAndListen(qs[0].text);
    const rows = rowsToSave(p, dbRef.current);
    if (!rows.length) { setParse(null); toast(t.nothingToSave); say(t.nothingToSave); return; }
    setBusy(true);
    try {
      // one id per entry: a second "हाँ" after a timeout never saves it twice
      if (!p.requestId) { p.requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; setParse({ ...p }); }
      const r = await saveBatch({ date: p.date, today, transcript: p.text, items: rows, requestId: p.requestId });
      if (r.queued) { toast(t.queued); say(t.queued); }
      else { setDb(r.state); const m = db.settings?.autoMessages === false ? t.savedNoMsg : t.saved; toast(m); say(m); }
      setParse(null);
    } catch (e) { const m = e.status >= 500 ? t.saveFailed : errText(e); toast(m); say(m); }
    setBusy(false);
  }

  async function doUndo() {
    try {
      const r = await api('POST', '/api/undo');
      setDb(r.state); toast(t.undone); say(t.undone);
    } catch (e) { const m = e.status === 404 ? t.nothingToUndo : errText(e); toast(m); say(m); }
  }

  // ---- manual edits on the review cards -------------------------------------
  const edit = (fn) => setParse((p) => { const n = structuredClone(p); fn(n); return n; });
  const cycle = (key) => edit((n) => { const it = n.items[key]; it.status = nextStatus[it.status]; if (it.status !== 'full') { it.extra = 0; it.otHours = 0; } });
  const setMoney = (key, type, v) => edit((n) => { n.items[key][type] = Math.max(0, Math.round(Number(v) || 0)); if (n.items[key][type]) n.items[key].needsAmount = null; });
  const includeUnmentioned = (id) => edit((n) => {
    n.unmentioned = n.unmentioned.filter((x) => x !== id);
    n.items[id] = { key: id, workerId: id, status: 'full', advance: 0, payment: 0, needsAmount: null };
    n.order.push(id);
  });

  // ---- today's summary -------------------------------------------------------
  const todayAtt = db.attendance.filter((a) => a.date === today);
  const presentN = todayAtt.filter((a) => a.status === 'full').length;
  const halfN = todayAtt.filter((a) => a.status === 'half').length;
  const absentN = todayAtt.filter((a) => a.status === 'absent').length;
  const wages = todayAtt.reduce((s, a) => { const w = byId(a.workerId); return s + (w ? attEarn(a, w) : 0); }, 0);
  const advToday = db.money.filter((m) => m.date === today && m.type === 'advance').reduce((s, m) => s + m.amount, 0);

  const startListening = () => listen(onSpeech, { continuous: !parse && !addDraft && !cmd });
  const rest = parse ? restOf(parse, db) : { status: null, ids: [] };

  // Arriving from "Add by voice" on the Workers tab: start listening straight away.
  useEffect(() => {
    if (ctx.pending?.listen) { ctx.clearPending(); startListening(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="screen">
      {cmd && (
        <section className="question">
          <p>{cmd.text}</p>
          <div className="row"><button className="btn primary" onClick={runCmd}><Icon name="check" /> {lang === 'en' ? 'Yes' : 'हाँ'}</button><button className="btn ghost" onClick={() => setCmd(null)}>{t.cancel}</button></div>
        </section>
      )}
      {!parse && !addDraft && (
        <>
          <section className="summary">
            <h2>{t.todaySummary}</h2>
            <div className="stats">
              <div className="stat good"><b>{presentN}</b><span>{t.present}</span></div>
              <div className="stat warn"><b>{halfN}</b><span>{t.half}</span></div>
              <div className="stat bad"><b>{absentN}</b><span>{t.absent}</span></div>
              <div className="stat"><b>{formatINR(wages)}</b><span>{t.wagesToday}</span></div>
              <div className="stat"><b>{formatINR(advToday)}</b><span>{t.advancesToday}</span></div>
            </div>
          </section>
          {!workers.length && <div className="question"><p>{t.start.empty}</p></div>}
          <MicButton voice={voice} t={t} label={t.micIdle} hint={t.micHint} onStart={startListening} onText={(x) => onSpeech(x)} busy={busy} />
          {lowConf && <LowConf t={t} lowConf={lowConf} onUse={() => { const x = lowConf.text; setLowConf(null); onSpeech(x, {}); }} onRetry={() => { setLowConf(null); startListening(); }} />}
          <section className="examples">
            <h3>{t.examplesTitle}</h3>
            {t.examples.map((ex) => <button key={ex} className="chip" onClick={() => onSpeech(ex)}>{ex}</button>)}
          </section>
          <div className="row center"><button className="btn ghost" onClick={doUndo}><Icon name="undo" /> {t.undo}</button></div>
        </>
      )}

      {addDraft && (
        <section className="review">
          <h2>{t.addWorker}</h2>
          <p className="muted-text">{t.addVoiceHint}</p>
          <div className="card add-card">
            <label>{t.name}<input value={addDraft.name} onChange={(e) => setAddDraft({ ...addDraft, name: e.target.value })} /></label>
            <label>{t.nameHi}<input value={addDraft.nameHi} onChange={(e) => setAddDraft({ ...addDraft, nameHi: e.target.value })} /></label>
            <label>{t.rate} (₹)<input inputMode="numeric" value={addDraft.rate || ''} onChange={(e) => setAddDraft({ ...addDraft, rate: Number(e.target.value) || null })} /></label>
            <label>{t.phone}<input inputMode="numeric" value={addDraft.phone} onChange={(e) => setAddDraft({ ...addDraft, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></label>
            <label>{t.language}<select value={addDraft.language} onChange={(e) => setAddDraft({ ...addDraft, language: e.target.value })}>{Object.entries(t.langs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <MicButton voice={voice} t={t} size="small" label={t.replyMic} onStart={() => listen(onSpeech, { continuous: false })} onText={(x) => onSpeech(x)} busy={busy} />
          <div className="row">
            <button className="btn primary big" onClick={() => { quiet(); doAddWorker(addDraft); }}><Icon name="check" /> {t.add}</button>
            <button className="btn ghost" onClick={() => { quiet(); setAddDraft(null); }}>{t.cancel}</button>
          </div>
        </section>
      )}

      {parse && (
        <section className="review">
          <div className="heard"><span>{t.heard}:</span> “{parse.text}”</div>
          {/* what was picked out of the sentence: each name mapped to a worker, each amount, the day */}
          <div className="heard-ents" aria-label={t.viz.heardAs}>
            <span className="ai-tag">{parse.source === 'ai' ? <><Icon name="ai" /> {t.viz.aiRead}</> : aiEnabled ? t.viz.backupRead : <Icon name="gear" />}</span>
            <span className="ent date"><Icon name="calendar" /> {parse.date === today ? (lang === 'en' ? 'Today' : 'आज') : prettyDay(parse.date, today, lang).replace(/ को$/, '')}</span>
            {parse.order.map((k) => {
              const it = parse.items[k];
              const w = it.workerId && byId(it.workerId);
              const amb = parse.ambiguous.find((x) => x.key === k);
              const unk = parse.unknown.find((x) => x.key === k);
              const money = [['advance', 'coins'], ['payment', 'cash'], ['deduction', 'cut']].filter(([f]) => it[f]).map(([f, i]) => <span key={f}><Icon name={i} /> {formatINR(it[f])} </span>);
              return (
                <span key={k} className={`ent ${w ? 'person' : amb ? 'amb' : 'unknown'}`}>
                  {w ? <><Icon name="worker" /> {nm(w)}</> : amb ? <><Icon name="question" /> {amb.heard}</> : <><Icon name="addUser" /> {unk?.heard || '?'}</>}
                  {it.status && <small><StatusIcon status={it.status} /></small>}
                  {money.length > 0 && <small>{money}</small>}
                  {!w && <small>{amb ? `${amb.candidates.length}?` : t.viz.unknownName}</small>}
                </span>
              );
            })}
          </div>
          <div className="row between">
            <h2>{t.review}</h2>
            <label className="date">{t.date} <input type="date" value={parse.date} max={today} onChange={(e) => edit((n) => { n.date = e.target.value; })} /></label>
          </div>

          {questions.length > 0 && (
            <div className="question">
              <p>{questions[0].text}</p>
              {questions[0].type === 'ambiguous' && <div className="row wrap">{questions[0].options.map((o) => <button key={o.id} className="btn primary" onClick={() => { quiet(); const n = resolvePlaceholder(parse, questions[0].key, o.id); setParse(n); askAndListen(promptFor(n)); }}>{o.label}</button>)}</div>}
              {questions[0].type === 'unknown' && questions[0].suggest && <div className="row wrap"><button className="btn primary" onClick={() => { quiet(); const n = resolvePlaceholder(parse, questions[0].key, questions[0].suggest); setParse(n); askAndListen(promptFor(n)); }}>{t.yesIs(questions[0].suggestName)}</button><button className="btn" onClick={() => { quiet(); confirmUnknown(questions[0]); }}>{t.newWorkerBtn}</button></div>}
              {questions[0].type === 'unknown' && !questions[0].suggest && <div className="row"><button className="btn primary" onClick={() => { quiet(); confirmUnknown(questions[0]); }}>{t.addThem}</button><button className="btn ghost" onClick={() => { quiet(); const n = dropPlaceholder(parse, questions[0].key); setParse(n); askAndListen(promptFor(n)); }}>{t.skip}</button></div>}
              {questions[0].type === 'newRate' && <div className="row wrap"><AmountInput onDone={(v) => (validRate(v) ? addUnknown(questions[0], v) : toast(t.rateRange))} /><button className="btn ghost" onClick={() => { quiet(); const n = dropPlaceholder(parse, questions[0].key); setParse(n); askAndListen(promptFor(n)); }}>{t.skip}</button></div>}
              {questions[0].type === 'amount' && <AmountInput onDone={(v) => { const n = structuredClone(parse); n.items[questions[0].key][questions[0].moneyType] = v; n.items[questions[0].key].needsAmount = null; setParse(n); askAndListen(promptFor(n)); }} />}
            </div>
          )}

          <div className="cards">
            {parse.order.map((k) => {
              const it = parse.items[k];
              const w = it.workerId && byId(it.workerId);
              const label = w ? nm(w) : (parse.unknown.find((u) => u.key === k)?.heard || parse.ambiguous.find((a) => a.key === k)?.heard || '?');
              const warn = parse.warnings.find((x) => x.code === 'big_advance' && x.key === k);
              return (
                <div key={k} className={`wcard ${it.status || 'none'} ${w ? '' : 'pending'}`}>
                  <div className="wname">{label}{w && <small>{formatINR(w.rate)}/{lang === 'en' ? 'day' : 'दिन'}</small>}</div>
                  <button className="status" onClick={() => w && cycle(k)} disabled={!w}>
                    {it.status ? t.status[it.status] : t.unknownStatus}
                  </button>
                  <div className="money">
                    <label>{t.advance}<input inputMode="numeric" value={it.advance || ''} placeholder="0" onChange={(e) => setMoney(k, 'advance', e.target.value)} disabled={!w} /></label>
                    {it.payment > 0 && <label>{t.payment}<input inputMode="numeric" value={it.payment} onChange={(e) => setMoney(k, 'payment', e.target.value)} /></label>}
                  </div>
                  {it.otHours > 0 && <div className="flag soft">+ {it.otHours} {t.hours} {t.ot}</div>}
                  {it.extra > 0 && <div className="flag soft">+ {it.extra} {lang === 'en' ? 'hazri' : 'हाज़िरी'}</div>}
                  {it.deduction > 0 && <div className="flag">{t.deduction} {formatINR(it.deduction)}</div>}
                  {warn && <div className="flag"><Icon name="warn" /> {t.bigAdvance(label, formatINR(warn.amount))}</div>}
                  {it.guessedType && <div className="flag soft">{lang === 'en' ? 'Counted as advance' : 'एडवांस माना गया'}</div>}
                </div>
              );
            })}
            {parse.unmentioned.map((id) => {
              const w = byId(id);
              const willBe = rest.ids.includes(id) ? rest.status : null;
              const att = attendanceOn(db, id, parse.date);
              return (
                <div key={id} className={`wcard muted ${willBe === 'absent' ? 'absent' : willBe === 'full' ? 'full' : 'none'}`}>
                  <div className="wname">{nm(w)}</div>
                  <button className="status" onClick={() => includeUnmentioned(id)}>
                    {willBe ? t.status[willBe] : att ? t.status[att.status] : '—'}
                  </button>
                  <div className="flag soft">{t.notSaid}</div>
                </div>
              );
            })}
          </div>

          <div className="review-bar">
          <p className="hint">{t.yesNoHint}</p>
          <MicButton voice={voice} t={t} size="small" label={t.replyMic} onStart={() => listen(onSpeech, { continuous: false })} onText={(x) => onSpeech(x)} busy={busy} />
          <div className="row">
            <button className="btn primary big" disabled={busy || questions.length > 0} onClick={() => { quiet(); doSave(parse); }}>
              <Icon name="check" /> {parse.warnings.some((x) => x.code === 'big_advance') ? t.saveAnyway : t.save}
            </button>
            <button className="btn ghost" onClick={() => { quiet(); setParse(null); startListening(); }}>{t.redo}</button>
            <button className="btn ghost" onClick={() => { quiet(); setParse(null); }}>{t.cancel}</button>
          </div>
          </div>
        </section>
      )}
    </div>
  );
}

function AmountInput({ onDone }) {
  const [v, setV] = useState('');
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); const n = Math.round(Number(v)); if (n > 0) onDone(n); }}>
      <input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} placeholder="₹" autoFocus />
      <button className="btn primary">OK</button>
    </form>
  );
}

function LowConf({ t, lowConf, onUse, onRetry }) {
  return (
    <div className="question">
      <p>{t.noisy}</p>
      <p className="heard">“{lowConf.text}”</p>
      <div className="row"><button className="btn primary" onClick={onRetry}>{t.redo}</button><button className="btn ghost" onClick={onUse}>OK</button></div>
    </div>
  );
}
