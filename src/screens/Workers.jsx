import { useState } from 'react';
import { weekSummary, formatINR, balance, yearDays, attendanceOn } from '../lib/ledger.js';
import { api } from '../lib/api.js';
import { waLink } from './Messages.jsx';

export default function Workers({ ctx }) {
  const { db, t, lang, today, setDb, toast, goTab } = ctx;
  const [open, setOpen] = useState(null);
  const [cert, setCert] = useState(null);
  const [adding, setAdding] = useState(false);
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);
  const workers = db.workers.filter((w) => !w.inactive);

  if (cert) return <Certificate ctx={ctx} w={cert} onClose={() => setCert(null)} />;

  return (
    <div className="screen">
      <div className="row between">
        <h2>{t.workers} ({workers.length})</h2>
        <div className="row">
          <button className="btn small" onClick={() => goTab('today', { listen: true })}>🎤 {t.addWorkerVoice}</button>
          <button className="btn small ghost" onClick={() => setAdding(!adding)}>+ {t.addWorker}</button>
        </div>
      </div>
      {adding && <AddForm t={t} toast={toast} setDb={setDb} onDone={() => setAdding(false)} />}
      <div className="list">
        {workers.map((w) => {
          const s = weekSummary(db, w, today);
          const isOpen = open === w.id;
          return (
            <div key={w.id} className="lrow-wrap">
              <button className="lrow" onClick={() => setOpen(isOpen ? null : w.id)}>
                <div>
                  <b>{nm(w)}</b>
                  <small>{formatINR(w.rate)}/{lang === 'en' ? 'day' : 'दिन'} · {t.langs[w.language]}</small>
                </div>
                <div className="right">
                  <span>{t.thisWeek}: {s.days} {t.days}</span>
                  <b className={s.balance > 0 ? 'due' : ''}>{t.due} {formatINR(Math.max(0, s.balance))}</b>
                </div>
              </button>
              {isOpen && <Detail ctx={ctx} w={w} onCert={() => setCert(w)} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AddForm({ t, toast, setDb, onDone }) {
  const [f, setF] = useState({ name: '', nameHi: '', rate: '', phone: '', language: 'hi' });
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/workers', { ...f, rate: Number(f.rate) });
      setDb(r.state); toast(`${f.name} ✓`); onDone();
    } catch (er) { toast(er.message); }
  };
  return (
    <form className="card add-card" onSubmit={submit}>
      <label>{t.name}<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>{t.nameHi}<input value={f.nameHi} onChange={(e) => setF({ ...f, nameHi: e.target.value })} /></label>
      <label>{t.rate} (₹)<input required inputMode="numeric" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value.replace(/\D/g, '') })} /></label>
      <label>{t.phone}<input inputMode="numeric" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></label>
      <label>{t.language}<select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>{Object.entries(t.langs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <button className="btn primary">{t.add}</button>
    </form>
  );
}

function Detail({ ctx, w, onCert }) {
  const { db, t, today, setDb, toast } = ctx;
  const [rate, setRate] = useState(w.rate);
  const [link, setLink] = useState('');
  const makeLink = async () => {
    try { const r = await api('POST', `/api/workers/${w.id}/link`); setLink(`${window.location.origin}/w/${r.token}`); } catch (e) { toast(e.message); }
  };
  const month = today.slice(0, 7);
  const first = new Date(month + '-01T12:00:00');
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const money = db.money.filter((m) => m.workerId === w.id).slice(-6).reverse();

  const saveField = async (patch) => {
    try { const r = await api('PATCH', `/api/workers/${w.id}`, patch); setDb(r.state); toast('✓'); } catch (e) { toast(e.message); }
  };

  return (
    <div className="detail">
      <h4>{t.calendar}</h4>
      <div className="cal">
        {['सो', 'मं', 'बु', 'गु', 'शु', 'श', 'र'].map((d) => <span key={d} className="dow">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const a = attendanceOn(db, w.id, d);
          return <span key={d} className={`day ${a ? a.status : ''} ${d === today ? 'today' : ''}`} title={a ? t.status[a.status] : ''}>{Number(d.slice(8))}{a?.extra ? '+' : ''}</span>;
        })}
      </div>
      <div className="row wrap">
        <label className="inline">{t.rate} ₹<input inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value.replace(/\D/g, ''))} onBlur={() => Number(rate) !== w.rate && saveField({ rate: Number(rate) })} /></label>
        <label className="inline">{t.language}<select value={w.language} onChange={(e) => saveField({ language: e.target.value })}>{Object.entries(t.langs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <span className="muted-text">{t.phone}: {w.phone || '—'}</span>
      </div>
      <div className="row wrap">
        {!link && <button className="btn small" onClick={makeLink}>🔗 {t.login.makeLink}</button>}
        {link && <a className="btn small primary" href={waLink(w.phone, t.login.linkText(w.nameHi || w.name, link))} target="_blank" rel="noreferrer">WhatsApp</a>}
        {link && <input className="linkbox" readOnly value={link} onFocus={(e) => e.target.select()} />}
      </div>
      {money.length > 0 && (
        <ul className="mini">
          {money.map((m) => <li key={m.id}>{m.date} · {t[m.type]} {formatINR(m.amount)}</li>)}
        </ul>
      )}
      <div className="row">
        <span>{t.totalDue}: <b>{formatINR(Math.max(0, balance(db, w)))}</b></span>
        <button className="btn small" onClick={onCert}>📄 {t.certificate}</button>
      </div>
    </div>
  );
}

function Certificate({ ctx, w, onClose }) {
  const { db, t, lang, today } = ctx;
  const year = today.slice(0, 4);
  const days = yearDays(db, w, year);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${String(i + 1).padStart(2, '0')}`;
    const att = db.attendance.filter((a) => a.workerId === w.id && a.date.startsWith(m));
    return { m, full: att.filter((a) => a.status === 'full').length, half: att.filter((a) => a.status === 'half').length };
  }).filter((x) => x.full || x.half);
  return (
    <div className="screen cert">
      <div className="no-print row between"><button className="btn ghost" onClick={onClose}>← {t.close}</button><button className="btn primary" onClick={() => window.print()}>🖨 {t.print}</button></div>
      <article className="cert-paper">
        <h2>{t.certTitle}</h2>
        <p className="big">{t.certBody(lang === 'en' ? w.name : w.nameHi || w.name, year, days)}</p>
        <table>
          <thead><tr><th>{lang === 'en' ? 'Month' : 'महीना'}</th><th>{t.full}</th><th>{t.half}</th><th>{t.days}</th></tr></thead>
          <tbody>{months.map((x) => <tr key={x.m}><td>{x.m}</td><td>{x.full}</td><td>{x.half}</td><td>{x.full + x.half / 2}</td></tr>)}</tbody>
        </table>
        <p className="small">{lang === 'en' ? 'Worker' : 'मज़दूर'}: {w.name} · {t.phone}: {w.phone || '—'} · {lang === 'en' ? 'Generated' : 'बनाया गया'}: {today}</p>
        <p className="small">{lang === 'en' ? 'Useful as supporting proof of 90+ working days for construction welfare board (BOCW) registration.' : 'निर्माण श्रमिक कल्याण बोर्ड (BOCW) में पंजीकरण के लिए 90+ दिन काम के सहायक प्रमाण के रूप में उपयोगी।'}</p>
        <div className="sign"><span>{lang === 'en' ? 'Thekedar signature' : 'ठेकेदार के हस्ताक्षर'}</span><span>{lang === 'en' ? 'Worker thumb / signature' : 'मज़दूर का अंगूठा / हस्ताक्षर'}</span></div>
      </article>
    </div>
  );
}
