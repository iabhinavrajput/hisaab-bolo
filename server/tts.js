import { STR } from '../src/lib/i18n.js';
import { moodOf } from '../src/lib/voiceMood.js';

// Optional natural voice (Gemini text-to-speech). Used only when a Gemini key is set;
// otherwise, or if a call fails, the app speaks with the phone's own voice as before.
// The speaking style ("warm and polite", "gently apologetic") is chosen per sentence.

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
// TTS_API_KEY, or the Gemini key already used for the AI parser
const KEY = process.env.TTS_API_KEY || (/generativelanguage\.googleapis\.com/.test(process.env.OPENAI_BASE_URL || '') ? process.env.OPENAI_API_KEY || '' : '');
const MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-lite-tts';
// Each model has its own daily limit (Tier 1: 100 requests a day for flash-lite-tts). When one is used up,
// the next one speaks, so the natural voice keeps going instead of falling back to the phone's voice.
const MODELS = [...new Set([MODEL, process.env.TTS_FALLBACK_MODEL || 'gemini-3.8-flash-tts'].filter((m) => m && m !== 'none'))];
const modelRest = new Map(); // model -> resting until (after a 429)
const liveModel = () => MODELS.find((m) => !(Date.now() < (modelRest.get(m) || 0)));
const VOICES = { female: process.env.TTS_VOICE_FEMALE || 'Sulafat', male: process.env.TTS_VOICE_MALE || 'Achird' };
// English is spoken with an Indian English accent (Gemini voice library, en-IN customer-support voices)
const VOICES_EN = { female: process.env.TTS_VOICE_EN_FEMALE || 'en-in-csagent-2', male: process.env.TTS_VOICE_EN_MALE || 'en-in-csagent-1' };
const enBroken = new Set(); // an English voice the service refused: the main voice is used instead

// How each kind of sentence should sound
const STYLES = {
  warm: 'warm, polite and respectful, at a natural, brisk conversational pace',
  happy: 'warm and cheerful, at a lively, quick pace',
  sorry: 'gently apologetic, at a normal conversational pace',
  concern: 'caring and reassuring, at a normal conversational pace',
};

export const ttsEnabled = () => Boolean(KEY);
export const ttsInfo = () => ({ enabled: ttsEnabled(), model: ttsEnabled() ? liveModel() || MODEL : null });

// The same sentence is never made twice (most replies repeat: "सेव हो गया।", the questions)
const cache = new Map();
const MAX_CACHE = 400;

// Some models return raw 16-bit PCM: wrap it in a WAV header so every browser plays it
function wav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Raw 16-bit 24 kHz mono PCM for one sentence. With streaming, the first piece arrives in about
// half a second, so the app starts speaking at once instead of waiting for the whole sentence.
// onChunk gets each piece as it comes (or the whole sound at once from the cache).
export async function streamPcm(text, gender = 'female', mood = 'warm', onChunk = () => {}) {
  if (!KEY) { const e = new Error('key not set'); e.status = 501; throw e; }
  const english = !/[\u0900-\u097F]/.test(text);
  const enVoice = VOICES_EN[gender] || VOICES_EN.female;
  const voice = english && !enBroken.has(enVoice) ? enVoice : VOICES[gender] || VOICES.female;
  const style = STYLES[mood] || STYLES.warm;
  const id = `${voice}|${mood}|${text}`;
  if (cache.has(id)) { const pcm = cache.get(id); onChunk(pcm); return pcm; }
  const model = liveModel();
  if (!model) { const e = new Error('voice resting'); e.status = 503; throw e; } // every model used up: the phone speaks
  const res = await fetch(`${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text, speech_metadata: { style } }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok || !res.body) {
    // the provider's reason, never the key
    const full = (await res.text().catch(() => '')).replace(/\s+/g, ' ');
    const why = full.slice(0, 200);
    console.error(`TTS failed (${res.status}) with model "${model}": ${why}`);
    if (res.status === 429) {
      // a daily limit lasts until Google resets it (midnight Pacific): rest that model for an hour, else 10 minutes
      modelRest.set(model, Date.now() + (/PerDay|per day/i.test(full) ? 60 : 10) * 60 * 1000);
      if (liveModel()) { console.error(`TTS: switching to model "${liveModel()}"`); return streamPcm(text, gender, mood, onChunk); }
    }
    // the Indian English voice was refused (not a quota problem): try once with the main voice
    if (voice === enVoice && [400, 404].includes(res.status)) { enBroken.add(enVoice); return streamPcm(text, gender, mood, onChunk); }
    const e = new Error('voice failed'); e.status = 502; throw e;
  }
  const parts = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r/g, '');
    let k;
    while ((k = buf.indexOf('\n\n')) >= 0) {
      const ev = buf.slice(0, k);
      buf = buf.slice(k + 2);
      const line = ev.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      let j;
      try { j = JSON.parse(line.slice(5)); } catch { continue; }
      for (const p of j.candidates?.[0]?.content?.parts || []) {
        const d = p.inlineData || p.inline_data;
        if (!d?.data) continue;
        const chunk = Buffer.from(d.data, 'base64');
        parts.push(chunk);
        onChunk(chunk);
      }
    }
  }
  if (!parts.length) { const e = new Error('no audio'); e.status = 502; throw e; }
  const pcm = Buffer.concat(parts);
  cache.set(id, pcm);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return pcm;
}

// The whole sentence as a WAV file (kept for simple players)
export async function speech(text, gender = 'female', mood = 'warm') {
  return wav(await streamPcm(text, gender, mood));
}

// The fixed sentences the app says most ("सेव हो गया।", "रद्द कर दिया।"...), made once in the
// background after the first voice request, so they play at once afterwards.
const warmed = new Set();
export function warm(gender = 'female') {
  if (!KEY || warmed.has(gender)) return;
  warmed.add(gender);
  const keys = ['saved', 'cancelled', 'notUnderstood', 'noSpeech', 'sayAgainYesNo', 'paid'];
  const lines = keys.map((k) => STR.hi[k]).filter((x) => typeof x === 'string');
  (async () => {
    for (const text of lines) {
      try { await speech(text, gender, moodOf(text)); } catch { return; } // stop quietly on the first failure
    }
  })();
}
