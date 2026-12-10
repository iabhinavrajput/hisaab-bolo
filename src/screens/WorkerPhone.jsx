import { useRef, useState } from 'react';
import MicButton from '../components/MicButton.jsx';
import { Thread } from './Messages.jsx';
import { parseWorkerQuery, continueWorkerQuery } from '../lib/worker.js';
import { workerReply, speechLang } from '../lib/ledger.js';
import { api } from '../lib/api.js';

// Simulates a worker's phone: he only listens and speaks, never reads or types.
export default function WorkerPhone({ ctx }) {
  const { db, t, lang, today, voice, say, toast, setDb, listen, isWorker, autoListen } = ctx;
  const ask = useRef(null); // a question the app is waiting on: which day? about what?
  const [wid, setWid] = useState(db.workers[0]?.id);
  const w = db.workers.find((x) => x.id === wid);
  const msgs = db.messages.filter((m) => m.workerId === wid).slice(-12);

  async function onSpeech(text) {
    if (!w) return;
    const q = ask.current?.wid === wid ? continueWorkerQuery(ask.current.q, text, today, { self: w }) : parseWorkerQuery(text, today, { self: w });
    const waiting = q.intent === 'ask_date' || q.intent === 'ask_kind';
    ask.current = waiting ? { wid, q } : null;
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
          {db.workers.map((x) => <option key={x.id} value={x.id}>{lang === 'en' ? x.name : x.nameHi || x.name} · {t.langs[x.language]}</option>)}
        </select>
      </label>}
      <div className="phone">
        <div className="phone-top">💬 Hisaab Bolo · {w ? (lang === 'en' ? w.name : w.nameHi || w.name) : ''}</div>
        <MicButton voice={voice} t={t} size="small" label={t.askByVoice} onStart={listenNow} onText={onSpeech} />
        <Thread msgs={msgs} t={t} />
        <div className="phone-samples">
          {t.phoneSamples.map((s) => <button key={s} className="chip" onClick={() => onSpeech(s)}>🎤 {s}</button>)}
        </div>
      </div>
    </div>
  );
}
