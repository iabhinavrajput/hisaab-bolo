import { moodOf } from './voiceMood.js';
// Browser speech in and out. Uses the Web Speech API built into Chrome/Edge:
// no API key, Hindi (hi-IN) supported. Also runs a live mic level meter so the
// app can tell "too noisy" apart from "nothing said".
import { useCallback, useEffect, useRef, useState } from 'react';
import { speechPlan } from './tts.js';
import { hearAudio } from './api.js';

// ---- "AI ears" ------------------------------------------------------------------
// Chrome's recognizer hears one language at a time. Here the app records the sentence itself and the
// server's AI hears it in any language. On any failure, Chrome's recognizer hears for the next 10 minutes.
export const recordSupported = typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && Boolean(window.AudioContext || window.webkitAudioContext);
let earsRestUntil = 0;
export const earsResting = () => Date.now() < earsRestUntil;

// 16 kHz mono 16-bit WAV from the recorded pieces
export function toWav(chunks, rate, upto = Infinity) {
  let n = 0;
  for (const c of chunks) n += c.length;
  n = Math.min(n, upto);
  const all = new Float32Array(n);
  let o = 0;
  for (const c of chunks) { if (o >= n) break; const part = c.subarray(0, n - o); all.set(part, o); o += part.length; }
  const step = rate / 16000;
  const m = Math.floor(n / step);
  const buf = new ArrayBuffer(44 + m * 2);
  const v = new DataView(buf);
  const str = (at, x) => { for (let k = 0; k < x.length; k++) v.setUint8(at + k, x.charCodeAt(k)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + m * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, m * 2, true);
  for (let i = 0; i < m; i++) {
    // average the samples that fall into this one (a simple low-pass before thinning out)
    const a = Math.floor(i * step); const b = Math.max(a + 1, Math.floor((i + 1) * step));
    let s = 0; for (let k = a; k < b && k < n; k++) s += all[k];
    const x = Math.max(-1, Math.min(1, s / (b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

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
  const [hearing, setHearing] = useState(false); // AI ears: the sentence is with the AI
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState(0);
  const [log, setLog] = useState([]);
  const rec = useRef(null);
  const meter = useRef(null);
  const handlers = useRef({});
  const held = useRef(false);
  const alive = useRef(false); // Chrome really started this session (its start or audio signal came)
  const ears = useRef(null); // the AI-ears recording in progress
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
    alive.current = false;
    ears.current = null;
    rec.current = null;
    setHearing(false);
    setListening(false);
    setReady(false);
    setInterim('');
    stopMeter();
  };

  const stop = useCallback(() => {
    held.current = false;
    if (ears.current) { ears.current.end('done'); return; }
    try { rec.current?.stop(); } catch { /* already stopped */ }
  }, []);

  // Stop and throw away whatever was heard (used when leaving a screen).
  const cancel = useCallback(() => {
    held.current = false;
    if (ears.current) { ears.current.end('cancel'); ears.current.abort?.(); }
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
    r.onstart = () => { if (rec.current === r) alive.current = true; markReady('start'); };
    r.onaudiostart = () => { gotAudio = true; if (rec.current === r) alive.current = true; markReady('audio'); };
    setTimeout(() => markReady('timer'), 800);
    // Chrome sometimes takes start() and then does nothing at all: no start, no sound, no end.
    // The screen would say "listening" forever. No sign of life in 3 s: start a fresh session.
    setTimeout(() => {
      if (rec.current !== r || alive.current || finals.length || live) return;
      note('no start signal', `retry ${attempt + 1}`);
      try { r.abort(); } catch { /* already gone */ }
      if (attempt < 2) begin(opts, attempt + 1, finals);
      else { finish(); handlers.current.onError?.('busy'); }
    }, 3000);
    r.onspeechstart = () => { if (rec.current === r) alive.current = true; note('speech'); };
    r.onsoundstart = () => { if (rec.current === r) alive.current = true; };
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
    alive.current = false;
    note('start', attempt ? `retry ${attempt}` : '');
    try {
      r.start();
    } catch (e) {
      note('start failed', e.name);
      if (attempt < 2) setTimeout(() => { if (rec.current === r) begin(opts, attempt + 1, finals); }, 300);
      else { finish(); handlers.current.onError?.('busy'); }
    }
  };

  // AI ears: record with our own microphone, end on a pause (or on release while held), send to the AI
  const record = async (opts) => {
    const my = { ended: false, end: () => { my.ended = true; } };
    ears.current = my;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      if (ears.current !== my) return;
      finish();
      handlers.current.onError?.(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'not-allowed' : 'audio-capture');
      return;
    }
    if (ears.current !== my || my.ended) { stream.getTracks().forEach((x) => x.stop()); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    const ctx = new C();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const rate = ctx.sampleRate;
    const chunks = [];
    let got = 0;
    let lastLoudAt = 0; // samples
    let spoke = false;
    let loudBlocks = 0;
    let floorSum = 0;
    let floorN = 0;
    let floor = null;
    let peak = 0;
    const began = performance.now();
    // live words under the mic while speaking (laptop Chrome): the browser's recognizer runs alongside
    // only to show them; the AI's text is the one used. Phones skip it: two mics there make Chrome miss words.
    let preview = null;
    let restarts = 0;
    const showLive = () => {
      if (!SR || isTouch || my.ended || restarts++ > 15) return;
      const p = new SR();
      p.lang = opts.lang || 'hi-IN';
      p.continuous = true;
      p.interimResults = true;
      let done = '';
      p.onresult = (e) => {
        if (my.ended || preview !== p) return;
        let live = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) done = `${done} ${e.results[i][0].transcript}`.trim();
          else live += e.results[i][0].transcript;
        }
        setInterim(`${opts.carry || ''} ${done} ${live}`.replace(/\s+/g, ' ').trim());
      };
      // Chrome stops after a pause: start again while still recording, keeping the words shown
      p.onend = () => { if (preview === p && !my.ended) { opts.carry = `${opts.carry || ''} ${done}`.trim(); setTimeout(showLive, 50); } };
      p.onerror = () => {};
      preview = p;
      try { p.start(); } catch { preview = null; }
    };
    const close = () => {
      const p = preview;
      preview = null;
      try { p?.abort(); } catch { /* gone */ }
      try { proc.disconnect(); src.disconnect(); mute.disconnect(); } catch { /* gone */ }
      stream.getTracks().forEach((x) => x.stop());
      ctx.close().catch(() => {});
      setLevel(0);
    };
    my.end = async (why) => {
      if (my.ended) return;
      my.ended = true;
      close();
      if (why === 'cancel') return;
      const h = handlers.current;
      if (!spoke) { note('ears', 'nothing said', `blocks=${chunks.length} max=${peak.toFixed(3)} floor=${(floor ?? 0).toFixed(3)} ${ctx.state}`); finish(); h.onError?.('no-speech'); return; }
      setReady(false);
      setHearing(true);
      // keep a little after the last loud moment, drop the long silence at the end
      const wav = toWav(chunks, rate, lastLoudAt + Math.round(rate * 0.5));
      const ctl = new AbortController();
      my.abort = () => ctl.abort();
      const t0 = performance.now();
      try {
        const r = await hearAudio(wav, opts.screen, ctl.signal);
        note('ears', r.lang || '-', `${Math.round(performance.now() - t0)}ms`, r.text || '(empty)');
        if (ears.current !== my) return;
        finish();
        if (r.text) h.onFinal?.(r.text, { heardLang: r.lang, heard: r.heard });
        else h.onError?.('no-speech');
      } catch (e) {
        note('ears failed', e?.status || e?.name || '');
        if (ears.current !== my) return;
        finish();
        if (e?.name === 'AbortError') return;
        if (e?.status !== 429) earsRestUntil = Date.now() + 10 * 60 * 1000; // Chrome hears from now on
        h.onError?.(e instanceof TypeError ? 'network' : 'again');
      }
    };
    my.abort = () => {};
    proc.onaudioprocess = (ev) => {
      if (my.ended) return;
      const d = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(d));
      got += d.length;
      let s = 0;
      for (let k = 0; k < d.length; k++) s += d[k] * d[k];
      const rms = Math.sqrt(s / d.length);
      if (rms > peak) peak = rms;
      setLevel(Math.min(1, rms * 8));
      const ms = performance.now() - began;
      if (ms < 300) { floorSum += rms; floorN++; return; } // the room's own noise, before speaking
      if (floor === null) floor = Math.min(0.02, floorN ? floorSum / floorN : 0.005);
      if (rms > Math.max(0.012, floor * 3)) {
        loudBlocks++;
        lastLoudAt = got;
        if (!spoke && loudBlocks >= 2) { spoke = true; note('speech'); }
      }
      const quiet = (got - lastLoudAt) / rate;
      if (got / rate > 20) my.end('done'); // the longest sentence we send
      else if (held.current) return; // still pressed: not done yet
      else if (spoke && quiet > (opts.continuous ? 1.6 : 1.1)) my.end('done');
      else if (!spoke && ms > 7000) my.end('no-speech');
    };
    src.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    alive.current = true;
    note('ears on', `${rate}Hz`);
    setReady(true);
    showLive();
    if (isTouch) navigator.vibrate?.(30);
  };

  const start = useCallback(({ lang = 'hi-IN', continuous = true, engine = 'chrome', screen = 'hi', onFinal, onError } = {}) => {
    const useEars = engine === 'ai' && recordSupported && !earsResting();
    note('listen', useEars ? 'ears' : 'chrome');
    if (!SR && !useEars) { onError?.('unsupported'); return; }
    window.speechSynthesis?.cancel();
    handlers.current = { onFinal, onError };
    if (ears.current) { const old = ears.current; old.end('cancel'); old.abort?.(); ears.current = null; }
    if (useEars) {
      try { rec.current?.abort(); } catch { /* gone */ }
      rec.current = null;
      stopMeter();
      setListening(true);
      setReady(false);
      setInterim('');
      record({ continuous, screen, lang });
      return;
    }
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
    try { prev.addEventListener('end', go, { once: true }); } catch { /* the 400 ms timer below starts it */ }
    try { prev.abort(); } catch { go(); }
    setTimeout(go, 400);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { try { rec.current?.abort(); } catch { /* noop */ } ears.current?.end("cancel"); stopMeter(); }, []);

  // true once Chrome has really started listening (not just the screen saying so)
  const isAlive = useCallback(() => alive.current, []);

  return { listening, ready, hearing, interim, level, log, start, stop, cancel, setHeld, isAlive };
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
