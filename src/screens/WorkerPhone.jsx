import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { useAiSummary, merged } from '../lib/useAiSummary.js';
import MicButton from '../components/MicButton.jsx';
import { Thread } from './Messages.jsx';
import { parseWorkerQuery, continueWorkerQuery } from '../lib/worker.js';
import { workerReply, speechLang, summaryText, dayText, formatINR } from '../lib/ledger.js';
import { workerMoney } from '../lib/insights.js';
import { MonthCalendar, RunStrip, MoneyBar, Stat, Hero } from '../components/Charts.jsx';
import { api } from '../lib/api.js';
import { think, saidNumbers } from '../lib/brain.js';
import { DISPUTE_KINDS } from '../lib/ledger.js';

const INTENTS = new Set(['summary', 'balance', 'days', 'month_days', 'advance', 'rate', 'payday', 'overtime_q', 'status', 'dispute', 'ask_date', 'ask_kind', 'other_worker', 'noted', 'cancelled', 'help']);
const NEEDS_DATE = new Set(['attendance', 'fullday', 'overtime']);
// The model's answer, checked: a known intent and kind, a real date, and only an amount he said.
function workerIntent(a, text, today, waitingFor) {
  if (!a || !INTENTS.has(a.intent)) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : null;
  const kind = DISPUTE_KINDS.includes(a.kind) ? a.kind : waitingFor?.kind || 'general';
  const amount = saidNumbers(text).has(Math.round(Number(a.amount) || 0)) ? Math.round(Number(a.amount)) : waitingFor?.amount || null;
  const hours = Number(a.hours) > 0 && Number(a.hours) <= 16 ? Number(a.hours) : waitingFor?.hours || null;
  const full = waitingFor?.text ? `${waitingFor.text} · ${text}` : text;
  if (a.intent === 'dispute') {
    const d = date || (NEEDS_DATE.has(kind) ? null : today);
    if (!d || (kind !== 'leave' && d > today)) return { intent: 'ask_date', kind, amount, hours, text: full };
    return { intent: 'dispute', kind, date: d, amount, hours, text: full };
  }
  if (a.intent === 'ask_date') return { intent: 'ask_date', kind, amount, hours, text: full };
  if (a.intent === 'status') return { intent: 'status', date: date && date <= today ? date : today, text };
  return { intent: a.intent, text, ...(a.intent === 'summary' ? { period: a.period === 'month' ? 'month' : 'all' } : {}) };
}

// Simulates a worker's phone: he only listens and speaks, never reads or types.
export default function WorkerPhone({ ctx }) {
  const { db, t, lang, today, voice, say, toast, setDb, listen, isWorker, autoListen } = ctx;
  const ask = useRef(null); // a question the app is waiting on: which day? about what?
  const [wid, setWid] = useState(db.workers[0]?.id);
  const [view, setView] = useState('hisaab'); // the picture first; the chat after he speaks
  const w = db.workers.find((x) => x.id === wid);
  const msgs = db.messages.filter((m) => m.workerId === wid).slice(-12);

  async function onSpeech(text) {
    if (!w) return;
    const waitingFor = ask.current?.wid === wid ? ask.current.q : null;
    // the AI reads his question first; the rules are the backup when it cannot be reached
    const ai = ctx.aiEnabled ? workerIntent(await think('worker', text, { workerId: w.id, waitingFor: waitingFor && { intent: waitingFor.intent, kind: waitingFor.kind || null } }, today), text, today, waitingFor) : null;
    const q = ai || (waitingFor ? continueWorkerQuery(waitingFor, text, today, { self: w }) : parseWorkerQuery(text, today, { self: w }));
    const waiting = q.intent === 'ask_date' || q.intent === 'ask_kind';
    ask.current = waiting ? { wid, q } : null;
    setView('chat'); // he sees the answer as it is said
    try {
      let r = await api('POST', '/api/messages', { workerId: w.id, direction: 'in', text, lang: w.language });
      if (q.intent === 'dispute') {
        r = await api('POST', '/api/disputes', { workerId: w.id, date: q.date, kind: q.kind, amount: q.amount || 0, hours: q.hours || 0, claim: q.text });
      }
      const reply = workerReply(r.state, w, r.skipped || q.intent, today, q);
      r = await api('POST', '/api/messages', { workerId: w.id, direction: 'out', text: reply.text, lang: reply.lang });
      setDb(r.state);
      const finished = await say(reply.text, speechLang(reply.lang));
      if (waiting && autoListen && finished !== false && ask.current) listenNow();
    } catch (e) {
      // said aloud in his language: he may not read the toast
      const m = e.status === 404 ? ctx.t.linkBad : workerReply(db, w, 'sendFail', today).text;
      toast(m); say(m, speechLang(w.language));
    }
  }

  const listenNow = () => listen(onSpeech, { continuous: false, lang: speechLang(w?.language) });

  return (
    <div className="screen phone-screen">
      <h2>{isWorker ? t.start.workerSub : t.phoneTitle}</h2>
      {db.workers.length > 1 && <label className="inline">{t.pickWorker}
        <select value={wid} onChange={(e) => setWid(e.target.value)}>
          {db.workers.map((x) => <option key={x.id} value={x.id}>{lang === 'en' ? x.name : x.nameHi || x.name} · {t.langs[x.language === 'en' ? 'en' : 'hi']}</option>)}
        </select>
      </label>}
      <div className="phone">
        <div className="phone-top"><Icon name="chat" /> Hisaab Bolo · {w ? (lang === 'en' ? w.name : w.nameHi || w.name) : ''}</div>
        <MicButton voice={voice} t={t} size="small" label={t.askByVoice} onStart={listenNow} onText={onSpeech} />
        <div className="seg phone-seg" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'hisaab'} className={view === 'hisaab' ? 'on' : ''} onClick={() => setView('hisaab')}><Icon name="report" /> {t.viz.myAccount}</button>
          <button type="button" role="tab" aria-selected={view === 'chat'} className={view === 'chat' ? 'on' : ''} onClick={() => setView('chat')}><Icon name="chat" /> {t.tabs.messages}</button>
        </div>
        {w && view === 'hisaab' && <MyAccount ctx={ctx} w={w} />}
        {view === 'chat' && <>
          <Thread msgs={msgs} t={t} />
          <div className="phone-samples">
            {t.phoneSamples.map((s) => <button key={s} className="chip" onClick={() => onSpeech(s)}><Icon name="mic" /> {s}</button>)}
          </div>
        </>}
      </div>
    </div>
  );
}

// What a worker who cannot read sees: one big number, a money bar, ticks on a calendar. Every part speaks.
function MyAccount({ ctx, w }) {
  const { db, t, lang, today, say, aiEnabled } = ctx;
  const [period, setPeriod] = useState('month');
  const v = t.viz;
  const sl = speechLang(w.language);
  const all = workerMoney(db, w, 'all', today);
  const p0 = workerMoney(db, w, period, today);
  // the AI works out his numbers and says them in his language; the app's sums check it
  const { loading, ai, ready } = useAiSummary('worker_summary', { workerId: w.id, period, lang: w.language }, db, today, aiEnabled);
  const { v: p, checks } = merged(ai, { days: p0.days, earned: p0.earned, payment: p0.payment, advance: p0.advance, deduction: p0.deduction, due: all.due, owes: all.owes });
  const hear = (x) => say(x, sl);
  const words = () => (typeof ai?.text === 'string' && ai.text.trim() ? ai.text : summaryText(db, w, period, today));
  const speakNext = useRef(false);
  useEffect(() => { if (speakNext.current && ready) { speakNext.current = false; hear(words()); } }); // eslint-disable-line react-hooks/exhaustive-deps
  const head = p.owes ? ['owes', 'warn', formatINR(p.owes), v.owesNow] : p.due ? ['due', 'wait', formatINR(p.due), v.dueNow] : ['clear', 'check', '₹0', v.clear];
  const bar = { ...all, due: p.due, owes: p.owes };
  return (
    <div className="my-account">
      {aiEnabled && <span className="ai-tag center"><Icon name="ai" /> {loading ? v.aiThinking : ai ? v.aiMade : v.aiOff}</span>}
      <Hero tone={head[0]} icon={head[1]} label={head[0] === 'clear' ? v.mineClear : head[3]} value={head[0] === 'clear' ? null : head[2]} sub={head[0] === 'clear' ? v.mineNothing : null} onClick={() => hear(words())}>
        {(checks.due !== undefined || checks.owes !== undefined) && <small className="check"><Icon name="warn" /> {v.checkSays} {formatINR(Math.max(0, all.balance))}{all.owes ? ` / −${formatINR(all.owes)}` : ''}</small>}
      </Hero>
      <div className="card viz-card">
        <h4>{v.moneyGoes}</h4>
        <MoneyBar m={bar} t={t} />
      </div>
      <div className="seg">
        {['week', 'month', 'all'].map((x) => <button type="button" key={x} className={period === x ? 'on' : ''} onClick={() => { setPeriod(x); speakNext.current = true; }}>{v[x]}</button>)}
      </div>
      <div className="kpis">
        <Stat icon="calendar" label={v.daysWord} value={p.days} />
        <Stat icon="wage" tone="earned" label={v.earned} value={formatINR(p.earned)} />
        <Stat icon="cash" tone="paid" label={v.paid} value={formatINR(p.payment)} />
        <Stat icon="coins" tone="advance" label={v.advance} value={formatINR(p.advance)} />
      </div>
      <div className="card viz-card">
        <h4>{v.attendance} <small className="muted-text">· {v.tapDay}</small></h4>
        <MonthCalendar db={db} worker={w} today={today} lang={lang} t={t} onDay={(d) => hear(dayText(db, w, d))} />
      </div>
      <div className="card viz-card">
        <h4>{v.last30}</h4>
        <RunStrip db={db} worker={w} today={today} lang={lang} t={t} say={hear} />
      </div>
    </div>
  );
}
