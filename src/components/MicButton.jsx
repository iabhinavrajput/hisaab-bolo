import { useEffect, useRef, useState } from 'react';
import { sttSupported } from '../lib/voice.js';

// Big mic: hold to talk, or tap once to start and tap again to stop.
// A text box is always available as a fallback (Firefox, no mic, demo).
export default function MicButton({ voice, onStart, label, hint, t, onText, size = 'big', disabled }) {
  const pressedAt = useRef(0);
  const toggled = useRef(false);
  const [typing, setTyping] = useState(!sttSupported);
  const [draft, setDraft] = useState('');

  const down = (e) => {
    if (disabled) return;
    e.preventDefault();
    if (voice.listening) { voice.stop(); toggled.current = false; return; }
    pressedAt.current = Date.now();
    toggled.current = false;
    onStart();
  };
  const up = () => {
    if (!voice.listening || !pressedAt.current) return;
    const held = Date.now() - pressedAt.current;
    pressedAt.current = 0;
    if (held > 450) voice.stop(); // hold-to-talk released
    else toggled.current = true; // short tap: keep listening until next tap
  };

  // After the last heard word, stop by itself: soon in tap mode, later while held.
  useEffect(() => {
    if (!voice.listening || !voice.interim) return undefined;
    const timer = setTimeout(() => voice.stop(), pressedAt.current ? 6000 : 2500);
    return () => clearTimeout(timer);
  }, [voice.listening, voice.interim]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onText(draft.trim());
    setDraft('');
  };

  return (
    <div className={`mic-wrap ${size}`}>
      {sttSupported && (
        <button
          type="button"
          className={`mic ${voice.listening ? 'on' : ''}`}
          onPointerDown={down}
          onPointerUp={up}
          onPointerLeave={up}
          onContextMenu={(e) => e.preventDefault()}
          disabled={disabled}
          aria-label={label}
          style={{ '--lvl': voice.listening ? voice.level : 0 }}
        >
          <span className="mic-ring" />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z" fill="currentColor" /></svg>
        </button>
      )}
      <div className="mic-label">{voice.listening ? t.listening : label}</div>
      {voice.listening && (
        <div className="meter" aria-hidden="true"><div style={{ width: `${Math.round(voice.level * 100)}%` }} /></div>
      )}
      {voice.listening && voice.interim && <div className="interim">“{voice.interim}”</div>}
      {!voice.listening && hint && size === 'big' && <div className="mic-hint">{hint}</div>}
      {typing ? (
        <form className="type-box" onSubmit={submit}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t.examples[0]} aria-label={t.typeInstead} />
          <button type="submit" className="btn small">{t.send}</button>
        </form>
      ) : (
        <button type="button" className="link" onClick={() => setTyping(true)}>{t.typeInstead}</button>
      )}
    </div>
  );
}
