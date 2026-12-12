import { useEffect, useRef, useState } from 'react';
import { useAiSummary, merged } from '../lib/useAiSummary.js';
import { formatINR } from '../lib/ledger.js';
import Icon from '../components/Icon.jsx';
import { crewMoney, crewDays } from '../lib/insights.js';
import { MoneyBar, PaidMeter, CrewDaysChart, Listen, Stat, Avatar, Hero } from '../components/Charts.jsx';

// The contractor's whole picture: what he gave, who is paid up, what he still owes.
export default function Summary({ ctx }) {
  const { db, t, lang, today, say, goTab, pending, clearPending, aiEnabled } = ctx;
  const [period, setPeriod] = useState('all');
  const v = t.viz;
  const c0 = crewMoney(db, today, period);
  const all0 = period === 'all' ? c0 : crewMoney(db, today, 'all');
  // the AI works out the totals and the words; the app's own sums are shown until then, and check it
  const { loading, ai, ready } = useAiSummary('crew_summary', { lang: lang === 'en' ? 'en' : 'hi', period }, db, today, aiEnabled);
  const { v: sum, checks } = merged(ai, { given: c0.given, paid: c0.paid, advance: c0.advance, earned: c0.earned, due: all0.due, owed: all0.owed, total: all0.total, clear: all0.clear, withDue: all0.withDue, withOwe: all0.withOwe });
  const c = { ...c0, given: sum.given, paid: sum.paid, advance: sum.advance, earned: sum.earned };
  const all = { ...all0, due: sum.due, owed: sum.owed, total: sum.total, clear: sum.clear, withDue: sum.withDue, withOwe: sum.withOwe };
  const aiRow = (id) => (Array.isArray(ai?.rows) ? ai.rows.find((r) => r?.id === id) : null);
  const days = crewDays(db, today, 14);
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);
  const words = () => (typeof ai?.text === 'string' && ai.text.trim() ? ai.text : v.crewSay(v.whenWord[period], { ...c, due: all.due, owed: all.owed, withDue: all.withDue, withOwe: all.withOwe, clear: all.clear }, formatINR));
  const sayAll = () => say(words());
  const check = (k) => (k in checks ? <small className="check"><Icon name="warn" /> {v.checkSays} {k === 'total' || k === 'clear' || k.startsWith('with') ? checks[k] : formatINR(checks[k])}</small> : null);

  // "पूरा हिसाब बताओ" on the Today mic lands here and is answered aloud (in the AI's words, once ready)
  const speakWhenReady = useRef(false);
  useEffect(() => {
    if (pending?.speak) { clearPending(); speakWhenReady.current = true; } else if (pending) clearPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (speakWhenReady.current && ready) { speakWhenReady.current = false; sayAll(); } }); // eslint-disable-line react-hooks/exhaustive-deps
  // the AI's words can take a while: after 4 seconds the app's own words are spoken instead of silence
  useEffect(() => {
    const id = setTimeout(() => { if (speakWhenReady.current) { speakWhenReady.current = false; sayAll(); } }, 4000);
    return () => clearTimeout(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="screen report">
      <div className="row between">
        <h2><Icon name="report" /> {v.report} {aiEnabled && <span className="ai-tag"><Icon name="ai" /> {loading ? v.aiThinking : ai ? v.aiMade : v.aiOff}</span>}</h2>
        <button type="button" className="btn primary small" onClick={sayAll}><Icon name="speak" /> {v.listen}</button>
      </div>
      <div className="seg" role="tablist">
        {['week', 'month', 'all'].map((p) => <button type="button" key={p} role="tab" aria-selected={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{v[p]}</button>)}
      </div>

      {all.due > 0 ? (
        <Hero tone="due" icon="wait" label={v.toPay} value={formatINR(all.due)} sub={`${v.peopleToPay(all.withDue)}${all.owed > 0 ? ` · ${v.owedBack} ${formatINR(all.owed)}` : ''}`}>
          {check('due')}
          <PaidMeter clear={all.clear} total={all.total} t={t} />
        </Hero>
      ) : (
        <Hero tone="clear" icon="check" label={v.allPaid} sub={`${v.clearOf(all.clear, all.total)} · ${all.owed > 0 ? `${v.owedBack} ${formatINR(all.owed)}` : v.nothingDue}`}>
          {check('due')}
        </Hero>
      )}

      <div className="kpis">
        <Stat icon="cash" tone="paid" label={v.given} value={formatINR(c.given)} note={v.whenWord[period]}>{check('given')}</Stat>
        <Stat icon="wage" tone="earned" label={v.wageBill} value={formatINR(c.earned)} note={v.whenWord[period]}>{check('earned')}</Stat>
        <Stat icon="coins" tone="advance" label={v.advance} value={formatINR(c.advance)} note={`${v.paid} ${formatINR(c.paid)}`} />
        <Stat icon="warn" tone="owes" label={v.owedBack} value={formatINR(all.owed)} note={v.people(all.withOwe)}>{check('owed')}</Stat>
      </div>

      <div className="card viz-card">
        <h4>{v.moneyGoes}</h4>
        <MoneyBar m={{ payment: (period === 'all' ? c : all0).paid, advance: (period === 'all' ? c : all0).advance, deduction: all0.deduction, due: all.due, owes: all.owed, earned: (period === 'all' ? c : all0).earned }} t={t} />
      </div>

      <div className="card viz-card">
        <h4>{v.crewTitle}</h4>
        <CrewDaysChart days={days} total={c.total} lang={lang} t={t} say={say} />
      </div>

      <div className="card viz-card">
        <h4>{v.perWorker}</h4>
        <ul className="who-list">
          {all.rows.map(({ w, m: m0 }) => { const r = aiRow(w.id); const { v: m } = merged(r, m0); const tone = m.owes ? 'owes' : m.due ? 'due' : 'clear'; return (
            <li key={w.id}>
              <button type="button" className="who" onClick={() => goTab('workers', { open: w.id })}>
                <Avatar name={nm(w)} tone={tone} />
                <span className="who-mid">
                  <span className="who-top">
                    <b>{nm(w)}</b>
                    <span className={`who-amt ${tone}`}>{m.owes ? <><Icon name="warn" />{formatINR(m.owes)}</> : m.due ? formatINR(m.due) : <><Icon name="check" />{v.clear}</>}</span>
                  </span>
                  <MoneyBar m={m} t={t} compact />
                </span>
              </button>
              <Listen label={v.listen} onClick={() => say(v.workerSay(nm(w), m, formatINR))} />
            </li>
          ); })}
        </ul>
        <div className="vlegend">
          <span><i className="sw paid" />{v.paid}</span><span><i className="sw advance" />{v.advance}</span><span><i className="sw due" />{v.due}</span><span><i className="sw owes" />{v.owes}</span>
        </div>
      </div>
    </div>
  );
}
