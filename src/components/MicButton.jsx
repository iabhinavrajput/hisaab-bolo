import { useEffect, useRef, useState } from 'react';
import { sttSupported } from '../lib/voice.js';

// Big mic: hold to talk, or tap once to start and tap again to stop.
// A text box is always available as a fallback (Firefox, no mic, demo).
// busy: the app is still working out the last thing said (the AI can take a second or two).
export default function MicButton({ voice, onStart, label, hint, t, onText, size = 'big', disabled, busy }) {
  const pressedAt = useRef(0);
  const toggled = useRef(false);
  const joined = useRef(false); // this press joined a session the app had already started
  const [typing, setTyping] = useState(!sttSupported);
  const [draft, setDraft] = useState('');

  const down = (e) => {
    if (disabled || busy || voice.hearing) return;
    e.preventDefault();
    // "listening" on screen, but Chrome never really started: a press starts a fresh session
    if (voice.listening && voice.isAlive && !voice.isAlive() && !voice.interim) {
      joined.current = false;
      voice.setHeld(true);
      pressedAt.current = Date.now();
      toggled.current = false;
      onStart();
      return;
    }
    if (voice.listening) {
      // second tap of tap-to-talk: done
      if (toggled.current) { voice.stop(); toggled.current = false; return; }
      // The app is already listening (it just asked something). Pressing now means
      // "I am talking", never "stop": keep the same session and hold it open.
      voice.setHeld(true);
      pressedAt.current = Date.now();
      joined.current = true;
      return;
    }
    joined.current = false;
    voice.setHeld(true);
    pressedAt.current = Date.now();
    toggled.current = false;
    onStart();
  };
  const up = () => {
    voice.setHeld(false);
    if (!voice.listening || !pressedAt.current) return;
    const heldFor = Date.now() - pressedAt.current;
    pressedAt.current = 0;
    // joined the app's listening: let that session finish as it would have (it ends after the answer)
    // joined the app's own listening: if something was already heard, finish now; if not, let it keep listening
    if (joined.current) { joined.current = false; if (voice.interim) voice.stop(); return; }
    if (heldFor > 450) voice.stop(); // hold-to-talk released
    else toggled.current = true; // short tap: keep listening until next tap
  };

  // a finished session leaves tap mode
  useEffect(() => { if (!voice.listening) toggled.current = false; }, [voice.listening]);

  // After the last heard word, stop by itself: soon in tap mode, later while held.
  useEffect(() => {
    if (!voice.listening || !voice.interim) return undefined;
    // decided when it fires: still held -> wait, else stop
    let timer;
    const tick = () => { if (pressedAt.current) timer = setTimeout(tick, 1000); else voice.stop(); };
    timer = setTimeout(tick, 2500);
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
          className={`mic ${voice.listening ? 'on' : ''} ${voice.listening && !voice.ready ? 'waking' : ''} ${busy || voice.hearing ? 'busy' : ''}`}
          onPointerDown={down}
          onPointerUp={up}
          onPointerLeave={up}
          onPointerCancel={up}
          onContextMenu={(e) => e.preventDefault()}
          disabled={disabled}
          aria-label={label}
          style={{ '--lvl': voice.listening ? voice.level : 0 }}
        >
          <span className="mic-ring" />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z" fill="currentColor" /></svg>
        </button>
      )}
      <div className="mic-label">{busy || voice.hearing ? t.thinking : voice.listening ? (voice.ready ? t.listening : t.micWait) : label}</div>
      {voice.listening && (
        <div className="meter" aria-hidden="true"><div style={{ width: `${Math.round(voice.level * 100)}%` }} /></div>
      )}
      {voice.listening && voice.interim && <div className="interim">“{voice.interim}”</div>}
      {!voice.listening && hint && size === 'big' && <div className="mic-hint">{hint}</div>}
      {voice.log.length > 0 && <pre className="voice-log">{voice.log.join('\n')}</pre>}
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
