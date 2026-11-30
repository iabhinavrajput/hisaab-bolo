import { useState } from 'react';
import { speak } from '../lib/voice.js';
import { speechLang } from '../lib/ledger.js';

export default function Messages({ ctx }) {
  const { db, t, lang } = ctx;
  const [sel, setSel] = useState(null);
  const nm = (w) => (lang === 'en' ? w.name : w.nameHi || w.name);
  const last = (id) => [...db.messages].reverse().find((m) => m.workerId === id);
  const workers = [...db.workers].sort((a, b) => (last(b.id)?.at || '').localeCompare(last(a.id)?.at || ''));

  if (sel) {
    const w = db.workers.find((x) => x.id === sel);
    const msgs = db.messages.filter((m) => m.workerId === sel);
    return (
      <div className="screen">
        <button className="btn ghost" onClick={() => setSel(null)}>← {nm(w)}</button>
        <Thread msgs={msgs} t={t} />
      </div>
    );
  }
  return (
    <div className="screen">
      <h2>{t.messagesTitle}</h2>
      <p className="muted-text">{t.simulated}</p>
      <div className="list">
        {workers.map((w) => {
          const m = last(w.id);
          return (
            <button key={w.id} className="lrow" onClick={() => setSel(w.id)}>
              <div><b>{nm(w)}</b><small>{m ? m.text.slice(0, 70) + (m.text.length > 70 ? '…' : '') : t.noMessages}</small></div>
              <div className="right"><small>{m ? new Date(m.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}</small></div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Thread({ msgs, t }) {
  if (!msgs.length) return <p className="muted-text">{t.noMessages}</p>;
  return (
    <div className="thread">
      {msgs.map((m) => (
        <div key={m.id} className={`bubble ${m.direction}`}>
          {m.direction === 'out' && <button className="play" onClick={() => speak(m.text, speechLang(m.lang))} aria-label={t.play}>▶</button>}
          <span>{m.text}</span>
          <small>{new Date(m.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
        </div>
      ))}
    </div>
  );
}
