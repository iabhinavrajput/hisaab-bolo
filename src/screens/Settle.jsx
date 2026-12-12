import { useEffect, useRef, useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import { weekSummary, balance, formatINR, weekStart, weekEnd, attendanceOn } from '../lib/ledger.js';
import { crewDays } from '../lib/insights.js';
import { MoneyBar, PaidMeter, CrewDaysChart, Listen, shortDate, Stat, Avatar, Hero } from '../components/Charts.jsx';
import Icon, { StatusIcon } from '../components/Icon.jsx';
import { detectIntent, tokenize, parseDaily, namedWorker, isYes, isNo, KW } from '../lib/parser.js';
import { soundsLike } from '../lib/translit.js';
import { api } from '../lib/api.js';
import { think, saidNumbers } from '../lib/brain.js';

export default function Settle({ ctx }) {
  const { db, t, lang, today, voice, listen, say, toast, setDb, pending, clearPending, aiEnabled } = ctx;
  // someone who left is still shown until paid
  const workers = db.workers.filter((w) => !w.inactive || balance(db, w) > 0);
  const rows = workers.map((w) => ({ w, s: weekSummary(db, w, today) }));
  const totalDue = rows.reduce((a, r) => a + Math.max(0, r.s.balance), 0);
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);

  const payAll = async (ids = 'all') => {
    try {
      const r = await api('POST', '/api/settle', { workerIds: ids, date: today });
      setDb(r.state);
      const m0 = db.settings?.autoMessages === false ? t.paidNoMsg : t.paid; say(m0); toast(m0);
    } catch (e) { const m = e.status === 409 ? t.nothingDue : (!navigator.onLine || /fetch|network/i.test(e.message || '') ? t.noNet : e.message); toast(m); say(m); }
  };

  // Money said by voice is written only after a spoken "yes"
  const confirmRef = useRef(null);
  const whichRef = useRef(null); // "कौन सा रमेश?" is waiting for its answer
  const ask = async (text, run) => {
    run.text = text;
    confirmRef.current = run;
    toast(text);
    const done = await say(text);
    if (done !== false) listen(onSpeech, { continuous: false });
  };
  const dueOf = (w) => Math.max(0, rows.find((r) => r.w.id === w.id)?.s.balance ?? balance(db, w));

  // The AI reads every sentence first; the rules below are the backup when it cannot be reached.
  async function onSpeech(text) {
    if (!aiEnabled) return onSpeechRules(text);
    const state = confirmRef.current ? 'confirm' : whichRef.current ? 'which' : 'home';
    const a = await think('settle', text, { state, pendingCommand: confirmRef.current?.text || (whichRef.current ? `he said: "${whichRef.current.said}"; the app asked which one: ${whichRef.current.ids.map((id) => workers.find((w) => w.id === id)?.name).join(' or ')}` : null) }, today);
    if (!a?.action) return onSpeechRules(text);
    const tell = (m) => { toast(m); return say(m); };
    const valid = (id) => workers.some((w) => w.id === id);
    const due = rows.filter((r) => r.s.balance > 0);
    if (state === 'confirm') {
      const run = confirmRef.current;
      if (a.action === 'yes') { confirmRef.current = null; return run(); }
      if (a.action === 'no') { confirmRef.current = null; return tell(t.cancelled); }
      return ask(t.sayAgainYesNo, run);
    }
    whichRef.current = null;
    if (a.action === 'all_paid') {
      const out = new Set((a.except || []).filter(valid));
      const rest = due.filter((r) => !out.has(r.w.id));
      if (!rest.length) return tell(t.nothingDue);
      const sum = rest.reduce((x, r) => x + r.s.balance, 0);
      return ask(t.confirmPayAll(formatINR(sum), rest.length), () => payAll(out.size ? rest.map((r) => r.w.id) : 'all'));
    }
    if (a.action === 'settle_one' || a.action === 'ask_due') {
      const cands = (a.candidates || []).filter(valid);
      if (!valid(a.workerId) && cands.length > 1) {
        const first = nm(workers.find((w) => w.id === cands[0])).split(' ')[0];
        whichRef.current = { said: text, heard: first, ids: cands, text: `${t.whichOne(first)} ${t.fullName}` };
        const m = whichRef.current.text; toast(m);
        const done = await say(m);
        if (done !== false) listen(onSpeech, { continuous: false });
        return;
      }
      const w = workers.find((x) => x.id === a.workerId);
      if (!w) return tell(t.notUnderstood);
      if (a.action === 'ask_due') return tell(t.dueOf(nm(w), formatINR(dueOf(w))));
      if (dueOf(w) <= 0) return tell(t.nothingDue);
      return ask(t.confirmPayOne(nm(w), formatINR(dueOf(w))), () => payAll([w.id]));
    }
    if (a.action === 'ask_total') return tell(t.totalDueIs(formatINR(totalDue), due.length));
    if (a.action === 'pay') {
      const said = saidNumbers(text);
      const ok = (n) => (said.has(Math.round(Number(n) || 0)) ? Math.round(Number(n)) : 0);
      const items = (a.items || []).filter((it) => valid(it?.workerId)).map((it) => ({ workerId: it.workerId, payment: ok(it.payment), advance: ok(it.advance) })).filter((it) => it.payment || it.advance);
      if (!items.length) return tell(t.notUnderstood);
      return confirmItems(items, text);
    }
    return tell(t.notUnderstood);
  }

  function confirmItems(items, text) {
    // read it back, and warn when more is paid than is due
    const parts = items.map((it) => {
      const x = workers.find((y) => y.id === it.workerId);
      const amt = formatINR(it.payment || it.advance);
      const kind = it.payment ? (lang === 'en' ? 'paid to' : 'भुगतान') : (lang === 'en' ? 'advance to' : 'एडवांस');
      const over = it.payment > dueOf(x) ? ' ' + t.overPay(nm(x), formatINR(dueOf(x))) : '';
      return (lang === 'en' ? `${amt} ${kind} ${nm(x)}.` : `${nm(x)} को ${amt} ${kind}।`) + over;
    });
    return ask(t.confirmPay(parts.join(' ')), async () => {
      try {
        const r = await api('POST', '/api/batches', { date: today, today, transcript: text, items, kind: 'settle' });
        setDb(r.state); const m1 = db.settings?.autoMessages === false ? t.paidNoMsg : t.paid; toast(m1); say(m1);
      } catch (e) { const m = !navigator.onLine || /fetch|network/i.test(e.message || '') ? t.noNet : e.message; toast(m); say(m); }
    });
  }

  // ---- the backup: the built-in rules ----
  async function onSpeechRules(text) {
    if (confirmRef.current) {
      const run = confirmRef.current;
      if (isYes(text)) { confirmRef.current = null; return run(); }
      if (isNo(text)) { confirmRef.current = null; toast(t.cancelled); return say(t.cancelled); }
      toast(t.sayAgainYesNo);
      const done = await say(t.sayAgainYesNo);
      if (done !== false) listen(onSpeech, { continuous: false });
      return;
    }
    // the answer to "कौन सा रमेश?": put the full name into what was said and go on
    if (whichRef.current) {
      const { said, heard, ids } = whichRef.current;
      whichRef.current = null;
      const pick = ids.map((id) => workers.find((w) => w.id === id)).find((w) => w && w.name.split(' ').slice(1).some((s) => tokenize(text).some((x) => soundsLike(x.roman, s))));
      if (pick) return onSpeech(said.replace(heard, pick.nameHi || pick.name));
    }
    const toks = tokenize(text);
    let intent = detectIntent(toks, { screen: 'settle', workers });
    const due = rows.filter((r) => r.s.balance > 0);
    // "सलीम को छोड़कर सबका पेमेंट हो गया": everyone else
    const exceptWord = toks.some((x) => ['chhodkar', 'chhorkar', 'chhod', 'chhor', 'siva', 'sivay', 'alava', 'except', 'bina'].includes(x.k));
    if (exceptWord && toks.some((x) => KW.all.has(x.k) || KW.paidAll.has(x.k))) {
      const out = new Set(toks.map((_, i) => namedWorker(toks.slice(i, i + 2), workers)?.workerId).filter(Boolean));
      const rest = due.filter((r) => !out.has(r.w.id));
      if (out.size && rest.length) {
        const sum = rest.reduce((a, r) => a + r.s.balance, 0);
        return ask(t.confirmPayAll(formatINR(sum), rest.length), () => payAll(rest.map((r) => r.w.id)));
      }
    }
    if (intent === 'all_paid' && /\?\s*$/.test(text)) return say(t.totalDueIs(formatINR(totalDue), due.length)); // "सबका पेमेंट हो गया?" asks
    if (intent === 'all_paid') {
      if (totalDue <= 0) { toast(t.nothingDue); return say(t.nothingDue); }
      return ask(t.confirmPayAll(formatINR(totalDue), due.length), () => payAll('all'));
    }
    const who = namedWorker(toks, workers);
    if (who?.ambiguous) {
      whichRef.current = { said: text, heard: who.heard, ids: who.ambiguous };
      const m = `${t.whichOne(who.heard)} ${t.fullName}`; toast(m);
      const done = await say(m);
      if (done !== false) listen(onSpeech, { continuous: false });
      return;
    }
    const w = who?.workerId && workers.find((x) => x.id === who.workerId);
    if (intent === 'settle_one') {
      if (!w) { toast(t.notUnderstood); return say(t.notUnderstood); }
      if (dueOf(w) <= 0) { toast(t.nothingDue); return say(t.nothingDue); }
      return ask(t.confirmPayOne(nm(w), formatINR(dueOf(w))), () => payAll([w.id]));
    }
    // questions: "पप्पू का कितना बाकी है", "कुल कितना देना है"
    const asks = toks.some((x) => KW.ask.has(x.k) || ['kitna', 'kitne', 'kya', 'how', 'what'].includes(x.k));
    if (asks && w) { const m = t.dueOf(nm(w), formatINR(dueOf(w))); toast(m); return say(m); }
    if (intent === 'settlement' || asks) return say(t.totalDueIs(formatINR(totalDue), due.length));
    if (intent === 'undo') { toast(t.notUnderstood); return say(t.notUnderstood); }
    const p = parseDaily(text, workers, { today, defaultMoney: 'payment' });
    if (p.ambiguous.length) { const m = t.whichOne(p.ambiguous[0].heard) + (lang === 'en' ? ' Say the full name.' : ' पूरा नाम बोलिए।'); toast(m); return say(m); }
    const items = p.order.map((k) => p.items[k]).filter((it) => it.workerId && (it.payment || it.advance))
      .map((it) => ({ workerId: it.workerId, payment: it.payment, advance: it.advance }));
    if (!items.length) {
      const m = p.unknown.length ? (lang === 'en' ? `${p.unknown[0].name} is not in the list.` : `${p.unknown[0].heard} लिस्ट में नहीं है।`) : t.notUnderstood;
      toast(m); return say(m);
    }
    return confirmItems(items, text);
  }

  useEffect(() => {
    if (pending?.text) { const x = pending.text; clearPending(); onSpeech(x); }
    else if (pending) clearPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the week as pictures: who came which day, what each one earned, got and is owed ----
  const v = t.viz;
  const [view, setView] = useState('chart');
  const from = weekStart(today), to = weekEnd(today);
  const weekDays = crewDays(db, to, 7); // Monday to Sunday of this week
  const dates = weekDays.map((d) => d.date);
  const sumOf = (f) => rows.reduce((x, r) => x + (r.s[f] || 0), 0);
  const dueRows = rows.filter((r) => r.s.balance > 0);
  const clearN = rows.filter((r) => r.s.balance === 0).length;
  const sayWeek = () => say(v.weekSay(formatINR(sumOf('earned')), formatINR(sumOf('advance')), formatINR(totalDue), dueRows.length));

  return (
    <div className="screen report">
      <div className="row between">
        <h2>{t.settleTitle}</h2>
        <button type="button" className="btn primary small" onClick={sayWeek}><Icon name="speak" /> {v.listen}</button>
      </div>
      <p className="muted-text"><Icon name="calendar" /> {shortDate(from, lang)} – {shortDate(to, lang)}</p>

      {totalDue > 0 ? (
        <Hero tone="due" icon="wait" label={`${v.toPay} · ${v.weekWord}`} value={formatINR(totalDue)} sub={v.peopleToPay(dueRows.length)}>
          <PaidMeter clear={clearN} total={rows.length} t={t} />
        </Hero>
      ) : (
        <Hero tone="clear" icon="check" label={v.allPaid} sub={`${v.clearOf(clearN, rows.length)} · ${v.nothingDue}`} />
      )}
      <div className="kpis">
        <Stat icon="wage" tone="earned" label={v.wageBill} value={formatINR(sumOf('earned'))} note={v.weekWord} />
        <Stat icon="coins" tone="advance" label={v.advance} value={formatINR(sumOf('advance'))} note={v.weekWord} />
      </div>

      <div className="card viz-card">
        <h4>{v.weekCrew}</h4>
        <CrewDaysChart days={weekDays} total={rows.length} lang={lang} t={t} say={say} />
      </div>

      <p className="hint">{t.settleMic}</p>
      <MicButton voice={voice} t={t} size="small" label={t.settleTitle} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />

      <div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'chart'} className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')}><Icon name="report" /> {v.pictures}</button>
        <button type="button" role="tab" aria-selected={view === 'table'} className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}><Icon name="table" /> {v.table}</button>
      </div>

      {view === 'chart' && (
        <ul className="settle-cards">
          {rows.map(({ w, s }) => {
            const m = { payment: s.payment, advance: s.advance, deduction: s.deduction, due: Math.max(0, s.balance), owes: Math.max(0, -s.balance), earned: s.earned + (s.credit || 0) };
            return (
              <li key={w.id} className={`scard ${s.balance > 0 ? 'due' : s.balance < 0 ? 'owes' : 'clear'}`}>
                <div className="scard-top">
                  <Avatar name={nm(w)} tone={s.balance > 0 ? 'due' : s.balance < 0 ? 'owes' : 'clear'} />
                  <b>{nm(w)}</b>
                  <span className="scard-amt">{s.balance > 0 ? <><Icon name="wait" /> {formatINR(s.balance)}</> : s.balance < 0 ? <><Icon name="warn" /> {formatINR(-s.balance)}</> : <><Icon name="check" /> {v.clear}</>}</span>
                </div>
                <div className="wdots" aria-label={`${s.days} ${v.daysWord}`}>
                  {dates.map((d) => { const a = attendanceOn(db, w.id, d); return <span key={d} className={`wdot ${a?.status || 'none'} ${d > today ? 'future' : ''}`}><i>{a ? <StatusIcon status={a.status} /> : ''}</i><small>{v.dow[(new Date(d + 'T12:00:00').getDay() + 6) % 7]}</small></span>; })}
                  <em>{s.days} {v.daysWord}</em>
                </div>
                <MoneyBar m={m} t={t} compact />
                <div className="scard-foot">
                  <div className="scard-keys">
                    <span><Icon name="wage" /> {formatINR(m.earned)}</span>
                    {s.advance > 0 && <span className="advance"><Icon name="coins" /> {formatINR(s.advance)}</span>}
                    {s.payment > 0 && <span className="paid"><Icon name="cash" /> {formatINR(s.payment)}</span>}
                    {s.deduction > 0 && <span><Icon name="cut" /> {formatINR(s.deduction)}</span>}
                  </div>
                  <Listen label={v.listen} onClick={() => say(v.workerSay(nm(w), { days: s.days, earned: m.earned, payment: s.payment, advance: s.advance, due: m.due, owes: m.owes }, formatINR))} />
                </div>
                {s.balance > 0 && <button className="btn primary scard-pay" onClick={() => payAll([w.id])}><Icon name="check" /> {t.markPaid} {formatINR(s.balance)}</button>}
              </li>
            );
          })}
        </ul>
      )}

      {view === 'table' && <div className="table-wrap">
        <table className="settle">
          <thead>
            <tr><th>{t.name}</th><th>{t.days}</th><th className="wide">{t.earned}</th><th className="wide">{t.advances}</th><th>{t.totalDue}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map(({ w, s }) => (
              <tr key={w.id}>
                <td>{nm(w)}</td>
                <td>{s.days}</td>
                <td className="wide">{formatINR(s.earned)}</td>
                <td className="wide">{formatINR(s.advance)}{s.deduction > 0 && <small> −{formatINR(s.deduction)} {t.deduction}</small>}{s.credit > 0 && <small> +{formatINR(s.credit)} {t.credit}</small>}</td>
                <td className={s.balance > 0 ? 'due' : ''}><b>{formatINR(Math.max(0, s.balance))}</b></td>
                <td>{s.balance > 0 ? <button className="btn small" onClick={() => payAll([w.id])}>{t.markPaid}</button> : <Icon name="check" />}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={2}>{t.totalDue}</td><td className="wide" /><td className="wide" /><td><b>{formatINR(totalDue)}</b></td><td /></tr></tfoot>
        </table>
      </div>}
      <div className={`row center ${totalDue > 0 ? 'sticky-pay' : ''}`}><button className="btn primary big" disabled={totalDue <= 0} onClick={() => payAll('all')}>{t.payAll} ({formatINR(totalDue)})</button></div>
    </div>
  );
}
