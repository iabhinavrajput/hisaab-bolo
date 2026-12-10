// Optional AI parser. Used only when OPENAI_API_KEY is set; otherwise the
// built-in rule parser in src/lib/parser.js does all the work.
// Any OpenAI-compatible endpoint works (Gemini, OpenAI, Groq, OpenRouter, a local server).

const KEY = process.env.OPENAI_API_KEY || '';
const BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

export const llmEnabled = () => Boolean(KEY);

const SYSTEM = `You turn a labour contractor's spoken daily update (Hindi, Bhojpuri, Hinglish or English, possibly in Devanagari, no punctuation) into JSON.
Workers list is given with ids. Return ONLY:
{"date_offset": 0 | -1 | -2, "items": [{"workerId": "<id or null>", "heardName": "<name as spoken>", "status": "full" | "half" | "absent" | null, "advance": number, "payment": number, "deduction": number, "otHours": number, "extraHazri": number, "needsAmount": "advance" | "payment" | null}]}
Rules: "aaye/aaya/present" = full; "half day/aadha din" = half; "nahi aaya/chhutti/naga" = absent; "sab/baaki sab aaye" applies to every listed worker not otherwise mentioned.
Money given mid-week is "advance" unless they say payment/bhugtan/hisaab chukta. "kal" = date_offset -1. If money was given but no amount was spoken, set needsAmount to its type and leave the amount 0; never guess an amount. If a name matches two workers, set workerId null.
"paid"/payment/bhugtan without the word advance is payment. Speech-to-text often writes ओवरटाइम as "और टाइम"/"aur time", joins names (श्यामलाल = Shyam Lal), and writes Bhojpuri आइल as "Island"/"IL". Only list workers who were actually said, or covered by sab/baaki; never add an amount that was not spoken. Overtime hours go in otHours ("2 ghante overtime" = 2). "dedh hazri" = extraHazri 0.5, "double hazri" = extraHazri 1. Money cut from wages ("kaat lo") is deduction. kharchi and peshgi are advance. Never invent workers. Amounts are rupees as plain numbers.`;

export async function llmParse(text, workers) {
  if (!KEY) {
    const err = new Error('key not set');
    err.status = 501;
    throw err;
  }
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: JSON.stringify({ workers: workers.map((w) => ({ id: w.id, name: w.name, nameHi: w.nameHi })), speech: text }) },
      ],
    }),
    signal: AbortSignal.timeout(6000), // a slow answer is worse than the built-in parser
  });
  if (!res.ok) {
    // Log the provider's reason (for example "API key not valid"). It never contains the key.
    const why = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`AI parser failed (${res.status}) with model "${MODEL}" at ${BASE}: ${why}`);
    throw new Error(`AI parser failed (${res.status})`);
  }
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || '{}';
  // some models wrap JSON in a code fence, or write a stray backslash ("\कमला")
  const out = JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g, '').replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, ''));
  return Array.isArray(out) ? (out[0]?.items ? out[0] : { items: out }) : out; // sometimes a bare list
}
