import MicButton from '../components/MicButton.jsx';
import Icon from '../components/Icon.jsx';
import { translit } from '../lib/translit.js';
import { speak as speakNow } from '../lib/voice.js';
import { think } from '../lib/brain.js';

// First screen: who is using the app? Choose by voice or by tapping.
// The demo khata (8 sample workers) is hidden. It shows only with ?demo in the address,
// as a backup for a presentation.
const SHOW_DEMO = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');

export default function Start({ t, voice, listen, toast, onPick }) {
  // the AI says who is speaking; the rules below are the backup
  const onSpeech = async (text) => {
    const a = await think('start', text);
    if (a && ['boss', 'worker'].includes(a.role)) return onPick(a.role);
    if (a && a.role === 'demo' && SHOW_DEMO) return onPick('demo');
    return onSpeechRules(text);
  };
  const onSpeechRules = (text) => {
    const s = translit(text).toLowerCase();
    // "मैं ठेकेदार नहीं मजदूर हूं": the word after "not" is the answer
    const after = s.split(/\b(?:nahi|nahin|naheen|nahee|not)\b/).pop();
    const worker = /ma[zj]a?d|ma[zj]oo?r|worker|labou?r|lebar|mist(ri|ree)|belda+r|ka+r(i|ee)ga+r|ka+mga+r|kaam ?karne|mera hisa+b|meraa hisa+b|mujhe (apna|mera) hisa+b/;
    const boss = /\bthe+ke|thekedar|contract|maa?lik|munsh|sup(e|a)rva+i?(z|j)|ha+[jz](i|ee)r(i|ee) laga|ma[zj]doo?ro+n? k(i|ee)/;
    // "ठेकेदार साहब ने भेजा है": a worker sent by the thekedar; "मेरे मजदूर का हिसाब": the thekedar
    if (/the+ke.*(ne bhej|bheja|ka link)/.test(s)) return onPick('worker');
    if (/(mere|hamar|my) (ma[zj]a?d|ma[zj]oo?r|worker|labou?r)/.test(s)) return onPick('boss');
    if (worker.test(after) && !boss.test(after)) return onPick('worker');
    if (boss.test(after)) return onPick('boss');
    if (worker.test(s)) return onPick('worker');
    if (SHOW_DEMO && /dem|namoon|namun/.test(s)) return onPick('demo');
    const m = t.startAgain || (SHOW_DEMO ? t.start.mic : t.start.micNoDemo);
    toast(m);
    try { window.speechSynthesis && speakNow(m); } catch { /* no voice */ }
    return undefined;
  };
  return (
    <div className="screen start">
      <h2>{t.start.title}</h2>
      {[['boss', 'boss'], ['worker', 'phone'], ...(SHOW_DEMO ? [['demo', 'play']] : [])].map(([k, icon]) => (
        <button key={k} className={`card start-card ${k}`} onClick={() => onPick(k)}>
          <span className="ico"><Icon name={icon} /></span>
          <span><b>{t.start[k]}</b><small>{t.start[`${k}Sub`]}</small></span>
        </button>
      ))}
      <MicButton voice={voice} t={t} size="small" label={(SHOW_DEMO ? t.start.mic : t.start.micNoDemo)} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />
    </div>
  );
}
