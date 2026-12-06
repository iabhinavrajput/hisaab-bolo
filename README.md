# Hisaab Bolo · हिसाब बोलो

**A voice-first wage and attendance khata for India's thekedars and daily-wage workers.**

A labour contractor (thekedar) with 10 to 40 workers keeps attendance, half-days, advances and payments in a notebook his workers can't read. Every Saturday, payday turns into an argument. With Hisaab Bolo he just **speaks** at the end of the day, in Hindi, Hinglish or Bhojpuri:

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
5. **Messages tab**: every worker got a message in Hindi, Bhojpuri or English, with a ▶ play button. (In production this goes out as a WhatsApp voice note.)
6. **📱 Worker's phone** (top bar): pick a worker and ask *"Mera kitna baaki hai?"*. The answer is spoken back. Say *"Main mangal ko bhi aaya tha"* and a dispute reaches the thekedar's **Disputes** tab.
7. **Settle tab** on Saturday: say *"Sabka payment ho gaya"* or *"Ramesh ko 2000 diye"*. Each worker gets a payment slip message.
8. **Workers tab → a worker → Work-days certificate**: a yearly count of days worked, printable. It works as supporting proof of 90+ days for construction-worker welfare board (BOCW) registration.

Other voice commands: *"Naya mazdoor Gopal, 500 rupaye roz, number 98765 43210"*, *"Hafte ka hisaab dikhao"*, *"Pichla hata do"* (undo), *"Kal Ramesh nahi aaya"* (yesterday's entry).

## How it handles real-world speech

| Problem | What Hisaab Bolo does |
| --- | --- |
| **Devanagari or Roman** | Chrome's `hi-IN` recognizer returns Devanagari ("रमेश आए"). People typing write Roman ("Ramesh aaye"). Everything is transliterated into one Roman form, with Hindi schwa deletion (कमला → kamla), before parsing. |
| **Mixed languages** | Hindi, Bhojpuri and English words in one sentence. "पांच सौ", "five hundred", "डेढ़ हज़ार" and "500" all become numbers. |
| **Accents and spelling** | Names are matched by sound (phonetic key plus edit distance), so "Pappoo", "Pappu" and "पप्पू" are the same person, and so are "Kamla" and "कमला". |
| **No punctuation** | Speech arrives as one unpunctuated run. The parser tracks who was named and which status or amount follows, so "रमेश सुरेश और पप्पू आए पप्पू हाफ डे" still works. |
| **Same-name workers** | The app asks "कौन सा रमेश?" and accepts a spoken surname or a tap. A full name ("Ramesh Kumar") is resolved directly. |
| **Unknown names** | The app asks whether to add them as new workers. |
| **Missing or big amounts** | It asks for a missing amount. Any advance above 3 days' wage is read back with a warning, and no money is saved without a spoken or tapped "yes". |
| **Noise** | A live mic level meter. Low recognizer confidence triggers *"आवाज़ साफ़ नहीं आई, फ़ोन पास लाकर दोबारा बोलिए"*, and the transcript is kept so it can be accepted or re-spoken. Hold-to-talk cuts background noise. |
| **Wrong save** | **Undo** (button or "pichla hata do") restores the exact previous state for 24 hours. Every edit keeps the transcript and a timestamp. |
| **No internet** | A confirmed entry is queued on the phone and synced when the connection returns. |

## Optional AI parser

If `OPENAI_API_KEY` is set, messy sentences are first sent to an OpenAI-compatible model (OpenAI, Groq, OpenRouter or a local server; see `.env.example`). The model returns the same structure as the rule parser. If the key is missing, or the call fails, the built-in parser is used. Settings shows **"key not set"** in that case.

## Project structure

```
server/index.js      Express API + serves the built UI on port 3000
server/store.js      khata storage: Postgres (JSONB, one row per khata) or JSON files + demo seed data
server/pg.js         Postgres connection and tables (used when DATABASE_URL is set; docker compose sets it)
server/auth.js       thekedar accounts (phone + PIN, hashed), sessions, private worker links
server/llm.js        optional AI parser (only with OPENAI_API_KEY)
src/lib/translit.js  Devanagari → Roman, phonetic name matching
src/lib/parser.js    Hindi/Hinglish/Bhojpuri understanding: attendance, money, intents, worker questions
src/lib/ledger.js    wage maths + Hindi/Bhojpuri/English voice messages
src/lib/voice.js     Web Speech API: speech-to-text, text-to-speech, mic level meter
src/lib/readback.js  what the app asks and reads back
src/screens/*.jsx    Today, Workers, Settle, Messages, Disputes, Worker's phone, Settings
tests/               parser and API tests (npm test)
```

## Tests

```bash
npm test
```

There are 19 tests. They cover Devanagari input, number words, "baaki sab aaye", same-name workers, unknown names, corrections, intents, add-worker, worker questions, save/undo, disputes and settlement.

## Limits of this prototype

- One thekedar per install, with no login. Multi-thekedar accounts and auth come next.
- WhatsApp is simulated in the Messages tab. Production would use the WhatsApp Business API for outgoing voice notes and incoming questions.
- Browser speech recognition needs Chrome or Edge, and internet. A server-side Indic speech model (for example Sarvam or AI4Bharat IndicConformer) is the next step for Bhojpuri and for offline use.
