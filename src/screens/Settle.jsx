import { useEffect, useRef } from 'react';
import MicButton from '../components/MicButton.jsx';
import { weekSummary, balance, formatINR, weekStart, weekEnd } from '../lib/ledger.js';
import { detectIntent, tokenize, parseDaily, namedWorker, isYes, isNo, KW } from '../lib/parser.js';
import { soundsLike } from '../lib/translit.js';
import { api } from '../lib/api.js';

export default function Settle({ ctx }) {
  const { db, t, lang, today, voice, listen, say, toast, setDb, pending, clearPending } = ctx;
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
    confirmRef.current = run;
    toast(text);
    const done = await say(text);
    if (done !== false) listen(onSpeech, { continuous: false });
  };
  const dueOf = (w) => Math.max(0, rows.find((r) => r.w.id === w.id)?.s.balance ?? balance(db, w));

  async function onSpeech(text) {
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

  useEffect(() => {
    if (pending?.text) { const x = pending.text; clearPending(); onSpeech(x); }
    else if (pending) clearPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="screen">
      <h2>{t.settleTitle}</h2>
      <p className="muted-text">{weekStart(today)} → {weekEnd(today)}</p>
      <p className="hint">{t.settleMic}</p>
      <MicButton voice={voice} t={t} size="small" label={t.settleTitle} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />
      <div className="table-wrap">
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
                <td>{s.balance > 0 ? <button className="btn small" onClick={() => payAll([w.id])}>{t.markPaid}</button> : '✓'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={2}>{t.totalDue}</td><td className="wide" /><td className="wide" /><td><b>{formatINR(totalDue)}</b></td><td /></tr></tfoot>
        </table>
      </div>
      <div className="row"><button className="btn primary big" disabled={totalDue <= 0} onClick={() => payAll('all')}>{t.payAll} ({formatINR(totalDue)})</button></div>
    </div>
  );
}
