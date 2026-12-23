# Hisaab Bolo · हिसाब बोलो

**A voice-first wage and attendance khata for India's thekedars and daily-wage workers.**

A labour contractor (thekedar) with 10 to 40 workers keeps attendance, half-days, advances and payments in a notebook his workers can't read. Every Saturday, payday turns into an argument. With Hisaab Bolo he just **speaks** at the end of the day, in Hindi, English or Hinglish:

> "आज रमेश यादव, सुरेश और पप्पू आए। पप्पू हाफ डे। सुरेश को 500 एडवांस दिया।"

The app turns that into a ledger, **reads it back aloud** for confirmation, and sends each worker a voice message in his own language with his days and balance. Workers can ask by voice, *"मेरा कितना बाकी है?"*, and even raise a dispute, *"मैं मंगलवार को भी आया था"*.

Built for the Scaler × Wispr **India Runs on Voice** hackathon, theme: **Livelihoods and small business**.

---

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge** and allow the microphone.

- No API keys and no `.env` file are needed. Voice in and out use the browser's built-in Web Speech API, and the Hindi/Hinglish understanding is done by our own parser in `src/lib/parser.js`.
- The app starts empty. A thekedar creates a khata with his phone number and a PIN, then adds workers by voice. Each worker opens his own hisaab through a private link sent on WhatsApp.
- A sample khata with 8 workers opens at `/?demo` (for presentations); **Settings (⚙) → Reset demo data** restores it.
- Firefox and Safari have no speech recognition. There you can type the same sentences into the box under the mic, and everything else works.

Without Docker: `npm install && npm run build && npm start` (Node 20+).

## The core flow (try this)

1. **Today tab → hold the big mic** (or tap once to start and tap again to stop) and say:
   *"Aaj Ramesh, Suresh aur Gopal aaye. Pappu half day. Suresh ko advance diya."*
2. The app asks you, by voice, everything it isn't sure about:
   - **"कौन सा रमेश? रमेश यादव या रमेश कुमार?"** (two workers share a name). Answer *"Yadav wala"*, or tap.
   - **"Gopal लिस्ट में नहीं है। नया मज़दूर जोड़ें?"** (unknown name). Answer *"haan"*.
   - **"सुरेश को कितना एडवांस दिया?"** (no amount was given). Answer *"paanch sau"*.
3. It reads the whole entry back: *"आज 4 लोग आए। पप्पू आधा दिन। सुरेश को ₹500 एडवांस। बाकी 5 लोगों का नाम नहीं आया, उन्हें छुट्टी मानेंगे। सेव करें?"*
4. Say **"haan, save karo"**, or correct it: **"nahi, Pappu poora din tha"**. Only that card changes.
5. **Messages tab**: every worker got a message in Hindi or English, with a ▶ play button. (In production this goes out as a WhatsApp voice note.)
6. **📱 Worker's phone** (top bar): pick a worker and ask *"Mera kitna baaki hai?"*. The answer is spoken back. Say *"Main mangal ko bhi aaya tha"* and a dispute reaches the thekedar's **Disputes** tab.
7. **Settle tab** on Saturday: say *"Sabka payment ho gaya"* or *"Ramesh ko 2000 diye"*. Each worker gets a payment slip message.
8. **Workers tab → a worker → Work-days certificate**: a yearly count of days worked, printable. It works as supporting proof of 90+ days for construction-worker welfare board (BOCW) registration.

Other voice commands: *"Naya mazdoor Gopal, 500 rupaye roz, number 98765 43210"*, *"Hafte ka hisaab dikhao"*, *"Pichla hata do"* (undo), *"Kal Ramesh nahi aaya"* (yesterday's entry).

**Many tasks in one sentence** (with an AI key): *"Ramesh Yadav aur Salim aaye, Pappu ko 500 advance diya, aur Suresh ka kitna baaki hai?"* The app answers the question first, then reads back the entry for a "haan". Remaining tasks (a new worker, undo, settlement) follow one by one, each with its own yes/no.

**Ask anything about the khata**: *"Sabse zyada kiska paisa baaki hai?"*, *"Is mahine kul kitna diya?"*, *"Kamla last kab aayi thi?"*, *"Certificate kaise banaun?"*. Answers use totals the app computes itself; the AI only puts them into words.

## How it handles real-world speech

| Problem | What Hisaab Bolo does |
| --- | --- |
| **Devanagari or Roman** | Chrome's `hi-IN` recognizer returns Devanagari ("रमेश आए"). People typing write Roman ("Ramesh aaye"). Everything is transliterated into one Roman form, with Hindi schwa deletion (कमला → kamla), before parsing. |
| **Any language, any screen** | With a Gemini key, the app records each sentence itself and sends it to Gemini ("AI ears", `server/hear.js`). Hindi is understood on an English screen, English on a Hindi screen, and Tamil, Kannada, Telugu and other languages are turned into Hindi the app already reads. It takes about 2 seconds. Without a key, or if the AI fails, Chrome's own recognizer hears as before. Settings → speech recognition → Auto. |
| **Mixed languages** | Hindi and English words in one sentence (Hinglish). "पांच सौ", "five hundred", "डेढ़ हज़ार" and "500" all become numbers. |
| **Accents and spelling** | Names are matched by sound (phonetic key plus edit distance), so "Pappoo", "Pappu" and "पप्पू" are the same person, and so are "Kamla" and "कमला". |
| **No punctuation** | Speech arrives as one unpunctuated run. The parser tracks who was named and which status or amount follows, so "रमेश सुरेश और पप्पू आए पप्पू हाफ डे" still works. |
| **Same-name workers** | The app asks "कौन सा रमेश?" and accepts a spoken surname or a tap. A full name ("Ramesh Kumar") is resolved directly. |
| **Unknown names** | The app asks whether to add them as new workers. |
| **Missing or big amounts** | It asks for a missing amount. Any advance above 3 days' wage is read back with a warning, and no money is saved without a spoken or tapped "yes". |
| **Noise** | A live mic level meter. Low recognizer confidence triggers *"आवाज़ साफ़ नहीं आई, फ़ोन पास लाकर दोबारा बोलिए"*, and the transcript is kept so it can be accepted or re-spoken. Hold-to-talk cuts background noise. |
| **Wrong save** | **Undo** (button or "pichla hata do") restores the exact previous state for 24 hours. Every edit keeps the transcript and a timestamp. |
| **No internet** | A confirmed entry is queued on the phone and synced when the connection returns. |

## The AI brain, and what we built around it

With `OPENAI_API_KEY` set (we use Google Gemini Flash-Lite through its OpenAI-compatible endpoint; see `.env.example`), **every spoken sentence is read by the model first**. It returns a JSON action: an entry, a correction, a new worker, a payment, a question, or several of these in one sentence. Without a key, or if the call fails or hits a limit, the built-in rule parser answers instead, and Settings shows **"key not set"**.

What is ours, on top of the APIs:

| Part | Built by us |
| --- | --- |
| Safety guards (`src/lib/brain.js`) | A name the AI returns must sound like a word that was actually heard; an amount must have been spoken; two workers who both fit a name → the app asks "which one?" instead of guessing. |
| Rule parser (`src/lib/parser.js`, `translit.js`) | Full Hindi/Hinglish/English backup: number words, phonetic names, corrections, intents. |
| Conversation | Read-back and a spoken "haan / na" before anything that moves money or removes data; corrections by voice; follow-up questions for missing amounts or unknown names. |
| Ledger and maths (`src/lib/ledger.js`, `insights.js`) | Wages, half days, overtime, advances, weekly settlement, work-days certificate. Money totals always come from this code. |
| Worker side | Private links, voice messages in Hindi or English, balance questions and disputes by voice. |
| From APIs | Speech-to-text (Gemini audio "AI ears" in any language, or the browser Web Speech API without a key), language understanding (Gemini), natural voices (Gemini TTS, with the phone's own voice as backup). |

## Project structure

```
server/index.js      Express API + serves the built UI on port 3000
server/store.js      khata storage: Postgres (JSONB, one row per khata) or JSON files + demo seed data
server/pg.js         Postgres connection, tables, locks and messages between copies (used when DATABASE_URL is set; docker compose sets it)
server/live.js       realtime updates to open screens (Server-Sent Events)
server/auth.js       thekedar accounts (phone + PIN, hashed), sessions, private worker links
server/brain.js      AI brain: prompts per screen (today, settle, dispute, ask, summaries), OpenAI-compatible
server/tts.js        natural voices (Gemini TTS); the phone's own voice is the backup
server/hear.js       AI ears: a recorded sentence in any language -> text (Gemini audio)
server/llm.js        older AI parser path (only with OPENAI_API_KEY)
src/lib/translit.js  Devanagari → Roman, phonetic name matching
src/lib/parser.js    Hindi/Hinglish/English understanding: attendance, money, intents, worker questions
src/lib/ledger.js    wage maths + Hindi/English voice messages
src/lib/voice.js     speech-to-text (AI ears recorder or Web Speech API), text-to-speech, mic level meter
src/lib/readback.js  what the app asks and reads back
src/lib/brain.js     client side of the AI brain + safety guards on everything it returns
src/lib/insights.js  totals for the dashboards (who is paid, who is owed, attendance runs)
src/screens/*.jsx    Today, Summary, Workers, Settle, Messages, Disputes, Worker's phone, Settings
tests/               parser, API, two-copy and metrics tests (npm test)
```

## Tests

```bash
npm test
```

There are 86 tests; nine of them start two copies of the app on one Postgres and need `DATABASE_URL`. They cover Devanagari input, number words, "baaki sab aaye", same-name workers, unknown names, corrections, intents, add-worker, worker questions, save/undo, disputes, settlement, and the safety guards on AI output (made-up names, unsaid amounts, a guessed Ramesh).

## Running more than one copy

With Postgres, several copies of the app can run side by side (Kubernetes replicas).

- **It can be watched.** With `METRICS_PORT` set, the app serves numbers for Prometheus (requests, answer times, errors, open screens, database connections) on that separate port. The public port never shows them, and they hold no names, numbers or khatas.
- **Nothing is lost.** A request that changes a khata takes that khata's lock in Postgres, reads the latest version, saves, and lets go. Two copies never save over each other.
- **One answer everywhere.** Logins, wrong-PIN counts and worker links are read from Postgres on every request, so a logout on one copy counts on all.
- **Realtime across copies.** A save is announced with Postgres `NOTIFY`; every copy tells its own open screens.
- **Clean stop.** On `SIGTERM` the server finishes open requests, closes the open screens (they reconnect to another copy) and exits.
- **Health checks.** `/api/health` says the process is alive and never touches the database; `/api/health?deep=1` also asks Postgres, and is the one to use for readiness.

Without `DATABASE_URL` the app uses JSON files, and then only one copy may run. Request limits per address (sign-ups, AI, voice) are counted in each copy separately. `LISTEN` needs a direct Postgres connection, not a transaction-mode pooler.

## Limits of this prototype

- Not yet tested with thekedars on a live site; a pilot with 10 contractors in Lucknow is next.
- The demo server runs outside India (our AI provider blocked the first region we tried); real user data will be hosted in India.
- WhatsApp is simulated in the Messages tab. Production would use the WhatsApp Business API for outgoing voice notes and incoming questions.
- Browser speech recognition needs Chrome or Edge, and internet. A server-side Indic speech model (for example Sarvam or AI4Bharat IndicConformer) is the next step for more Indian languages (Kannada, Tamil, Bhojpuri) and for offline use.
