# CLAUDE.md: context for working on Hisaab Bolo

This file is the handoff from the claude.ai chat where this project was planned and built.
Read it fully before doing anything.

## Who you are helping

- **Abhinav**: Flutter/mobile developer in Uttar Pradesh. He is on the team **"Hacker mama"** with **Ayush Jain (team lead)**.
- He prefers **Hinglish** (Hindi-English mix), short and direct answers with concrete examples, and surgical changes instead of rewrites.
- Only Ayush (the lead) can press Submit on the hackathon dashboard, but any member can save drafts.

## The hackathon

- **Scaler × Wispr "India Runs on Voice"** (hackos.scaler.com/wispr). Build voice-first tools for India.
- Round 1 (idea, prompt, impact) is **done and passed**.
- **Round 2 deadline: 30 Nov 2026, 11:59 pm IST.** There is one submission per team, and you can submit only once. A draft that is never submitted gets auto-submitted at the deadline. If the automatic checks fail (repo not public, video private or too long), the submission goes back to draft and the submitter gets an email.
- Round 2 results (finale shortlist) come on 2 Dec. The finale is on campus on 13 Dec and continues the same idea.
- Theme chosen: **Livelihoods and small business**.

### Round 2 submission rules (must all pass)

1. **Code on GitHub**:
   - The repo must be public.
   - It must have a `docker-compose.yml`, and the app must be served on a port from it. This app uses `3000:3000`. That port must show the app, not a default server page.
   - The app must start and show its main screen with **no secret keys** and **no `.env` file**. Features needing a key show "key not set".
   - `.env.example` must list every environment variable with placeholders. **Never commit real keys.**
   - About **300+ lines of own code** written during the hackathon. This project has about 2,750.
   - The repo must stay public until Round 3 ends if shortlisted, otherwise until Round 2 results.
2. **YouTube demo**: public or **unlisted**, **3 minutes or less**, showing the product working. Vimeo and Google Drive links are rejected.
3. **Pitch deck PDF**: at most 30 pages and 10 MB. Only the text is read, not the images. It must cover:
   - problem and solution
   - users and how many there could be
   - dependencies (voice tools, models, APIs) with cost and availability risks
   - launch / go-to-market plan
4. **Live link**: optional, a small bonus. It must be public, show the same prototype as the repo, and stay reachable during evaluation.

## The product: Hisaab Bolo

A voice-first wage and attendance khata for **thekedars** (labour contractors with 10 to 40 daily-wage workers) and their **workers**, who often cannot read.

- The thekedar speaks the day's attendance, half-days, advances and payments in Hindi, Hinglish or Bhojpuri.
- The app reads the entry back for confirmation and accepts spoken corrections.
- Each worker gets a voice message in his own language. Workers can ask their balance by voice, or dispute a day.

Key facts used in the deck and the Round 1 answers:
- About 7 crore construction workers in India.
- UP had 1.2 crore construction workers in 2016-17.
- ILO: 70% of construction workers did not get minimum wage in 2022.
- 5.65 crore of 7.1 crore construction workers are BOCW-registered, and about ₹48,000 crore of welfare cess is unspent.
- BOCW registration needs 90 days of work in the preceding 12 months.
- "~35 lakh thekedars" is our own estimate (7 crore ÷ about 20 workers each).

## What is built (this repo)

- **Stack**: React + Vite UI; Node + Express API that also serves the built UI on port 3000; JSON-file store at `/app/data` (a Docker volume). Voice uses the browser **Web Speech API** (Chrome/Edge, `hi-IN`), so no keys are needed. There is an optional OpenAI-compatible parser that is used only if `OPENAI_API_KEY` is set.
- `src/lib/parser.js` is the core:
  - Rule-based Hindi/Hinglish/Bhojpuri understanding.
  - Devanagari and Roman input, transliterated with schwa deletion in `translit.js`.
  - Hindi number words; phonetic name matching.
  - Same-name ambiguity ("Kaunsa Ramesh?"), unknown names, missing amounts, big-advance warning.
  - Corrections ("nahi, Pappu poora din tha"), intents (add worker, settlement, undo, all paid), worker queries (balance, days, dispute by weekday).
- Screens:
  - Today: mic, review cards, voice questions.
  - Workers: calendar, rate and language, printable work-days certificate.
  - Settle: weekly table, "Sabka payment ho gaya".
  - Messages: simulated WhatsApp with TTS play.
  - Disputes: accept or reject.
  - Worker's phone: demo of the worker side.
  - Settings: language, speech language, auto-messages, AI parser status, reset demo data.
- Also included: undo (24 h), offline queue, Hindi/English UI.
- Seed data: 8 workers, including two "Ramesh" (Yadav and Kumar) to demo ambiguity. Settings → "Reset demo data" restores it.
- Tests: `npm test` runs 19 parser and API tests, all passing.

## Status and what is left (do these, in order)

1. **Run and verify locally**:
   - `npm install && npm test && npm run build && npm start`, then open http://localhost:3000.
   - **Then `docker compose up --build`**. This has **never been run for real**: the cloud sandbox could not reach Docker Hub. The same steps were simulated without Docker from a clean clone and worked. If the Docker build fails, fix the Dockerfile and keep it simple.
2. **GitHub**: create a **public** repo `hisaab-bolo` under `iabhinavrajput` and push. Ask Abhinav before pushing.
3. **Live link (optional)**: deploy the GitHub repo on Render as a free Docker web service. HTTPS is needed for the mic.
   - It sleeps after 15 minutes idle and takes about a minute to wake.
   - Its filesystem is ephemeral, so demo data re-seeds itself.
4. **Abhinav tests by voice in Chrome**, using the Voice Test Checklist (below). If a test fails, he will paste what the app heard (the text after "हमने सुना"). Fix the parser and add a test for that sentence in `tests/parser.test.js`.
5. **Demo video**: Abhinav records it from the demo script and uploads it to YouTube as unlisted, 3 minutes or less.
6. The **pitch deck PDF** (`Hisaab_Bolo_Pitch_Deck.pdf`, 11 slides) was made in the chat and is not in this repo. If the GitHub and YouTube links are known, they can be added to the deck's last slide.
7. Ayush submits before **30 Nov, 11:59 pm IST**.

## Voice test checklist

Open the demo khata at `/?demo` and reset it first (Settings → "Reset demo data"). Hold the mic, speak, release. Every change that moves money or removes data asks a spoken "हाँ / ना" first.

| # | Say | Expected |
| --- | --- | --- |
| 1 | "Aaj Ramesh, Suresh aur Gopal aaye. Pappu half day. Suresh ko advance diya." | Asks "कौन सा रमेश? रमेश यादव या रमेश कुमार?" |
| 2 | "Yadav wala" | Asks "Gopal लिस्ट में नहीं है। नया मज़दूर जोड़ें?" |
| 3 | "Haan" | Asks Gopal's daily wage ("…की रोज़ की मज़दूरी कितनी है?") |
| 4 | "Paanch sau" | Gopal is added at ₹500; asks "सुरेश को कितना एडवांस दिया?" |
| 5 | "Teen sau" | Reads the entry back by name: "आज रमेश यादव, सुरेश, Gopal, पप्पू आए। पप्पू आधा दिन। सुरेश को ₹300 एडवांस। बाकी 5 लोगों का नाम नहीं आया, उन्हें छुट्टी मानेंगे। सेव करें?" |
| 6 | "Nahi, Pappu poora din tha" | Only Pappu's card changes, then it reads back again |
| 7 | "Haan, save karo" | Says it saved and the messages were sent |
| 8 | 📱 Worker's phone (Ramesh Yadav) → "Mera kitna baaki hai?" | Speaks Ramesh's balance |
| 9 | Same phone → "Main mangal ko bhi aaya tha" | A complaint for last Tuesday (the demo has Ramesh Yadav absent that day) |
| 10 | Disputes tab → "Maan liya" → "Haan" | The claim is accepted, the worker is told, the calendar day turns green |
| 11 | Settle tab → "Sabka payment ho gaya" → "Haan" | All balances go to ₹0 |

## Demo video script (about 2:55)

- **0:00 to 0:15**: the problem, over the home screen.
- **0:15 to 0:50**: checklist steps 1 to 5 (which Ramesh, add Gopal with his wage, Suresh's advance, the read-back).
- **0:50 to 1:10**: correction and save (steps 6 and 7).
- **1:10 to 1:30**: Messages → play Pappu's Bhojpuri message.
- **1:30 to 2:05**: Worker's phone. Ask the balance, then "Main mangal ko bhi aaya tha" → Disputes → "Maan liya" → "Haan", and the calendar turns green.
- **2:05 to 2:25**: Settle → "Sabka payment ho gaya" → "Haan".
- **2:25 to 2:40**: "Pappu ko teen hazaar advance" shows the warning, then Cancel. Show the work-days certificate.
- **2:40 to 2:55**: one command, `docker compose up`, no API keys; next step is a pilot with 10 thekedars in Lucknow.

## Rules for changes

- Keep `docker compose up` working with **no keys and no .env**. Never commit `.env` or real keys.
- Keep the core flow voice-first; typing is only a fallback.
- Run `npm test` after any parser change.
- Ask before pushing, before anything public, and before deleting anything.
