// Browser speech in and out. Uses the Web Speech API built into Chrome/Edge:
// no API key, Hindi (hi-IN) supported. Also runs a live mic level meter so the
// app can tell "too noisy" apart from "nothing said".
import { useCallback, useEffect, useRef, useState } from 'react';
import { speechPlan } from './tts.js';

export const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
export const sttSupported = Boolean(SR);
export const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

// Phones: no separate level meter. A second open microphone next to speech
// recognition makes Android Chrome miss words or stop hearing.
const isTouch = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const DEBUG = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');

// Joins final results. Android Chrome sometimes sends the whole sentence again
// ("gopal" then "gopal aaya"): keep the longer one instead of both.
export function addFinal(finals, text) {
  const t = text.trim();
  if (!t) return finals;
  const last = finals[finals.length - 1];
  if (last && t.startsWith(last)) return [...finals.slice(0, -1), t];
  if (last && last.startsWith(t)) return finals;
  return [...finals, t];
}

export function useVoice() {
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false); // the microphone is really on: speak now
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState(0);
  const [log, setLog] = useState([]);
  const rec = useRef(null);
  const meter = useRef(null);
  const handlers = useRef({});
  const held = useRef(false);
  const note = (...a) => { if (DEBUG) setLog((l) => [...l.slice(-9), `${new Date().toLocaleTimeString('en-IN')} ${a.join(' ')}`]); };

  const stopMeter = () => {
    const m = meter.current;
    if (!m) return;
    cancelAnimationFrame(m.raf);
    m.stream.getTracks().forEach((t) => t.stop());
    m.ctx.close().catch(() => {});
    meter.current = null;
    setLevel(0);
  };

  const startMeter = async () => {
    if (isTouch || meter.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const m = { stream, ctx, raf: 0, sum: 0, n: 0, loud: 0 };
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let s = 0;
        for (const v of buf) { const x = (v - 128) / 128; s += x * x; }
        const rms = Math.min(1, Math.sqrt(s / buf.length) * 4);
        m.sum += rms; m.n++; if (rms > 0.35) m.loud++;
        setLevel(rms);
        m.raf = requestAnimationFrame(tick);
      };
      tick();
      meter.current = m;
    } catch {
      /* meter is optional */
    }
  };

  const finish = () => {
    rec.current = null;
    setListening(false);
    setReady(false);
    setInterim('');
    stopMeter();
  };

  const stop = useCallback(() => {
    held.current = false;
    try { rec.current?.stop(); } catch { /* already stopped */ }
  }, []);

  // Stop and throw away whatever was heard (used when leaving a screen).
  const cancel = useCallback(() => {
    held.current = false;
    const r = rec.current;
    rec.current = null;
    try { r?.abort(); } catch { /* already stopped */ }
    finish();
  }, []);

  // The mic button tells us while it is pressed: Chrome stops on a pause,
  // but a person still holding the button is not done, so we listen again.
  const setHeld = useCallback((v) => { held.current = v; }, []);

  // One listening session. Retries by itself when Chrome refuses to start
  // (another session was still closing) instead of failing without a word.
  const begin = (opts, attempt, carry = []) => {
    const r = new SR();
    r.lang = opts.lang;
    r.continuous = opts.continuous;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let finals = carry;
    let live = '';
    let errored = null;
    let gotAudio = false;
    // "Speak now": on the first of Chrome's start signal, its audio signal, or 0.8 s.
    // Some Chrome builds never send audiostart, so it cannot be the only signal.
    let told = false;
    const markReady = (why) => {
      if (told || rec.current !== r) return;
      told = true;
      note('ready', why);
      setReady(true);
      if (isTouch) navigator.vibrate?.(30); // a small buzz: speak now
    };
    r.onstart = () => markReady('start');
    r.onaudiostart = () => { gotAudio = true; markReady('audio'); };
    setTimeout(() => markReady('timer'), 800);
    r.onspeechstart = () => note('speech');
    r.onresult = (e) => {
      if (rec.current !== r) return;
      live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finals = addFinal(finals, res[0].transcript);
        else live += res[0].transcript;
      }
      setInterim([...finals, live].join(' ').trim());
    };
    r.onerror = (e) => { errored = e.error; note('error', e.error); };
    r.onend = () => {
      note('end', errored || '', `heard=${finals.length || live ? 'yes' : 'no'}`);
      if (rec.current !== r) return; // replaced or cancelled
      const text = [...finals, live].join(' ').trim();
      // A pause while the button is still held: keep listening, keep what was heard.
      if (held.current && (!errored || errored === 'no-speech')) { begin(opts, 0, addFinal(finals, live)); return; }
      // Chrome refused to start or dropped the mic before any sound: try again quietly.
      if (!text && !gotAudio && !told && attempt < 2 && (errored === 'aborted' || errored === 'audio-capture' || !errored)) {
        setTimeout(() => { if (rec.current === r) begin(opts, attempt + 1); }, 300);
        return;
      }
      const m = meter.current;
      const loudShare = m && m.n ? m.loud / m.n : 0;
      finish();
      if (text) handlers.current.onFinal?.(text, {});
      else if (errored && errored !== 'no-speech' && errored !== 'aborted') handlers.current.onError?.(errored);
      else handlers.current.onError?.(loudShare > 0.3 ? 'noisy' : 'no-speech');
    };
    rec.current = r;
    note('start', attempt ? `retry ${attempt}` : '');
    try {
      r.start();
    } catch (e) {
      note('start failed', e.name);
      if (attempt < 2) setTimeout(() => { if (rec.current === r) begin(opts, attempt + 1, finals); }, 300);
      else { finish(); handlers.current.onError?.('busy'); }
    }
  };

  const start = useCallback(({ lang = 'hi-IN', continuous = true, onFinal, onError } = {}) => {
    if (!SR) { onError?.('unsupported'); return; }
    window.speechSynthesis?.cancel();
    handlers.current = { onFinal, onError };
    setListening(true);
    setReady(false);
    setInterim('');
    startMeter();
    const prev = rec.current;
    rec.current = null; // events of the old session are ignored from now on
    if (!prev) { begin({ lang, continuous }, 0); return; }
    // Chrome allows one session at a time: wait until the old one has really ended.
    let started = false;
    const go = () => { if (!started) { started = true; begin({ lang, continuous }, 0); } };
    prev.addEventListener('end', go, { once: true });
    try { prev.abort(); } catch { go(); }
    setTimeout(go, 400);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { try { rec.current?.abort(); } catch { /* noop */ } stopMeter(); }, []);

  return { listening, ready, interim, level, log, start, stop, cancel, setHeld };
}

// Chrome loads voices late: the first call often returns an empty list. Wait for it,
// and never remember an empty list.
export function voices() {
  if (!ttsSupported) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener?.('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}
voices(); // start loading at app start, so the first question already has its voice

// Speak text aloud; resolves when finished (or after a safety timeout).
// Resolves false if it was cut off, for example because the user started talking.
export async function speak(text, lang = 'hi-IN') {
  if (!ttsSupported || !text) return;
  const list = await voices();
  speechSynthesis.cancel();
  return new Promise((resolve) => {
    const plan = speechPlan(text, lang, list);
    const u = new SpeechSynthesisUtterance(plan.text);
    u.lang = plan.lang;
    if (plan.voice) u.voice = plan.voice;
    u.rate = 0.95;
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    u.onend = () => finish(true);
    u.onerror = (e) => finish(!['interrupted', 'canceled'].includes(e.error));
    setTimeout(() => finish(true), Math.min(20000, 1500 + text.length * 90));
    speechSynthesis.speak(u);
  });
}

export const stopSpeaking = () => ttsSupported && speechSynthesis.cancel();
