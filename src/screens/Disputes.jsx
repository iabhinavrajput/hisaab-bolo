import { useRef, useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { attendanceOn, formatINR } from '../lib/ledger.js';
import { decideDispute } from '../lib/disputeVoice.js';
import { errorText } from '../lib/i18n.js';
import { isYes, isNo, parseAmount } from '../lib/parser.js';
import { think, saidNumbers } from '../lib/brain.js';

const NEEDS_AMOUNT = ['advance', 'deduction', 'rate', 'advance_request', 'payment'];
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
    const n = Number(extra.amount ?? val(d)) || 0;
    if (action === 'accept' && NEEDS_AMOUNT.includes(kind) && !n) { toast(t.needAmount); return say(t.needAmount); }
    if (action === 'accept' && kind === 'overtime' && !n) { toast(t.needHours); return say(t.needHours); }
    try {
      const r = await api('POST', `/api/disputes/${d.id}`, { action, today, ...(kind === 'overtime' ? { hours: n } : { amount: n }), ...extra });
      setDb(r.state);
      const m = action === 'accept' ? (ONLY_SEEN.includes(kind) ? t.seenDone : t.accepted) : t.rejected;
      toast(m); say(m);
    } catch (e) { const m = errorText(t, lang, e); toast(m); say(m); }
  };

  // A voice answer is final for the worker, so it is read back first and done only on a yes
  const pendingRef = useRef(null);
  const askThenListen = async (m) => { toast(m); const done = await say(m); if (done !== false) listen(onSpeech, { continuous: false }); };
  // The AI reads the answer first (yes / no / an amount / what he decided); the rules are the backup.
  const onSpeech = async (text) => {
    if (!firstOpen) return say(t.noDisputes);
    const p = pendingRef.current;
    const mine = p && p.id === firstOpen.id;
    let ai = null;
    if (ctx.aiEnabled) {
      ai = mine
        ? await think('reply', text, { question: p.question || '', expect: p.askAmount ? ['amount', 'no'] : ['yes', 'no'] }, today)
        : await think('dispute', text, { claim: { kind: firstOpen.kind || 'attendance', date: firstOpen.date, amount: firstOpen.amount || 0, hours: firstOpen.hours || 0, text: firstOpen.claim } }, today);
    }
    const said = saidNumbers(text);
    const yes = ai ? ai.action === 'yes' : isYes(text);
    const no = ai ? ['no', 'cancel'].includes(ai.action) : isNo(text);
    const amountSaid = () => (ai ? (said.has(Math.round(Number(ai.amount) || 0)) ? Math.round(Number(ai.amount)) : 0) : parseAmount(text));
    if (p && p.id === firstOpen.id && p.askAmount) {
      // the answer to "कितने रुपये?"
      const amt = amountSaid();
      if (!amt || amt < 10) { if (no) { pendingRef.current = null; toast(t.cancelled); return say(t.cancelled); } return askThenListen(t.howMuchClaim); }
      const w0 = db.workers.find((x) => x.id === firstOpen.workerId);
      const q0 = t.confirmAccept(nm(w0), false, formatINR(amt));
      pendingRef.current = { ...p, askAmount: false, extra: { ...p.extra, amount: amt }, question: q0 };
      return askThenListen(q0);
    }
    if (p && p.id === firstOpen.id) {
      pendingRef.current = null;
      const needs = NEEDS_AMOUNT.includes(firstOpen.kind) && p.action === 'accept' && !p.extra.amount && !(Number(val(firstOpen)) > 0);
      if (yes && needs) { pendingRef.current = { ...p, askAmount: true, question: t.howMuchClaim }; return askThenListen(t.howMuchClaim); }
      if (yes) return answer(firstOpen, p.action, p.extra);
      if (no) { toast(t.cancelled); return say(t.cancelled); }
      ai = ctx.aiEnabled ? await think('dispute', text, { claim: { kind: firstOpen.kind || 'attendance', date: firstOpen.date, amount: firstOpen.amount || 0, hours: firstOpen.hours || 0, text: firstOpen.claim } }, today) : null;
    }
    const k = firstOpen.kind || 'attendance';
    // the AI's decision; an amount it gives must have been said. Injury and "general" are only seen.
    const d = ai && ['accept', 'reject', 'ask'].includes(ai.action)
      ? { action: ai.action === 'reject' && k === 'injury' ? 'seenOnly' : ai.action, ...(ai.half && k === 'attendance' ? { half: true } : {}), ...(amountSaid() ? { amount: amountSaid() } : {}) }
      : decideDispute(text, k);
    if (d.action === 'seenOnly') { toast(t.injurySeen); return say(t.injurySeen); }
    if (d.action === 'ask') { toast(t.disputeMic); return say(t.disputeMic); }
    const extra = { ...(d.half ? { half: true } : {}), ...(d.amount ? { amount: d.amount } : {}) };
    const w = db.workers.find((x) => x.id === firstOpen.workerId);
    // which complaint: said first, so with several open the thekedar knows what he answers
    const what = t.kinds[k](nm(w), new Date(firstOpen.date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { weekday: 'long', day: 'numeric', month: 'long' }));
    const question = k === 'injury' ? `${what}. ${t.confirmSeen(nm(w))}` : `${what}. ${d.action === 'accept' ? t.confirmAccept(nm(w), d.half, d.amount ? formatINR(d.amount) : '') : t.confirmReject(nm(w))}`;
    pendingRef.current = { id: firstOpen.id, action: d.action, extra, question };
    return askThenListen(question);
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
                  <button className="btn primary" onClick={() => answer(d, 'accept')}><Icon name="check" /> {kind === 'advance_request' ? t.give : ONLY_SEEN.includes(kind) ? t.seen : t.accept}</button>
                  {kind === 'attendance' && <button className="btn" onClick={() => answer(d, 'accept', { half: true })}>½ {t.acceptHalf}</button>}
                  {kind !== 'injury' && <button className="btn ghost" onClick={() => answer(d, 'reject')}><Icon name="cross" /> {t.reject}</button>}
                </div>
              ) : <span className={`tag ${d.status}`}>{d.status === 'accepted' ? (ONLY_SEEN.includes(kind) ? t.seen : t.acceptedTag) : t.rejectedTag}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
