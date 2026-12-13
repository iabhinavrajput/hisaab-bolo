import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import Icon from '../components/Icon.jsx';
import { sttSupported, ttsSupported, voices } from '../lib/voice.js';
import { pickVoice } from '../lib/tts.js';

export default function Settings({ ctx }) {
  const { db, t, lang, setLang, today, setDb, toast, autoListen, setAutoListen, sttLang, setSttLang, inDemo, logout, voicePick, setVoicePick, say } = ctx;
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
            <option value="auto">{t.sttAuto}{db?.ai?.hear ? '' : ` (${t.keyNotSet})`}</option>
            <option value="hi-IN">हिंदी / Hinglish (hi-IN)</option>
            <option value="en-IN">English / Hinglish (en-IN)</option>
          </select>
        </label>
        <label className="inline">{t.voicePick}
          <select value={voicePick} onChange={(e) => { setVoicePick(e.target.value); setTimeout(() => say(t.voiceSample), 50); }}>
            <option value="ai-female" disabled={!db.tts?.enabled}>{t.voiceAiFemale}{db.tts?.enabled ? '' : ` (${t.keyNotSet})`}</option>
            <option value="ai-male" disabled={!db.tts?.enabled}>{t.voiceAiMale}{db.tts?.enabled ? '' : ` (${t.keyNotSet})`}</option>
            <option value="device">{t.voiceDevice}</option>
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
        {inDemo && <button className="btn ghost" onClick={reset}><Icon name="reset" /> {t.reset}</button>}
        {db.account && <p className="muted-text">{db.account.name} · {db.account.phone}</p>}
        {db.account && <button className="btn ghost" onClick={logout}>{t.login.logout}</button>}
      </div>
    </div>
  );
}
