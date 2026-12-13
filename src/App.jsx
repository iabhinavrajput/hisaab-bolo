import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './components/Icon.jsx';
import { STR } from './lib/i18n.js';
import { useVoice, speak, stopSpeaking, setVoicePrefs } from './lib/voice.js';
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
import Summary from './screens/Summary.jsx';

const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } },
};

const TABS = [
  ['today', 'mic'], ['report', 'report'], ['workers', 'worker'], ['settle', 'rupee'], ['messages', 'chat'], ['disputes', 'flag'],
];

// A worker opens /w/<token> from WhatsApp: only his own hisaab, nothing else.
// a link pasted with a trailing slash or in capitals still opens
const LINK = (window.location.pathname.toLowerCase().match(/^\/w\/([0-9a-f]{24})\/?$/) || [])[1] || null;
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
  // 'auto': the AI hears any language (Hindi on an English screen too); else Chrome hears one language
  const [sttLang, setSttLangState] = useState(store.get('hb_stt2', 'auto'));
  // which voice speaks: the natural (AI) woman's or man's voice, or the phone's own
  const [voicePick, setVoicePickState] = useState(store.get('hb_voice', 'ai-female'));
  const setVoicePick = (v) => { setVoicePickState(v); store.set('hb_voice', v); };
  const [queued, setQueued] = useState(queuedCount());
  const voice = useVoice();
  const t = STR[lang];
  const langRef = useRef(lang); // read inside long-lived callbacks (live updates)
  langRef.current = lang;
  const today = todayISO();

  const setLang = (l) => { setLangState(l); store.set('hb_lang', l); if (sttLang !== 'auto') { setSttLangState(l === 'en' ? 'en-IN' : 'hi-IN'); store.set('hb_stt2', l === 'en' ? 'en-IN' : 'hi-IN'); } }; // English screens hear English (auto hears every language)
  // a worker's own link opens in his language (an English-speaking worker gets English screens)
  const ttsOn = Boolean(db?.tts?.enabled);
  useEffect(() => { setVoicePrefs({ ai: ttsOn && voicePick !== 'device', gender: voicePick === 'ai-male' ? 'male' : 'female' }); }, [ttsOn, voicePick]);
  const linkWorker = mode === 'link' ? db?.workers?.[0] : null;
  useEffect(() => { if (linkWorker) setLangState(linkWorker.language === 'en' ? 'en' : 'hi'); }, [linkWorker?.id, linkWorker?.language]); // eslint-disable-line react-hooks/exhaustive-deps
  const setAutoListen = (v) => { setAutoListenState(v); store.set('hb_autolisten', v); };
  const setSttLang = (v) => { setSttLangState(v); store.set('hb_stt2', v); };
  // the start screen has no khata yet: remember whether this server's AI can hear
  const [hearKnown] = useState(store.get('hb_hear', false));
  useEffect(() => { if (db?.ai) store.set('hb_hear', Boolean(db.ai.hear)); }, [db?.ai?.hear]); // eslint-disable-line react-hooks/exhaustive-deps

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
            const L = langRef.current, T = STR[L];
            const m = T.live.newComplaint(w ? (L === 'en' ? w.name : w.nameHi || w.name) : '');
            toast(m); say(m);
          }
        }
        setDb(s);
      } catch { /* next change will try again */ }
    }, (on) => { setLive(on); if (on && queuedCount()) flushQueue().then((r) => { if (r?.state) setDb(r.state); setQueued(queuedCount()); }).catch(() => {}); });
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
    if (navigator.onLine && queuedCount()) onOnline(); // reopened with internet: send what is waiting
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
    const auto = sttLang === 'auto';
    voice.start({
      engine: auto && (db ? db.ai?.hear : hearKnown) ? 'ai' : 'chrome',
      screen: lang,
      lang: opts.lang || (auto ? (lang === 'en' ? 'en-IN' : 'hi-IN') : sttLang),
      continuous: opts.continuous ?? true,
      onFinal: handler,
      onError: (code) => {
        const m = { 'not-allowed': t.micBlocked, 'service-not-allowed': t.micBlocked, unsupported: t.noSpeechApi, network: t.sttNetwork, noisy: t.noisy, 'no-speech': t.noSpeech, 'audio-capture': t.micInUse, busy: t.micBusy, again: t.earsAgain, 'language-not-supported': t.noSpeechApi }[code] || t.noSpeech;
        toast(m);
        if (['noisy', 'no-speech', 'network', 'not-allowed', 'audio-capture', 'busy', 'again'].includes(code)) speak(m, lang === 'en' ? 'en-IN' : 'hi-IN'); // spoken, for those who cannot read
      },
    });
  }, [voice, sttLang, t, toast, lang, db, hearKnown]);

  // a new screen stops the old screen's listening and speech, so its question never answers here
  const goTab = (name, p = null) => { if (name !== tab) { voice.cancel(); stopSpeaking(); window.scrollTo(0, 0); } setPending(p ? (typeof p === 'string' ? { text: p } : p) : null); setTab(name); };

  const langBtn = <button className="btn small ghost" onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')} aria-label="language">{lang === 'hi' ? 'EN' : 'हि'}</button>;
  const brand = (onClick) => (
    <div className="brand" onClick={onClick}>
      <span className="logo">हि</span>
      <div><h1>{t.app}</h1><small className="wide">{t.tagline}</small></div>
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
        <header>{brand()}<div className="hdr-actions"><button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}><Icon name="home" /></button>{langBtn}</div></header>
        <main className="screen"><div className="card ask-link"><span className="ico"><Icon name="phone" /></span><h2>{t.login.noLinkTitle}</h2><p>{t.login.noLink}</p><button className="btn" onClick={() => say(t.login.noLink)}><Icon name="speak" /> {t.play}</button></div></main>
      </div>
    );
  }
  if (mode === 'boss' && !authed) {
    return (
      <div className="app">
        <header>{brand()}<div className="hdr-actions"><button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}><Icon name="home" /></button>{langBtn}</div></header>
        <main><Login t={t} toast={toast} onDone={() => { setDb(null); setAuthed(true); }} /></main>
        {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      </div>
    );
  }
  if (err) {
    // a worker cannot read: the problem is said aloud, in his language
    const m = mode === 'link' ? t.linkBad : err;
    return <div className="boot"><Icon name="warn" /> {m}<br /><div className="row center"><button className="btn" onClick={() => speak(m, lang === 'en' ? 'en-IN' : 'hi-IN')}><Icon name="speak" /></button><button className="btn" onClick={() => { setErr(''); load(); }}>{t.retry}</button></div></div>;
  }
  if (!db) return <div className="boot">{t.app}…</div>;

  const ctx = {
    db, setDb, t, lang, setLang, today, voice, listen, say, toast, goTab, voicePick, setVoicePick,
    pending, clearPending: () => setPending(null), aiEnabled: db.ai?.enabled,
    autoListen, setAutoListen, sttLang, setSttLang, inDemo, isWorker: mode === 'worker' || mode === 'link', logout,
  };
  const openDisputes = db.disputes.filter((d) => d.status === 'open').length;

  const Screen = { today: Today, report: Summary, workers: Workers, settle: Settle, messages: Messages, disputes: Disputes, phone: WorkerPhone, settings: Settings }[tab];

  return (
    <div className="app">
      <header>
        {brand(() => !ctx.isWorker && setTab('today'))}
        <div className="hdr-actions">
          {mode !== 'link' && <button className="btn small ghost" onClick={() => pickMode(null)} aria-label={t.start.home} title={t.start.home}><Icon name="home" /></button>}
          {!ctx.isWorker && <button className={`btn small ${tab === 'phone' ? 'primary' : 'ghost'}`} onClick={() => goTab(tab === 'phone' ? 'today' : 'phone')} aria-label={t.workerPhone} title={t.workerPhone}><Icon name="phone" /><span className="wide"> {t.workerPhone}</span></button>}
          {langBtn}
          {!ctx.isWorker && <button className="btn small ghost" onClick={() => goTab('settings')} aria-label={t.settings}><Icon name="gear" /></button>}
        </div>
      </header>
      <div className={`modebar ${inDemo ? '' : 'own'}`}><i className={`live-dot ${live ? 'on' : ''}`} title={live ? t.live.on : t.live.off} />{mode === 'link' ? t.login.yourOwn : inDemo ? t.start.inDemo : `${t.start.inOwn}${db.account ? ` · ${db.account.name}` : ''}`}</div>
      {queued > 0 && <div className="banner"><Icon name="wait" /> {t.pendingSync(queued)}</div>}
      <main key={tab}><Screen ctx={ctx} /></main>
      {!ctx.isWorker && <nav>
        {TABS.map(([k, icon]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => goTab(k)}>
            <span className="ico"><Icon name={icon} /></span>
            <span>{t.tabs[k]}</span>
            {k === 'disputes' && openDisputes > 0 && <em className="badge">{openDisputes}</em>}
          </button>
        ))}
      </nav>}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}
