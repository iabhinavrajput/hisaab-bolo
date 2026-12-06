import { useCallback, useEffect, useRef, useState } from 'react';
import { STR } from './lib/i18n.js';
import { useVoice, speak, stopSpeaking } from './lib/voice.js';
import { api, setBook, ownKhata, flushQueue, queuedCount, getAuth, setAuth, setWorkerLink, liveUpdates } from './lib/api.js';
import { todayISO } from './lib/ledger.js';
import Start from './screens/Start.jsx';
import Login from './screens/Login.jsx';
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

// A worker opens /w/<token> from WhatsApp: only his own hisaab, nothing else.
const LINK = (window.location.pathname.match(/^\/w\/([0-9a-f]{24})$/) || [])[1] || null;
if (LINK) setWorkerLink(LINK);

export default function App() {
  const [db, setDb] = useState(null);
  const saved = store.get('hb_mode', null);
  const showDemo = new URLSearchParams(window.location.search).has('demo');
  const [mode, setMode] = useState(LINK ? 'link' : saved === 'demo' && !showDemo ? null : saved); // null = start screen
  const [authed, setAuthed] = useState(Boolean(getAuth()));
  const modeRef = useRef(mode);
  const [err, setErr] = useState('');
  const [lang, setLangState] = useState(store.get('hb_lang', 'hi'));
  const [inDemo, setInDemo] = useState(true);
  const [tab, setTab] = useState(mode === 'worker' || mode === 'link' ? 'phone' : 'today');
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
    if (!m || m === 'worker' || (m === 'boss' && !getAuth())) return;
    try {
      const demo = m === 'demo';
      setBook(demo ? 'demo' : ownKhata());
      const s = await api('GET', '/api/state');
      if (modeRef.current !== m) return; // went back while loading
      if (demo) setBook('demo');
      setInDemo(demo);
      setDb(s);
    } catch (e) {
      if (e.status === 401 && m === 'boss') { setAuth(null); setAuthed(false); return; }
      if (modeRef.current === m) setErr(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load, mode, authed]);
  // Realtime: when this khata changes on another phone, fetch it again and say what is new.
  const [live, setLive] = useState(false);
  const dbRef = useRef(null);
  dbRef.current = db;
  const ready = Boolean(db);
  useEffect(() => {
    if (!ready || !mode || mode === 'worker') return undefined;
    return liveUpdates(async () => {
      try {
        const s = await api('GET', '/api/state');
        const before = dbRef.current;
        if (!before) return;
        const mine = (m) => !before.messages.some((x) => x.id === m.id);
        if (mode === 'link') {
          // a worker cannot read: speak any new message from the thekedar
          const fresh = s.messages.filter((m) => m.direction === 'out' && mine(m));
          if (fresh.length) { const m = fresh[fresh.length - 1]; toast(m.text); speak(m.text, m.lang === 'en' ? 'en-IN' : 'hi-IN'); }
        } else {
          const fresh = s.disputes.filter((d) => d.status === 'open' && !before.disputes.some((x) => x.id === d.id));
          if (fresh.length) {
            const w = s.workers.find((x) => x.id === fresh[fresh.length - 1].workerId);
            const m = t.live.newComplaint(w ? (lang === 'en' ? w.name : w.nameHi || w.name) : '');
            toast(m); say(m);
          }
        }
        setDb(s);
      } catch { /* next change will try again */ }
    }, setLive);
  }, [ready, mode, authed]); // eslint-disable-line react-hooks/exhaustive-deps

  const logout = async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* offline: forget it here anyway */ }
    setAuth(null); setAuthed(false); setDb(null); pickMode(null);
  };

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
        const m = { 'not-allowed': t.micBlocked, 'service-not-allowed': t.micBlocked, unsupported: t.noSpeechApi, network: t.sttNetwork, noisy: t.noisy, 'no-speech': t.noSpeech, 'audio-capture': t.micInUse, busy: t.micBusy, 'language-not-supported': t.noSpeechApi }[code] || t.noSpeech;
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
  // A worker reaches his own hisaab only through the link his thekedar sends.
  if (mode === 'worker') {
    return (
      <div className="app">
        <header>{brand()}<div className="hdr-actions"><button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}>⌂</button>{langBtn}</div></header>
        <main className="screen"><div className="card ask-link"><span className="ico">📱</span><h2>{t.login.noLinkTitle}</h2><p>{t.login.noLink}</p><button className="btn" onClick={() => say(t.login.noLink)}>🔊 {t.play}</button></div></main>
      </div>
    );
  }
  if (mode === 'boss' && !authed) {
    return (
      <div className="app">
        <header>{brand()}<div className="hdr-actions"><button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}>⌂</button>{langBtn}</div></header>
        <main><Login t={t} toast={toast} onDone={() => { setDb(null); setAuthed(true); }} /></main>
        {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      </div>
    );
  }
  if (err) return <div className="boot">⚠ {err}<br /><button className="btn" onClick={() => { setErr(''); load(); }}>Retry</button></div>;
  if (!db) return <div className="boot">{t.app}…</div>;

  const ctx = {
    db, setDb, t, lang, setLang, today, voice, listen, say, toast, goTab,
    pending, clearPending: () => setPending(null), aiEnabled: db.ai?.enabled,
    autoListen, setAutoListen, sttLang, setSttLang, inDemo, isWorker: mode === 'worker' || mode === 'link', logout,
  };
  const openDisputes = db.disputes.filter((d) => d.status === 'open').length;

  const Screen = { today: Today, workers: Workers, settle: Settle, messages: Messages, disputes: Disputes, phone: WorkerPhone, settings: Settings }[tab];

  return (
    <div className="app">
      <header>
        {brand(() => !ctx.isWorker && setTab('today'))}
        <div className="hdr-actions">
          {mode !== 'link' && <button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}>⌂</button>}
          {!ctx.isWorker && <button className={`btn small ${tab === 'phone' ? 'primary' : 'ghost'}`} onClick={() => setTab(tab === 'phone' ? 'today' : 'phone')} aria-label={t.workerPhone} title={t.workerPhone}>📱<span className="wide"> {t.workerPhone}</span></button>}
          {langBtn}
          {!ctx.isWorker && <button className="btn small ghost" onClick={() => setTab('settings')} aria-label={t.settings}>⚙</button>}
        </div>
      </header>
      <div className={`modebar ${inDemo ? '' : 'own'}`}><i className={`live-dot ${live ? 'on' : ''}`} title={live ? t.live.on : t.live.off} />{mode === 'link' ? t.login.yourOwn : inDemo ? t.start.inDemo : `${t.start.inOwn}${db.account ? ` · ${db.account.name}` : ''}`}</div>
      {queued > 0 && <div className="banner">⏳ {t.pendingSync(queued)}</div>}
      <main key={tab}><Screen ctx={ctx} /></main>
      {!ctx.isWorker && <nav>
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
