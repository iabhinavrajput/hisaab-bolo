// Pictures of the khata, for people who would rather look than read.
// Plain SVG and CSS: no chart library. Every picture can also be heard (speaker button or a tap).
import { useState } from 'react';
import { formatINR, addDays } from '../lib/ledger.js';
import { monthGrid, runs, shiftMonth } from '../lib/insights.js';
import Icon, { StatusIcon } from './Icon.jsx';

const loc = (lang) => (lang === 'en' ? 'en-IN' : 'hi-IN');
export const shortDate = (iso, lang) => new Date(iso + 'T12:00:00').toLocaleDateString(loc(lang), { day: 'numeric', month: 'short' });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export function Listen({ onClick, label }) {
  return <button type="button" className="listen" onClick={onClick} aria-label={label} title={label}><Icon name="speak" /></button>;
}

// first letter of a name in a round badge
export function Avatar({ name, tone = '' }) {
  return <span className={`avatar ${tone}`} aria-hidden="true">{[...(name || '?').trim()][0]}</span>;
}

// one number with its label: label on top, the number big, a short note under it
export function Stat({ icon, tone = '', label, value, note, children }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-top"><span>{label}</span><i><Icon name={icon} /></i></div>
      <b>{value}</b>
      {note && <small>{note}</small>}
      {children}
    </div>
  );
}

// The one thing a screen leads with. With money due: the amount, big. All settled: a tick and a short line, no "₹0".
export function Hero({ tone, icon, label, value, sub, onClick, children }) {
  const Tag = onClick ? 'button' : 'div';
  const foot = [children].flat().filter(Boolean);
  return (
    <Tag type={onClick ? 'button' : undefined} className={`hero2 ${tone} ${value == null ? 'calm' : ''}`} onClick={onClick}>
      <span className="hero2-badge"><Icon name={icon} strokeWidth={2.2} /></span>
      <span className="hero2-body">
        <span className="hero2-label">{label}</span>
        {value != null && <b className="hero2-num">{value}</b>}
        {sub && <small className="hero2-sub">{sub}</small>}
      </span>
      {onClick && <em className="hero2-speak"><Icon name="speak" /></em>}
      {foot.length > 0 && <span className="hero2-foot">{foot}</span>}
    </Tag>
  );
}

// "10 of 12 paid up" as a progress track
export function PaidMeter({ clear, total, t, light }) {
  const p = pct(clear, total);
  return (
    <div className={`pmeter ${light ? 'light' : ''}`}>
      <div className="pm-top"><span><Icon name="clear" /> {t.viz.clearOf(clear, total)}</span><b>{p}%</b></div>
      <div className="pm-track" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={clear} aria-label={t.viz.clearOf(clear, total)}>
        <span style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

// A month of ticks and crosses. Tapping a day says what happened on it.
export function MonthCalendar({ db, worker, today, lang, t, onDay }) {
  const [ym, setYm] = useState(today.slice(0, 7));
  const days = monthGrid(db, worker, ym);
  const lead = (new Date(ym + '-01T12:00:00').getDay() + 6) % 7;
  const v = t.viz;
  const count = (s) => days.filter((d) => d.status === s).length;
  const title = new Date(ym + '-15T12:00:00').toLocaleDateString(loc(lang), { month: 'long', year: 'numeric' });
  return (
    <div className="vcal">
      <div className="vcal-head">
        <button type="button" className="icon-btn" onClick={() => setYm(shiftMonth(ym, -1))} aria-label={v.prev}><Icon name="prev" /></button>
        <b>{title}</b>
        <button type="button" className="icon-btn" disabled={ym >= today.slice(0, 7)} onClick={() => setYm(shiftMonth(ym, 1))} aria-label={v.next}><Icon name="next" /></button>
      </div>
      <div className="vcal-counts">
        <span className="full"><StatusIcon status="full" /> {count('full')} <small>{v.full}</small></span>
        <span className="half"><StatusIcon status="half" /> {count('half')} <small>{v.half}</small></span>
        <span className="absent"><StatusIcon status="absent" /> {count('absent')} <small>{v.absent}</small></span>
      </div>
      <div className="vcal-grid">
        {v.dow.map((d, i) => <span key={i} className="dow">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={'e' + i} />)}
        {days.map((d) => {
          const future = d.date > today;
          const s = d.status || 'none';
          return (
            <button type="button" key={d.date} disabled={future} className={`vday ${s} ${d.date === today ? 'today' : ''} ${future ? 'future' : ''}`} onClick={() => onDay?.(d.date)} aria-label={`${Number(d.date.slice(8))} ${v[s] || ''}`} title={`${shortDate(d.date, lang)} · ${v[s] || ''}`}>
              <small>{Number(d.date.slice(8))}</small>
              <i><StatusIcon status={s} /></i>
              <span className="marks">
                {(d.otHours > 0 || d.extra > 0) && <em className="ot" title={v.ot} />}
                {d.money.length > 0 && <em className="coin" title={v.money} />}
                {d.dispute && <em className="flag" />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="vlegend">
        <span><em className="dot coin" />{v.money}</span>
        <span><em className="dot ot" />{v.ot}</span>
      </div>
    </div>
  );
}

// The last 30 days as one strip, and the stretches below it: "came 6 days in a row: 30 Nov – 5 Dec"
export function RunStrip({ db, worker, today, lang, t, say }) {
  const from = addDays(today, -29);
  const att = new Map(db.attendance.filter((a) => a.workerId === worker.id && a.date >= from).map((a) => [a.date, a.status]));
  const cells = Array.from({ length: 30 }, (_, i) => addDays(from, i));
  const v = t.viz;
  const list = runs(db, worker, from, today).filter((r) => r.kind !== 'none').reverse().slice(0, 4);
  const line = (r) => `${r.kind === 'came' ? v.cameFor(r.days) : v.awayFor(r.days)}: ${shortDate(r.from, lang)}${r.from !== r.to ? ` – ${shortDate(r.to, lang)}` : ''}`;
  return (
    <div className="runs">
      <div className="strip" aria-label={v.last30}>
        {cells.map((d) => <span key={d} className={att.get(d) || 'none'} title={`${shortDate(d, lang)} · ${v[att.get(d) || 'none']}`} />)}
      </div>
      <div className="strip-ends"><small>{shortDate(from, lang)}</small><small>{v.todayWord}</small></div>
      <ul className="run-list">
        {list.map((r) => (
          <li key={r.from}>
            <button type="button" className={`run ${r.kind}`} onClick={() => say(line(r))} title={line(r)}>
              <i>{r.kind === 'came' ? <Icon name="check" strokeWidth={2.6} /> : <Icon name="cross" strokeWidth={2.6} />}</i>
              <span><b>{r.days}</b> {v.daysWord}</span>
              <small>{shortDate(r.from, lang)}{r.from !== r.to ? ` – ${shortDate(r.to, lang)}` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// What was earned, split into paid, advance, cut and still due (or taken extra).
// Full size: a tall segmented bar with the amount printed in blocks wide enough for it, and a legend list.
// Compact: a thin bar with no text, for lists that already show the figures.
const PARTS = [['paid', 'payment', 'cash'], ['advance', 'advance', 'coins'], ['cut', 'deduction', 'cut'], ['due', 'due', 'wait']];
export function MoneyBar({ m, t, compact }) {
  const v = t.viz;
  const parts = PARTS.map(([k, f, ico]) => [k, m[f] || 0, ico]).filter((p) => p[1] > 0);
  const total = parts.reduce((x, p) => x + p[1], 0);
  const label = [...parts, ...(m.owes > 0 ? [['owes', m.owes]] : [])].map((p) => `${v[p[0]]} ${formatINR(p[1])}`).join(', ');
  return (
    <div className={`moneybar ${compact ? 'compact' : ''}`}>
      <div className="mbar" role="img" aria-label={label}>
        {parts.map(([k, a]) => {
          const share = a / total;
          return (
            <span key={k} className={k} style={{ flexGrow: share }} title={`${v[k]} ${formatINR(a)} (${pct(a, total)}%)`}>
              {!compact && share >= 0.22 && <em>{formatINR(a)}</em>}
            </span>
          );
        })}
        {!parts.length && <span className="none" style={{ flexGrow: 1 }} />}
        {m.owes > 0 && total > 0 && <i className="earned-line" style={{ left: `${Math.min(100, Math.max(0, (m.earned / total) * 100))}%` }} />}
      </div>
      {!compact && (
        <ul className="mlegend">
          {parts.map(([k, a, ico]) => (
            <li key={k} className={k}><i className="sw" /><Icon name={ico} /><span>{v[k]}</span><b>{formatINR(a)}</b><small>{pct(a, total)}%</small></li>
          ))}
          {m.owes > 0 && <li className="owes"><i className="sw" /><Icon name="warn" /><span>{v.owes}</span><b>{formatINR(m.owes)}</b><small /></li>}
        </ul>
      )}
    </div>
  );
}

// Who came on each of the last days: one stacked column a day, on a light grid. Tap a column to hear it.
export function CrewDaysChart({ days, total, lang, t, say }) {
  const v = t.viz;
  const lastWithData = days.reduce((k, d, i) => (d.full + d.half + d.absent > 0 || d.closed ? i : k), days.length - 1);
  const [sel, setSel] = useState(lastWithData);
  const top = Math.max(total, ...days.map((d) => d.full + d.half + d.absent), 1);
  const ticks = top > 1 ? [0, Math.round(top / 2), top] : [0, top];
  const text = (d) => v.dayCrew(shortDate(d.date, lang), d.full, d.half, d.absent, d.closed);
  const cur = days[sel] || days[days.length - 1];
  return (
    <div className="cchart">
      <div className="cplot">
        <div className="cgrid">
          {ticks.map((k) => <div key={k} className="gline" style={{ bottom: `${(k / top) * 100}%` }}><small>{k}</small></div>)}
        </div>
        <div className="ccols" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
          {days.map((d, i) => {
            const n = d.full + d.half + d.absent;
            return (
              <button type="button" key={d.date} className={`ccol ${i === sel ? 'on' : ''}`} onClick={() => { setSel(i); say(text(d)); }} aria-label={text(d)} title={text(d)}>
                {d.closed ? <span className="cstack closed" style={{ height: '100%' }}><span /></span> : n > 0 && (
                  <span className="cstack" style={{ height: `${(n / top) * 100}%` }}>
                    {d.full > 0 && <span className="full" style={{ flexGrow: d.full }} />}
                    {d.half > 0 && <span className="half" style={{ flexGrow: d.half }} />}
                    {d.absent > 0 && <span className="absent" style={{ flexGrow: d.absent }} />}
                    {i === sel && <b className="ccap">{d.full + d.half}</b>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="cx" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
        {days.map((d, i) => <small key={d.date} className={i === sel ? 'on' : ''}>{Number(d.date.slice(8))}</small>)}
      </div>
      {cur && <p className="creadout"><Icon name="calendar" /> {text(cur)}</p>}
      <div className="vlegend">
        <span><i className="sw full" />{v.full}</span><span><i className="sw half" />{v.half}</span><span><i className="sw absent" />{v.absent}</span>
      </div>
    </div>
  );
}
