import { useEffect } from 'react';
import MicButton from '../components/MicButton.jsx';
import { weekSummary, balance, formatINR, weekStart, weekEnd } from '../lib/ledger.js';
import { detectIntent, tokenize, parseDaily } from '../lib/parser.js';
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
      say(t.paid); toast(t.paid);
    } catch (e) { const m = e.status === 409 ? t.nothingDue : e.message; toast(m); say(m); }
  };

  async function onSpeech(text) {
    const intent = detectIntent(tokenize(text), { screen: 'settle' });
    if (intent === 'all_paid') return payAll('all');
    if (intent === 'settlement') {
      const line = lang === 'en'
        ? `Total due this week ${formatINR(totalDue)} for ${rows.filter((r) => r.s.balance > 0).length} workers.`
        : `इस हफ्ते ${rows.filter((r) => r.s.balance > 0).length} लोगों का कुल ${formatINR(totalDue)} बाकी है।`;
      return say(line);
    }
    const p = parseDaily(text, workers, { today, defaultMoney: 'payment' });
    if (p.ambiguous.length) { const m = t.whichOne(p.ambiguous[0].heard) + (lang === 'en' ? ' Say the full name.' : ' पूरा नाम बोलिए।'); toast(m); return say(m); }
    const items = p.order.map((k) => p.items[k]).filter((it) => it.workerId && (it.payment || it.advance))
      .map((it) => ({ workerId: it.workerId, payment: it.payment, advance: it.advance }));
    if (!items.length) { toast(t.notUnderstood); return say(t.notUnderstood); }
    try {
      const r = await api('POST', '/api/batches', { date: today, today, transcript: text, items, kind: 'settle' });
      setDb(r.state); toast(t.paid); say(t.paid);
    } catch (e) { toast(e.message); }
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
      <div className="table-wrap">
        <table className="settle">
          <thead>
            <tr><th>{t.name}</th><th>{t.days}</th><th>{t.earned}</th><th>{t.advances}</th><th>{t.totalDue}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map(({ w, s }) => (
              <tr key={w.id}>
                <td>{nm(w)}</td>
                <td>{s.days}</td>
                <td>{formatINR(s.earned)}</td>
                <td>{formatINR(s.advance)}{s.deduction > 0 && <small> −{formatINR(s.deduction)} {t.deduction}</small>}{s.credit > 0 && <small> +{formatINR(s.credit)} {t.credit}</small>}</td>
                <td className={s.balance > 0 ? 'due' : ''}><b>{formatINR(Math.max(0, s.balance))}</b></td>
                <td>{s.balance > 0 ? <button className="btn small" onClick={() => payAll([w.id])}>{t.markPaid}</button> : '✓'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={4}>{t.totalDue}</td><td><b>{formatINR(totalDue)}</b></td><td /></tr></tfoot>
        </table>
      </div>
      <p className="hint">{t.settleMic}</p>
      <MicButton voice={voice} t={t} size="small" label={t.settleTitle} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />
      <div className="row"><button className="btn primary big" disabled={totalDue <= 0} onClick={() => payAll('all')}>{t.payAll} ({formatINR(totalDue)})</button></div>
    </div>
  );
}
