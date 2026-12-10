import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { sttSupported, ttsSupported, voices } from '../lib/voice.js';
import { pickVoice } from '../lib/tts.js';

export default function Settings({ ctx }) {
  const { db, t, lang, setLang, today, setDb, toast, autoListen, setAutoListen, sttLang, setSttLang, inDemo, logout } = ctx;
  const [hiVoice, setHiVoice] = useState('…');
  useEffect(() => { voices().then((v) => setHiVoice(pickVoice(v, 'hi-IN')?.name || `✗ (${v.length} voices)`)); }, []);
  const toggleMsgs = async () => {
    const r = await api('POST', '/api/settings', { autoMessages: !db.settings.autoMessages });
    setDb(r.state);
  };
  const reset = async () => {
    const r = await api('POST', '/api/reset', { today });
    setDb(r.state); toast(t.resetDone);
  };
  return (
    <div className="screen">
      <h2>{t.settings}</h2>
      <div className="card settings">
        <label className="inline">{t.language}
          <select value={lang} onChange={(e) => setLang(e.target.value)}><option value="hi">हिंदी</option><option value="en">English</option></select>
        </label>
        <label className="inline">{lang === 'en' ? 'Speech recognition language' : 'आवाज़ पहचान की भाषा'}
          <select value={sttLang} onChange={(e) => setSttLang(e.target.value)}>
            <option value="hi-IN">हिंदी / Hinglish (hi-IN)</option>
            <option value="en-IN">English / Hinglish (en-IN)</option>
          </select>
        </label>
        <label className="inline">{t.otRate}
          <select value={db.settings.otRate || 2} onChange={async (e) => { const r = await api('POST', '/api/settings', { otRate: Number(e.target.value) }); setDb(r.state); }}>
            <option value={2}>{t.otTwo}</option>
            <option value={1}>{t.otOne}</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={db.settings.autoMessages} onChange={toggleMsgs} /> {t.autoMessages}</label>
        <label className="check"><input type="checkbox" checked={autoListen} onChange={(e) => setAutoListen(e.target.checked)} /> {t.autoListen}</label>
        <p><b>{t.ai}:</b> {db.ai?.enabled ? t.aiOn : t.aiOff}</p>
        <p className="muted-text">{lang === 'en' ? 'Speech-to-text' : 'आवाज़ पहचान'}: {sttSupported ? 'Web Speech API ✓' : (lang === 'en' ? '✗ (use Chrome / Edge)' : '✗ (Chrome या Edge खोलें)')} · {lang === 'en' ? 'Text-to-speech' : 'बोलकर सुनाना'}: {ttsSupported ? '✓' : '✗'} · {lang === 'en' ? 'Hindi voice' : 'हिंदी आवाज़'}: {hiVoice} · {lang === 'en' ? 'Data' : 'डेटा'}: {db.storage === 'postgres' ? 'Postgres' : (lang === 'en' ? 'JSON files' : 'JSON फ़ाइलें')}</p>
        {inDemo && <button className="btn ghost" onClick={reset}>↺ {t.reset}</button>}
        {db.account && <p className="muted-text">{db.account.name} · {db.account.phone}</p>}
        {db.account && <button className="btn ghost" onClick={logout}>{t.login.logout}</button>}
      </div>
    </div>
  );
}
