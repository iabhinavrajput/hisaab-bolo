import { useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import { api } from '../lib/api.js';
import { attendanceOn, formatINR } from '../lib/ledger.js';
import { tokenize, KW } from '../lib/parser.js';

const NEEDS_AMOUNT = ['advance', 'deduction', 'rate', 'advance_request'];
const ONLY_SEEN = ['leave', 'injury', 'general'];

export default function Disputes({ ctx }) {
  const { db, t, lang, today, setDb, toast, say, voice, listen } = ctx;
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);
  // open ones first, injuries on top
  const rank = (d) => (d.status !== 'open' ? 2 : d.kind === 'injury' ? 0 : 1);
  const list = [...db.disputes].reverse().sort((a, b) => rank(a) - rank(b));
  const firstOpen = list.find((d) => d.status === 'open');
  const [vals, setVals] = useState({});
  const val = (d) => vals[d.id] ?? (d.kind === 'overtime' ? d.hours : d.amount) ?? '';

  const answer = async (d, action, extra = {}) => {
    const kind = d.kind || 'attendance';
    const n = Number(val(d)) || 0;
    if (action === 'accept' && NEEDS_AMOUNT.includes(kind) && !n) { toast(t.needAmount); return say(t.needAmount); }
    if (action === 'accept' && kind === 'overtime' && !n) { toast(t.needHours); return say(t.needHours); }
    try {
      const r = await api('POST', `/api/disputes/${d.id}`, { action, today, ...(kind === 'overtime' ? { hours: n } : { amount: n }), ...extra });
      setDb(r.state);
      const m = action === 'accept' ? t.accepted : t.rejected;
      toast(m); say(m);
    } catch (e) { toast(e.message); }
  };

  const onSpeech = (text) => {
    if (!firstOpen) return say(t.noDisputes);
    const ks = tokenize(text).map((x) => x.k);
    if (ks.some((k) => KW.no.has(k) || KW.neg.has(k))) return answer(firstOpen, 'reject');
    if (firstOpen.kind === 'attendance' && ks.some((k) => KW.half.has(k))) return answer(firstOpen, 'accept', { half: true });
    if (ks.some((k) => k.startsWith('man') || KW.yes.has(k))) return answer(firstOpen, 'accept');
    toast(t.disputeMic);
    return say(t.disputeMic);
  };

  return (
    <div className="screen">
      <h2>{t.disputesTitle}</h2>
      {!list.length && <p className="muted-text">{t.noDisputes}</p>}
      {firstOpen && <MicButton voice={voice} t={t} size="small" label={t.disputeMic} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />}
      <div className="list">
        {list.map((d) => {
          const w = db.workers.find((x) => x.id === d.workerId);
          const kind = d.kind || 'attendance';
          const a = attendanceOn(db, d.workerId, d.date);
          const dateLabel = new Date(d.date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { weekday: 'long', day: 'numeric', month: 'short' });
          const aboutDay = ['attendance', 'fullday', 'overtime'].includes(kind);
          const total = (type) => db.money.filter((m) => m.workerId === d.workerId && m.type === type).reduce((x, m) => x + m.amount, 0);
          return (
            <div key={d.id} className={`card dispute ${d.status} ${kind}`}>
              <b>{t.kinds[kind](nm(w), dateLabel)}</b>
              <p className="heard">“{d.claim}”</p>
              {aboutDay && <p className="muted-text">{lang === 'en' ? 'Ledger says' : 'खाते में'}: {a ? t.status[a.status] : '—'}{a?.otHours ? ` + ${a.otHours} ${t.hours}` : ''}</p>}
              {['advance', 'deduction', 'payment'].includes(kind) && <p className="muted-text">{lang === 'en' ? 'Ledger says' : 'खाते में'}: {t[kind]} {formatINR(total(kind))}</p>}
              {kind === 'rate' && <p className="muted-text">{lang === 'en' ? 'Ledger says' : 'खाते में'}: {formatINR(w.rate)}</p>}
              {d.status === 'open' ? (
                <div className="row wrap">
                  {(NEEDS_AMOUNT.includes(kind) || kind === 'payment') && <label className="inline">₹<input inputMode="numeric" value={val(d) || ''} onChange={(e) => setVals({ ...vals, [d.id]: e.target.value.replace(/\D/g, '') })} /></label>}
                  {kind === 'overtime' && <label className="inline">{t.hours}<input inputMode="decimal" value={val(d) || ''} onChange={(e) => setVals({ ...vals, [d.id]: e.target.value.replace(/[^\d.]/g, '') })} /></label>}
                  <button className="btn primary" onClick={() => answer(d, 'accept')}>✓ {kind === 'advance_request' ? t.give : ONLY_SEEN.includes(kind) ? t.seen : t.accept}</button>
                  {kind === 'attendance' && <button className="btn" onClick={() => answer(d, 'accept', { half: true })}>½ {t.acceptHalf}</button>}
                  {kind !== 'injury' && <button className="btn ghost" onClick={() => answer(d, 'reject')}>✗ {t.reject}</button>}
                </div>
              ) : <span className={`tag ${d.status}`}>{d.status === 'accepted' ? t.accept : t.reject}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
