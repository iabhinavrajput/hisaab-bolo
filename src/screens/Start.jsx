import MicButton from '../components/MicButton.jsx';
import { translit } from '../lib/translit.js';

// First screen: who is using the app? Choose by voice or by tapping.
export default function Start({ t, voice, listen, toast, onPick }) {
  const onSpeech = (text) => {
    const s = translit(text).toLowerCase();
    if (/the+k|contract/.test(s)) return onPick('boss');
    if (/ma[zj]a?d|worker|labou?r/.test(s)) return onPick('worker');
    if (/dem|namoon|namun/.test(s)) return onPick('demo');
    return toast(t.start.mic);
  };
  return (
    <div className="screen start">
      <h2>{t.start.title}</h2>
      {[['boss', '👷‍♂️'], ['worker', '📱'], ['demo', '▶️']].map(([k, icon]) => (
        <button key={k} className={`card start-card ${k}`} onClick={() => onPick(k)}>
          <span className="ico">{icon}</span>
          <span><b>{t.start[k]}</b><small>{t.start[`${k}Sub`]}</small></span>
        </button>
      ))}
      <MicButton voice={voice} t={t} size="small" label={t.start.mic} onStart={() => listen(onSpeech, { continuous: false })} onText={onSpeech} />
    </div>
  );
}
