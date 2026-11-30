import { useCallback, useEffect, useRef, useState } from 'react';
import { STR } from './lib/i18n.js';
import { useVoice, speak, stopSpeaking } from './lib/voice.js';
import { api, setBook, ownKhata, flushQueue, queuedCount } from './lib/api.js';
import { todayISO } from './lib/ledger.js';
import Start from './screens/Start.jsx';
import Today from './screens/Today.jsx';
import Workers from './screens/Workers.jsx';
import Settle from './screens/Settle.jsx';
import Messages from './screens/Messages.jsx';
import Disputes from './screens/Disputes.jsx';
import WorkerPhone from './screens/WorkerPhone.jsx';
import Settings from './screens/Settings.jsx';

const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } },
};

const TABS = [
  ['today', '🎤'], ['workers', '👷'], ['settle', '₹'], ['messages', '💬'], ['disputes', '⚑'],
];

export default function App() {
  const [db, setDb] = useState(null);
  const [mode, setMode] = useState(store.get('hb_mode', null)); // null = start screen
  const modeRef = useRef(mode);
  const [err, setErr] = useState('');
  const [lang, setLangState] = useState(store.get('hb_lang', 'hi'));
  const [inDemo, setInDemo] = useState(true);
  const [tab, setTab] = useState(mode === 'worker' ? 'phone' : 'today');
  const [pending, setPending] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [autoListen, setAutoListenState] = useState(store.get('hb_autolisten', true));
  const [sttLang, setSttLangState] = useState(store.get('hb_stt', 'hi-IN'));
  const [queued, setQueued] = useState(queuedCount());
  const voice = useVoice();
  const t = STR[lang];
  const today = todayISO();

  const setLang = (l) => { setLangState(l); store.set('hb_lang', l); };
  const setAutoListen = (v) => { setAutoListenState(v); store.set('hb_autolisten', v); };
  const setSttLang = (v) => { setSttLangState(v); store.set('hb_stt', v); };

  // A thekedar opens their own khata; a worker too, or the demo while it has no workers.
  const load = useCallback(async () => {
    const m = modeRef.current;
    if (!m) return;
    try {
      setBook(m === 'demo' ? 'demo' : ownKhata());
      let s = await api('GET', '/api/state');
      let demo = m === 'demo';
      if (m === 'worker' && !s.workers.length) { demo = true; s = await api('GET', '/api/state', null, 'demo'); }
      if (modeRef.current !== m) return; // went back while loading
      if (demo) setBook('demo');
      setInDemo(demo);
      setDb(s);
    } catch (e) { if (modeRef.current === m) setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load, mode]);

  const pickMode = (m) => {
    voice.cancel();
    stopSpeaking();
    modeRef.current = m;
    store.set('hb_mode', m);
    setDb(null); setErr(''); setPending(null);
    setTab(m === 'worker' ? 'phone' : 'today');
    setMode(m);
  };

  useEffect(() => {
    const onOnline = async () => {
      const r = await flushQueue();
      if (r?.state) setDb(r.state);
      setQueued(queuedCount());
    };
    window.addEventListener('online', onOnline);
    const iv = setInterval(() => setQueued(queuedCount()), 3000);
    return () => { window.removeEventListener('online', onOnline); clearInterval(iv); };
  }, []);

  const toast = useCallback((m) => {
    setToastMsg(m);
    clearTimeout(window.__hbToast);
    window.__hbToast = setTimeout(() => setToastMsg(''), 4200);
  }, []);

  const say = useCallback((text, l) => speak(text, l || (lang === 'en' ? 'en-IN' : 'hi-IN')), [lang]);

  const listen = useCallback((handler, opts = {}) => {
    voice.start({
      lang: opts.lang || sttLang,
      continuous: opts.continuous ?? true,
      onFinal: handler,
      onError: (code) => {
        const m = { 'not-allowed': t.micBlocked, 'service-not-allowed': t.micBlocked, unsupported: t.noSpeechApi, network: t.sttNetwork, noisy: t.noisy, 'no-speech': t.noSpeech, 'audio-capture': t.micBlocked }[code] || t.noSpeech;
        toast(m);
        if (code === 'noisy' || code === 'no-speech') speak(m, lang === 'en' ? 'en-IN' : 'hi-IN');
      },
    });
  }, [voice, sttLang, t, toast, lang]);

  const goTab = (name, p = null) => { setPending(p ? (typeof p === 'string' ? { text: p } : p) : null); setTab(name); };

  const langBtn = <button className="btn small ghost" onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')} aria-label="language">{lang === 'hi' ? 'EN' : 'हि'}</button>;
  const brand = (onClick) => (
    <div className="brand" onClick={onClick}>
      <span className="logo">हि</span>
      <div><h1>{t.app}</h1><small>{t.tagline}</small></div>
    </div>
  );

  if (!mode) {
    return (
      <div className="app">
        <header>{brand()}<div className="hdr-actions">{langBtn}</div></header>
        <main><Start t={t} voice={voice} listen={listen} toast={toast} onPick={pickMode} /></main>
        {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      </div>
    );
  }
  if (err) return <div className="boot">⚠ {err}<br /><button className="btn" onClick={() => { setErr(''); load(); }}>Retry</button></div>;
  if (!db) return <div className="boot">{t.app}…</div>;

  const ctx = {
    db, setDb, t, lang, setLang, today, voice, listen, say, toast, goTab,
    pending, clearPending: () => setPending(null), aiEnabled: db.ai?.enabled,
    autoListen, setAutoListen, sttLang, setSttLang, inDemo, isWorker: mode === 'worker',
  };
  const openDisputes = db.disputes.filter((d) => d.status === 'open').length;

  const Screen = { today: Today, workers: Workers, settle: Settle, messages: Messages, disputes: Disputes, phone: WorkerPhone, settings: Settings }[tab];

  return (
    <div className="app">
      <header>
        {brand(() => mode !== 'worker' && setTab('today'))}
        <div className="hdr-actions">
          <button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}>⌂</button>
          {mode !== 'worker' && <button className={`btn small ${tab === 'phone' ? 'primary' : 'ghost'}`} onClick={() => setTab(tab === 'phone' ? 'today' : 'phone')} aria-label={t.workerPhone} title={t.workerPhone}>📱<span className="wide"> {t.workerPhone}</span></button>}
          {langBtn}
          {mode !== 'worker' && <button className="btn small ghost" onClick={() => setTab('settings')} aria-label={t.settings}>⚙</button>}
        </div>
      </header>
      <div className={`modebar ${inDemo ? '' : 'own'}`}>{mode === 'worker' && inDemo ? t.start.workerDemo : inDemo ? t.start.inDemo : t.start.inOwn}</div>
      {queued > 0 && <div className="banner">⏳ {t.pendingSync(queued)}</div>}
      <main key={tab}><Screen ctx={ctx} /></main>
      {mode !== 'worker' && <nav>
        {TABS.map(([k, icon]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => goTab(k)}>
            <span className="ico">{icon}</span>
            <span>{t.tabs[k]}</span>
            {k === 'disputes' && openDisputes > 0 && <em className="badge">{openDisputes}</em>}
          </button>
        ))}
      </nav>}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}
