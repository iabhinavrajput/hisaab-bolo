import { moodOf } from './voiceMood.js';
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

// ---- natural voice (server /api/tts, Gemini) --------------------------------------
// Set by the app from Settings and the server's status. Off, or on any failure, the phone speaks.
let prefs = { ai: false, gender: 'female' };
export const setVoicePrefs = (p) => { if (p.gender && p.gender !== prefs.gender) aiRestUntil = 0; prefs = { ...prefs, ...p }; };
let playing = null; // { audio, finish }
let turn = 0; // a newer speak() wins over an older one still waiting for its audio
let aiRestUntil = 0;

// Web Audio plays the voice piece by piece as it streams in (first sound in under a second)
let ctx = null;
const audioCtx = () => {
  if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (C) ctx = new C(); }
  return ctx;
};
// a phone allows sound only after a touch: wake the player on the first one
if (typeof window !== 'undefined') {
  const wake = () => { const c = audioCtx(); if (c && c.state === 'suspended') c.resume().catch(() => {}); };
  window.addEventListener('pointerdown', wake, { passive: true });
  window.addEventListener('keydown', wake);
}

const RATE = 1.08; // the AI voice plays a little faster: easier to follow on a busy site
const pcmCache = new Map(); // sentence -> Float32Array, so a repeat plays at once
function toFloat(bytes) {
  const n = Math.floor(bytes.length / 2);
  const out = new Float32Array(n);
  const v = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let k = 0; k < n; k++) out[k] = v.getInt16(k * 2, true) / 32768;
  return out;
}

// Streams and plays one sentence. Resolves true when it has played to the end, false if cut off.
// Throws (so the phone's voice speaks instead) when nothing arrives in 4 seconds.
async function aiSpeak(text, my) {
  const c = audioCtx();
  if (!c) throw new Error('no audio');
  if (c.state === 'suspended') await c.resume().catch(() => {});
  if (c.state !== 'running') throw new Error('audio locked'); // no touch yet: the phone speaks
  const mood = moodOf(text);
  const id = `${prefs.gender}|${mood}|${text}`;
  const sources = [];
  let nextAt = c.currentTime + 0.05;
  let endedAll = null;
  const finished = new Promise((r) => { endedAll = r; });
  let pendingEnds = 0;
  let streamDone = false;
  let cut = false;
  const schedule = (f32) => {
    if (!f32.length) return;
    const b = c.createBuffer(1, f32.length, 24000);
    b.copyToChannel(f32, 0);
    const src = c.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = RATE; // a little quicker than it is made
    src.connect(c.destination);
    nextAt = Math.max(nextAt, c.currentTime + 0.02);
    src.start(nextAt);
    nextAt += b.duration / RATE;
    sources.push(src);
    pendingEnds++;
    src.onended = () => { pendingEnds--; if (streamDone && !pendingEnds) endedAll(!cut); };
  };
  playing = { audio: { pause: () => { cut = true; sources.forEach((x) => { try { x.stop(); } catch { /* done */ } }); } }, finish: (ok) => endedAll(ok) };
  if (pcmCache.has(id)) {
    schedule(pcmCache.get(id));
    streamDone = true;
    const ok = await finished;
    if (!cut) playing = null;
    return ok && !cut;
  }
  const ctl = new AbortController();
  const first = setTimeout(() => ctl.abort(), 4000); // nothing yet: the phone's voice instead
  let res;
  try {
    res = await fetch('/api/tts/stream', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 500), gender: prefs.gender, mood }),
      signal: ctl.signal,
    });
  } catch (e) { clearTimeout(first); playing = null; throw e; }
  if (!res.ok || !res.body) { clearTimeout(first); playing = null; throw new Error(`tts ${res.status}`); }
  const reader = res.body.getReader();
  const all = [];
  let carry = new Uint8Array(0);
  let pend = [];
  let pendLen = 0;
  let gotAny = false;
  const flush = () => { if (!pendLen) return; const f = new Float32Array(pendLen); let o = 0; for (const p of pend) { f.set(p, o); o += p.length; } pend = []; pendLen = 0; schedule(f); };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (cut || my !== turn) { ctl.abort(); break; }
      if (!gotAny) { gotAny = true; clearTimeout(first); }
      // a piece may end in the middle of a 2-byte sample: keep that byte for the next piece
      const bytes = new Uint8Array(carry.length + value.length);
      bytes.set(carry); bytes.set(value, carry.length);
      const even = bytes.length - (bytes.length % 2);
      carry = bytes.slice(even);
      const f = toFloat(bytes.subarray(0, even));
      all.push(f);
      pend.push(f); pendLen += f.length;
      if (pendLen >= 4800) flush(); // play in pieces of at least 0.2 s, so it never stutters
    }
  } catch (e) {
    if (!gotAny) { playing = null; throw e; } // nothing played: the phone speaks instead
  } finally { clearTimeout(first); }
  flush();
  if (!gotAny) { playing = null; throw new Error('no audio'); }
  streamDone = true;
  if (!pendingEnds) endedAll(!cut);
  const total = all.reduce((a, f) => a + f.length, 0);
  if (!cut && total) { const f = new Float32Array(total); let o = 0; for (const x of all) { f.set(x, o); o += x.length; } pcmCache.set(id, f); if (pcmCache.size > 120) pcmCache.delete(pcmCache.keys().next().value); }
  const ok = await finished;
  if (!cut) playing = null;
  return ok && !cut;
}

// Speak text aloud; resolves when finished (or after a safety timeout).
// Resolves false if it was cut off, for example because the user started talking.
// resolves when the app has finished what it is saying (used to say the next thing without cutting it off)
let lastSpeech = Promise.resolve();
export const whenQuiet = () => lastSpeech;
export function speak(text, lang = 'hi-IN') {
  const p = speakNow(text, lang);
  lastSpeech = p.catch(() => {});
  return p;
}
async function speakNow(text, lang = 'hi-IN') {
  if (!text) return;
  const my = ++turn;
  if (playing) { playing.audio.pause(); playing.finish(false); }
  if (ttsSupported) speechSynthesis.cancel();
  if (prefs.ai && Date.now() >= aiRestUntil) {
    try {
      const ok = await aiSpeak(text, my);
      return my === turn ? ok : false;
    } catch (e) {
      if (my !== turn) return false;
      // the AI voice is not there (quota, network, slow): the phone's voice speaks every sentence for
      // the next 10 minutes, so one conversation never switches between two voices
      if (!/audio locked/.test(String(e?.message))) aiRestUntil = Date.now() + 10 * 60 * 1000;
    }
  }
  if (!ttsSupported) return;
  const list = await voices();
  if (my !== turn) return false;
  speechSynthesis.cancel();
  return new Promise((resolve) => {
    const plan = speechPlan(text, lang, list, prefs.gender);
    const u = new SpeechSynthesisUtterance(plan.text);
    u.lang = plan.lang;
    if (plan.voice) u.voice = plan.voice;
    u.rate = 1.05; // the phone's voice, a little quicker too
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    u.onend = () => finish(true);
    u.onerror = (e) => finish(!['interrupted', 'canceled'].includes(e.error));
    setTimeout(() => finish(true), Math.min(20000, 1500 + text.length * 90));
    speechSynthesis.speak(u);
  });
}

export const stopSpeaking = () => {
  turn++;
  if (playing) { playing.audio.pause(); playing.finish(false); }
  return ttsSupported && speechSynthesis.cancel();
};
