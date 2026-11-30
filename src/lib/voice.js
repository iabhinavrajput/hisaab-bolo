// Browser speech in and out. Uses the Web Speech API built into Chrome/Edge:
// no API key, Hindi (hi-IN) supported. Also runs a live mic level meter so the
// app can tell "too noisy" apart from "nothing said".
import { useCallback, useEffect, useRef, useState } from 'react';
import { speechPlan } from './tts.js';

export const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
export const sttSupported = Boolean(SR);
export const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

export function useVoice() {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState(0);
  const rec = useRef(null);
  const meter = useRef(null);
  const handlers = useRef({});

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

  const stop = useCallback(() => {
    try { rec.current?.stop(); } catch { /* already stopped */ }
  }, []);

  // Stop and throw away whatever was heard (used when leaving a screen).
  const cancel = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    try { r?.abort(); } catch { /* already stopped */ }
    setListening(false);
    setInterim('');
    stopMeter();
  }, []);

  const start = useCallback(({ lang = 'hi-IN', continuous = true, onFinal, onError } = {}) => {
    if (!SR) { onError?.('unsupported'); return; }
    if (rec.current) { try { rec.current.abort(); } catch { /* noop */ } }
    window.speechSynthesis?.cancel();
    handlers.current = { onFinal, onError };
    const r = new SR();
    r.lang = lang;
    r.continuous = continuous;
    r.interimResults = true;
    r.maxAlternatives = 3;
    const finals = [];
    const confs = [];
    let errored = null;
    let live = '';
    r.onresult = (e) => {
      if (rec.current !== r) return; // an older session that was replaced
      live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          finals.push(res[0].transcript.trim());
          if (res[0].confidence) confs.push(res[0].confidence);
        } else live += res[0].transcript;
      }
      setInterim([...finals, live].join(' ').trim());
    };
    r.onerror = (e) => { errored = e.error; };
    r.onend = () => {
      if (rec.current !== r) return; // must not switch off the session that replaced it
      setListening(false);
      const m = meter.current;
      const avgLevel = m && m.n ? m.sum / m.n : 0;
      const loudShare = m && m.n ? m.loud / m.n : 0;
      stopMeter();
      rec.current = null;
      // Chrome sometimes ends without a final result: use what was heard live.
      const text = [...finals, live].join(' ').trim();
      const confidence = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null;
      setInterim('');
      if (text) handlers.current.onFinal?.(text, { confidence, avgLevel, loudShare });
      else if (errored && errored !== 'no-speech' && errored !== 'aborted') handlers.current.onError?.(errored);
      else if (errored !== 'aborted') handlers.current.onError?.(loudShare > 0.3 ? 'noisy' : 'no-speech');
    };
    rec.current = r;
    setInterim('');
    setListening(true);
    startMeter();
    try { r.start(); } catch { setListening(false); stopMeter(); onError?.('busy'); }
  }, []);

  useEffect(() => () => { try { rec.current?.abort(); } catch { /* noop */ } stopMeter(); }, []);

  return { listening, interim, level, start, stop, cancel };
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
