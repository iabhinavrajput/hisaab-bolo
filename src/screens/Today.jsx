import { useEffect, useMemo, useRef, useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import { understand } from '../lib/understand.js';
import { detectIntent, namedWorker, findDate, tokenize, parseAddWorker, parseDaily, applyCorrection, resolvePlaceholder, dropPlaceholder, isYes, isNo, parseAmount } from '../lib/parser.js';
import { questionsFor, readbackText, rowsToSave, absentees } from '../lib/readback.js';
import { soundsLike } from '../lib/translit.js';
import { formatINR, attendanceOn, attEarn, weekSummary, balance } from '../lib/ledger.js';
import { api, saveBatch } from '../lib/api.js';

const nextStatus = { full: 'half', half: 'absent', absent: 'full', closed: 'full', null: 'full', undefined: 'full' };

export default function Today({ ctx }) {
  const { db, t, lang, today, voice, say, listen, toast, setDb, goTab, aiEnabled, autoListen } = ctx;
  const [parse, setParse] = useState(null);
  const [addDraft, setAddDraft] = useState(null);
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
  const byId = (id) => db.workers.find((w) => w.id === id);
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);

  const questions = useMemo(() => (parse ? questionsFor(parse, db.workers, t, lang) : []), [parse, db.workers, t, lang]);

  // ---- speaking back -------------------------------------------------------
  const promptFor = (p) => {
    const qs = questionsFor(p, db.workers, t, lang);
    return qs.length ? qs[0].text : readbackText(p, db.workers, t, lang, today, db);
  };
  const askAndListen = async (text) => {
    const finished = await say(text);
    if (autoListen && finished !== false) listen(onSpeech, { continuous: false });
  };

  // ---- main voice handler ----------------------------------------------------
  async function onSpeech(text, meta = {}) {
    if (meta.confidence !== null && meta.confidence !== undefined && meta.confidence < 0.4) {
      setLowConf({ text, meta });
      say(t.noisy);
      return;
    }
    setLowConf(null);
    if (cmdRef.current) {
      if (isYes(text)) return runCmd();
      if (isNo(text)) { setCmd(null); return say(t.cancelled); }
      return askAndListen(cmdRef.current.text);
    }
    if (addRef.current) return onAddReply(text);
    if (parseRef.current) return onReviewReply(text);
    const intent = detectIntent(tokenize(text), { screen: 'today', workers });
    if (['ask_worker', 'ask_who', 'set_rate', 'remove_worker'].includes(intent)) return onCommand(intent, text);
    if (intent === 'add_worker') {
      const d = parseAddWorker(text);
      setAddDraft({ ...d, language: 'hi', transcript: text });
      const line = lang === 'en'
        ? `${d.name || '?'}, ${d.rate ? formatINR(d.rate) + ' a day' : 'rate not said'}. Correct?`
        : `${d.nameHi || d.name || '?'}, ${d.rate ? d.rate + ' रुपए रोज़' : 'मज़दूरी नहीं बताई'}। सही है?`;
      return askAndListen(line);
    }
    if (intent === 'undo') return doUndo();
    if (intent === 'settlement' || intent === 'all_paid') {
      goTab('settle', intent === 'all_paid' ? text : null);
      return;
    }
    setBusy(true);
    const p = await understand(text, workers, { today, aiEnabled });
    setBusy(false);
    if (!p.understood) { toast(t.notUnderstood); say(t.notUnderstood); return; }
    setParse(p);
    askAndListen(promptFor(p));
  }

  // Questions and commands about a worker. Changes always ask for a yes first.
  function onCommand(intent, text) {
    const tell = (m) => { toast(m); return say(m); };
    if (intent === 'ask_who') {
      const day = findDate(tokenize(text), today) || today;
      const att = db.attendance.filter((a) => a.date === day);
      if (!att.length) return tell(t.noAtt);
      const away = tokenize(text).some((x) => ['nahin', 'nahi', 'nai', 'na', 'chhutti', 'absent', 'naga'].includes(x.k));
      const names = att.filter((a) => (away ? a.status === 'absent' : ['full', 'half'].includes(a.status))).map((a) => byId(a.workerId)).filter(Boolean).map(nm);
      return tell(away ? t.notCame(names) : t.came(names));
    }
    const who = namedWorker(tokenize(text), workers);
    if (who?.ambiguous) return tell(`${t.whichOne(who.heard)} ${t.fullName}`);
    const w = who && byId(who.workerId);
    if (!w) return tell(t.notUnderstood);
    if (intent === 'ask_worker') {
      const s = weekSummary(db, w, today);
      return tell(t.workerSays(nm(w), s.days, formatINR(s.advance), formatINR(Math.max(0, s.balance))));
    }
    const due = balance(db, w);
    const rate = parseAmount(text);
    const c = intent === 'set_rate'
      ? { text: t.confirmRate(nm(w), formatINR(rate)), id: w.id, patch: { rate } }
      : { text: t.confirmRemove(nm(w), due > 0 ? formatINR(due) : ''), id: w.id, patch: { inactive: true } };
    setCmd(c);
    return askAndListen(c.text);
  }

  async function runCmd() {
    const c = cmdRef.current;
    setCmd(null);
    try {
      const r = await api('PATCH', `/api/workers/${c.id}`, c.patch);
      setDb(r.state); toast(t.doneCmd); say(t.doneCmd);
    } catch (e) { toast(e.message); say(e.message); }
  }

  function onReviewReply(text) {
    const p = parseRef.current;
    const qs = questionsFor(p, db.workers, t, lang);
    const q = qs[0];
    let next = p;
    if (q?.type === 'ambiguous') {
      const toks = tokenize(text);
      const pick = q.options.find((o) => {
        const w = byId(o.id);
        const parts = w.name.split(' ').slice(1);
        return toks.some((tk) => parts.some((pp) => soundsLike(tk.roman, pp)));
      }) || (toks.some((tk) => ['pehla', 'pahla', 'first', 'pehle'].includes(tk.k)) ? q.options[0] : null)
        || (toks.some((tk) => ['dusra', 'doosra', 'second', 'dusre'].includes(tk.k)) ? q.options[1] : null);
      if (!pick) return askAndListen(q.text);
      next = resolvePlaceholder(p, q.key, pick.id);
    } else if (q?.type === 'unknown') {
      if (isYes(text)) return confirmUnknown(q, text);
      if (isNo(text)) next = dropPlaceholder(p, q.key);
      else return askAndListen(q.text);
    } else if (q?.type === 'newRate') {
      const rate = parseAmount(text);
      if (validRate(rate)) return addUnknown(q, rate);
      if (isNo(text)) next = dropPlaceholder(p, q.key);
      else return askAndListen(rate ? t.rateRange : q.text);
    } else if (q?.type === 'amount') {
      const amt = parseAmount(text);
      if (!amt) return askAndListen(q.text);
      next = structuredClone(p);
      next.items[q.key][q.moneyType] = amt;
      next.items[q.key].needsAmount = null;
    } else {
      if (isYes(text)) return doSave(p);
      const corr = parseDaily(text, workers, { today: p.date });
      if (corr.order.length) next = applyCorrection(p, corr);
      else if (isNo(text)) return askAndListen(lang === 'en' ? 'What should change? Please say it.' : 'क्या बदलना है? बोलिए।');
      else return askAndListen(readbackText(p, db.workers, t, lang, today, db));
    }
    setParse(next);
    askAndListen(promptFor(next));
  }

  function onAddReply(text) {
    const d = addRef.current;
    if (isYes(text)) return doAddWorker(d);
    if (isNo(text) && !parseAddWorker(text).rate) { setAddDraft(null); say(lang === 'en' ? 'Cancelled.' : 'रद्द कर दिया।'); return; }
    const fresh = parseAddWorker(text);
    setAddDraft({ ...d, ...Object.fromEntries(Object.entries(fresh).filter(([, v]) => v)) });
    askAndListen(lang === 'en' ? 'Updated. Correct?' : 'बदल दिया। सही है?');
  }

  // ---- actions -----------------------------------------------------------------
  // "Haan" to a new name: someone who left and came back keeps his account;
  // anyone else is added only after the thekedar says the daily wage. Never a guess.
  const validRate = (r) => r >= 50 && r <= 10000;
  const formerWorker = (q) => db.workers.find((w) => w.inactive && soundsLike(w.name.split(' ')[0], q.name));
  function confirmUnknown(q, text = '') {
    if (formerWorker(q)) return addUnknown(q);
    const said = parseAmount(text); // "haan, 600 roz"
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
        const n = resolvePlaceholder(parseRef.current, q.key, old.id);
        setParse(n);
        return askAndListen(promptFor(n));
      }
      if (!validRate(rate)) return askAndListen(t.newRate(lang === 'en' ? q.name : q.heard));
      const r = await api('POST', '/api/workers', { name: q.name, nameHi: /[ऀ-ॿ]/.test(q.heard) ? q.heard : '', rate });
      setDb(r.state);
      const next = resolvePlaceholder(parseRef.current, q.key, r.worker.id);
      setParse(next);
      toast(t.addedAt(lang === 'en' ? q.name : q.heard, formatINR(rate)));
      askAndListen(promptFor(next));
    } catch (e) { toast(e.message); }
  }

  async function doAddWorker(d) {
    if (!d?.name || !d.rate) { askAndListen(lang === 'en' ? 'Please say name and daily rate.' : 'नाम और रोज़ की मज़दूरी बोलिए।'); return; }
    try {
      const r = await api('POST', '/api/workers', { name: d.name, nameHi: d.nameHi, rate: d.rate, phone: d.phone, language: d.language || 'hi' });
      setDb(r.state);
      setAddDraft(null);
      const msg = lang === 'en' ? `${d.name} added.` : `${d.nameHi || d.name} जुड़ गए।`;
      toast(msg); say(msg);
    } catch (e) { toast(e.message); say(e.message); }
  }

  async function doSave(p) {
    const qs = questionsFor(p, db.workers, t, lang);
    if (qs.length) return askAndListen(qs[0].text);
    const rows = rowsToSave(p, db);
    if (!rows.length) return;
    setBusy(true);
    try {
      const r = await saveBatch({ date: p.date, today, transcript: p.text, items: rows });
      if (r.queued) { toast(t.queued); say(t.queued); }
      else { setDb(r.state); toast(t.saved); say(t.saved); }
      setParse(null);
    } catch (e) { toast(e.message); }
    setBusy(false);
  }

  async function doUndo() {
    try {
      const r = await api('POST', '/api/undo');
      setDb(r.state); toast(t.undone); say(t.undone);
    } catch (e) { const m = e.status === 404 ? t.nothingToUndo : e.message; toast(m); say(m); }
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
  const absentIds = parse ? absentees(parse, db) : [];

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
          <div className="row"><button className="btn primary" onClick={runCmd}>✓ {lang === 'en' ? 'Yes' : 'हाँ'}</button><button className="btn ghost" onClick={() => setCmd(null)}>{t.cancel}</button></div>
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
          <MicButton voice={voice} t={t} label={t.micIdle} hint={t.micHint} onStart={startListening} onText={(x) => onSpeech(x)} disabled={busy} />
          {lowConf && <LowConf t={t} lowConf={lowConf} onUse={() => { const x = lowConf.text; setLowConf(null); onSpeech(x, {}); }} onRetry={() => { setLowConf(null); startListening(); }} />}
          <section className="examples">
            <h3>{t.examplesTitle}</h3>
            {t.examples.map((ex) => <button key={ex} className="chip" onClick={() => onSpeech(ex)}>{ex}</button>)}
          </section>
          <div className="row center"><button className="btn ghost" onClick={doUndo}>↶ {t.undo}</button></div>
        </>
      )}

      {addDraft && (
        <section className="review">
          <h2>{t.addWorker}</h2>
          <div className="card add-card">
            <label>{t.name}<input value={addDraft.name} onChange={(e) => setAddDraft({ ...addDraft, name: e.target.value })} /></label>
            <label>{t.nameHi}<input value={addDraft.nameHi} onChange={(e) => setAddDraft({ ...addDraft, nameHi: e.target.value })} /></label>
            <label>{t.rate} (₹)<input inputMode="numeric" value={addDraft.rate || ''} onChange={(e) => setAddDraft({ ...addDraft, rate: Number(e.target.value) || null })} /></label>
            <label>{t.phone}<input inputMode="numeric" value={addDraft.phone} onChange={(e) => setAddDraft({ ...addDraft, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></label>
            <label>{t.language}<select value={addDraft.language} onChange={(e) => setAddDraft({ ...addDraft, language: e.target.value })}>{Object.entries(t.langs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <MicButton voice={voice} t={t} size="small" label={t.replyMic} onStart={() => listen(onSpeech, { continuous: false })} onText={(x) => onSpeech(x)} />
          <div className="row">
            <button className="btn primary big" onClick={() => doAddWorker(addDraft)}>✓ {t.add}</button>
            <button className="btn ghost" onClick={() => setAddDraft(null)}>{t.cancel}</button>
          </div>
        </section>
      )}

      {parse && (
        <section className="review">
          <div className="heard"><span>{t.heard}:</span> “{parse.text}” {parse.source === 'ai' && <em className="tag">AI</em>}</div>
          <div className="row between">
            <h2>{t.review}</h2>
            <label className="date">{t.date} <input type="date" value={parse.date} max={today} onChange={(e) => edit((n) => { n.date = e.target.value; })} /></label>
          </div>

          {questions.length > 0 && (
            <div className="question">
              <p>{questions[0].text}</p>
              {questions[0].type === 'ambiguous' && <div className="row wrap">{questions[0].options.map((o) => <button key={o.id} className="btn primary" onClick={() => { const n = resolvePlaceholder(parse, questions[0].key, o.id); setParse(n); askAndListen(promptFor(n)); }}>{o.label}</button>)}</div>}
              {questions[0].type === 'unknown' && <div className="row"><button className="btn primary" onClick={() => confirmUnknown(questions[0])}>{t.addThem}</button><button className="btn ghost" onClick={() => { const n = dropPlaceholder(parse, questions[0].key); setParse(n); askAndListen(promptFor(n)); }}>{t.skip}</button></div>}
              {questions[0].type === 'newRate' && <div className="row wrap"><AmountInput onDone={(v) => (validRate(v) ? addUnknown(questions[0], v) : toast(t.rateRange))} /><button className="btn ghost" onClick={() => { const n = dropPlaceholder(parse, questions[0].key); setParse(n); askAndListen(promptFor(n)); }}>{t.skip}</button></div>}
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
                  {warn && <div className="flag">⚠ {t.bigAdvance(label, formatINR(warn.amount))}</div>}
                  {it.guessedType && <div className="flag soft">{lang === 'en' ? 'Counted as advance' : 'एडवांस माना गया'}</div>}
                </div>
              );
            })}
            {parse.unmentioned.map((id) => {
              const w = byId(id);
              const willBeAbsent = absentIds.includes(id);
              const att = attendanceOn(db, id, parse.date);
              return (
                <div key={id} className={`wcard muted ${willBeAbsent ? 'absent' : 'none'}`}>
                  <div className="wname">{nm(w)}</div>
                  <button className="status" onClick={() => includeUnmentioned(id)}>
                    {willBeAbsent ? t.status.absent : att ? t.status[att.status] : '—'}
                  </button>
                  <div className="flag soft">{t.notSaid}</div>
                </div>
              );
            })}
          </div>

          <p className="hint">{t.yesNoHint}</p>
          <MicButton voice={voice} t={t} size="small" label={t.replyMic} onStart={() => listen(onSpeech, { continuous: false })} onText={(x) => onSpeech(x)} />
          <div className="row">
            <button className="btn primary big" disabled={busy || questions.length > 0} onClick={() => doSave(parse)}>
              ✓ {parse.warnings.some((x) => x.code === 'big_advance') ? t.saveAnyway : t.save}
            </button>
            <button className="btn ghost" onClick={() => { setParse(null); startListening(); }}>{t.redo}</button>
            <button className="btn ghost" onClick={() => setParse(null)}>{t.cancel}</button>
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
