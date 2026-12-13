// "AI ears": the browser's speech recognition hears one language at a time (an English screen
// turns "Ramu aaya aaj" into "Ramu come today"). Here the recorded sentence goes to Gemini, which
// hears Hindi, English, Hinglish or any other Indian language, and gives back text the app already
// understands. Used only with a Gemini key; without one the browser's recognition works as before.

const KEY = process.env.OPENAI_API_KEY || '';
const BASE = (process.env.OPENAI_BASE_URL || '').replace(/\/$/, '');
// gemini-3.5-flash with low thinking: right in Hindi, English, Tamil, Kannada, Telugu in about 2 s
// (flash-lite was as slow and mixed up the other languages). If this key cannot use it, the brain's model.
const MODELS = [...new Set([process.env.HEAR_MODEL || 'gemini-3.5-flash', process.env.OPENAI_MODEL].filter(Boolean))];
const EFFORT = process.env.HEAR_EFFORT ?? 'low';
let pick = 0; // the model that works, remembered
let effortOk = Boolean(EFFORT);

// OpenAI's chat models do not take audio in this call; Gemini's OpenAI-compatible endpoint does
export const hearEnabled = () => Boolean(KEY) && /generativelanguage\.googleapis\.com/.test(BASE);

const PROMPT = `You hear one short voice recording from India: a labour contractor (thekedar) or a daily-wage worker talking about attendance, half days, wages, advances, payments, or asking a question, or answering "yes"/"no" or a name.
They may speak Hindi, English, Hinglish (mixed), Bhojpuri, or any other language (Kannada, Tamil, Telugu, Marathi, Bengali, Gujarati, Punjabi, Malayalam, Odia, Urdu...).
Return ONE JSON object: {"lang": "<ISO 639-1 code of the main language spoken, or \\"\\" if nothing>", "heard": "<exactly what was said, in its own script>", "text": "<see below>"}.
"text" is what the app reads:
- Hindi or Hinglish: write it exactly as spoken, Hindi words in Devanagari, English words as English ("आज रमेश और सुरेश आए, Pappu half day").
- English: write it exactly as spoken, in English.
- Any other language: translate it into simple Hindi in Devanagari with the same meaning.
- Always keep every person's name as it sounds, and every number as digits (500, 3 बजे).
- Never add, guess or drop anything. "yes"/"haan"/"ಹೌದು" stays a plain yes in the text ("हाँ" for Hindi output, "yes" for English output).
- Silence, noise, music or only coughing: {"lang": "", "heard": "", "text": ""}.`;

// a WAV file, at most about 20 seconds of 16 kHz mono
export function okWav(buf) {
  return Buffer.isBuffer(buf) && buf.length > 44 + 3200 && buf.length < 900_000 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
}

export async function hear(wav, { hint = '' } = {}) {
  if (!hearEnabled()) { const e = new Error('key not set'); e.status = 501; throw e; }
  for (let garbled = 0; ;) {
    const res = await ask(wav, hint, MODELS[pick], effortOk);
    if (res.ok) {
      const out = read(await res.json());
      if (out.garbled && !garbled++) continue; // broken letters now and then: ask once more
      delete out.garbled;
      return out;
    }
    const why = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`AI ears failed (${res.status}) with model "${MODELS[pick]}": ${why}`);
    if (res.status === 400 && effortOk) { effortOk = false; continue; } // this model takes no thinking setting
    if ((res.status === 404 || res.status === 400) && pick < MODELS.length - 1) { pick++; effortOk = Boolean(EFFORT); continue; }
    const e = new Error(`AI failed (${res.status})`); e.status = res.status === 429 ? 429 : 502; throw e;
  }
}

const ask = (wav, hint, model, effort) => fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      ...(effort && EFFORT ? { reasoning_effort: EFFORT } : {}),
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: [
          { type: 'text', text: `Screen language: ${hint === 'en' ? 'English' : 'Hindi'}. Transcribe this recording.` },
          { type: 'input_audio', input_audio: { data: wav.toString('base64'), format: 'wav' } },
        ] },
      ],
    }),
    signal: AbortSignal.timeout(10000),
  });

function read(data) {
  const raw = data.choices?.[0]?.message?.content || '{}';
  let out = {};
  try { out = JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g, '')); } catch { out = {}; }
  if (Array.isArray(out)) out = out[0] || {};
  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  let text = clean(out.text, 600);
  const heard = clean(out.heard, 600);
  const bad = /à¤|à¥|Ã./;
  const garbled = bad.test(text);
  if (garbled) text = bad.test(heard) || !/^[\p{Script=Latin}\p{Script=Devanagari}\d\s\p{P}₹]*$/u.test(heard) ? '' : heard; // garbled letters
  return { lang: clean(out.lang, 8).toLowerCase(), heard, text, garbled };
}
