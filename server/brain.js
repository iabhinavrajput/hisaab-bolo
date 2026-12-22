// The AI brain. Every spoken sentence goes here first: Gemini (or any OpenAI-compatible model)
// reads what was meant, with the app's state, and answers with one small JSON action.
// The screens act on that action. If the model cannot be reached, the screens use the
// built-in rule parser as a backup, so the app keeps working.
import crypto from 'node:crypto';

const KEY = process.env.OPENAI_API_KEY || '';
const BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
// sums over many records need a stronger model than quick sentences do
const SUM_MODEL = process.env.AI_SUMMARY_MODEL || (/generativelanguage/.test(BASE) ? 'gemini-3.8-flash' : MODEL);

const COMMON = `You are the ears of "Hisaab Bolo", a voice-first wage and attendance khata for Indian labour contractors (thekedars) and their daily-wage workers.
Speech-to-text gives you what was said: Hindi, Bhojpuri, Hinglish or English, in Devanagari or Roman letters, with no punctuation and with STT mistakes (names misspelt, "ओवरटाइम" written "और टाइम", Bhojpuri "आइल" written "Island").
Understand the MEANING, do careful named-entity recognition (worker names, rupee amounts, dates, hours), and map every entity to the data given. Names that sound alike are the same person ("रमेस" = "Ramesh", "Suresh" = "सुरेश"); a surname alone ("Yadav wala") means the worker with that surname.
Dates: give real dates as YYYY-MM-DD. "aaj" = today, "kal" (about the past) = yesterday, "parson" = day before yesterday, a weekday name = the most recent such day on or before today.
Never invent a worker, an amount or a date that was not said. Answer with ONE JSON object only.`;

const TASKS = {
  // the contractor's main mic: entries, corrections, answers to the app's questions, commands
  today: `The contractor is speaking on the main screen. The input has: today, weekday, state, question, draft, newWorker, pendingCommand, workers [{id,name,nameHi,rate}], speech.
state is "home" (nothing open), "review" (an entry draft is being checked; question is what the app just asked, or null when it read the draft back and asked "save?"), "add" (a new worker is being added; newWorker is the draft) or "confirm" (the app asked yes/no for pendingCommand).
Return {"action": ..., ...} with one of these actions:
- "entry": a new record of the day. Fields: date, others, closed, items.
  others = what happens to workers NOT named: "absent" when he listed who came ("Ramesh aur Suresh aaye"), "present" when he listed only who did not come or said "baaki sab aaye", "none" when only money/overtime was said.
  closed = true when work was closed for everybody (rain, holiday).
  items = [{workerId, candidates, heardName, nameRoman, status, advance, payment, deduction, otHours, extraHazri, needsAmount}] for each person he NAMED (never list people only covered by "sab"/"baaki"; use others).
    workerId: the listed worker meant. candidates: when the name fits 2+ listed workers (e.g. two Rameshes and no surname said): their ids, with workerId null. A name not in the list: workerId null, candidates [], nameRoman = that name in Roman letters ("गोपाल" -> "Gopal").
    heardName: his exact words for that person. status: "full" (aaya, aaye, present, haazir, late but came), "half" (half day, aadha din), "absent" (nahi aaya, chhutti, naga) or null when only money was said.
    Money with no kind word is advance; payment/bhugtan/paid/hisaab chukta is payment; "kaat lo"/katauti is deduction; kharchi/peshgi is advance. Money given but no amount said: needsAmount "advance"/"payment" and the amount 0.
    otHours: overtime hours ("2 ghante overtime" = 2). extraHazri: "dedh hazri" = 0.5, "double hazri" = 1.
- "fix" (state review): he corrects the draft ("nahi, Pappu poora din tha", "300 nahi 400", "Pappu ko hata do", "advance nahi payment tha", "kal ka hai", "Pappu nahi Mohan aaya"). Return the WHOLE corrected entry with the same fields as "entry": everyone who should stay, unchanged people exactly as in the draft.
- "yes" / "no": agrees / disagrees with the question or pendingCommand ("haan", "theek hai", "sahi hai", "save karo", "kar do", "yes", "yeah", "ok", "correct", "go ahead", "save it" / "nahi", "mat karo", "galat", "no", "wrong", "don't"). In review with question null, "yes" means save. In state "add", agreeing with newWorker ("yes", "haan", "add him", "jodo") is "yes", never "new_worker" or "add_worker" again.
- "cancel": drop what is open ("rehne do", "cancel", "radd karo", "chhod do").
- "wait": he asks for a moment ("ek minute", "ruko").
- "pick": answer to "which one?": workerIds = the chosen ids ("dono" = both). When question.type is "ambiguous", a short answer naming one of the options ("Yadav wala", "the Kumar one", "pehla wala") is ALWAYS "pick", never "fix".
- "amount": a rupee number answering an amount or daily-wage question: amount.
- "new_worker": answer to "<name> is not in the list, add as new?" meaning yes, add (rate if he said it).
- "existing": the unknown name was really this listed worker: workerId.
- "skip": do not add / skip this name ("galti se bola", "mat jodo").
- "add_worker": he wants to add a worker: name (Roman), nameHi (Devanagari), rate, phone, language "hi" | "en" (the language the WORKER speaks, only if he said it; else "hi").
  phone: exactly the 10 digits he said, digits only (no spaces, no +91, no 0 in front); spoken digit words ("nau aath saat", "nine eight seven") become digits. Never make up a phone; leave it "" if none was said.
- "worker_edit" (state add): a change to newWorker: any of name, nameHi, rate, phone, language. Use it for "naam Rajesh hai", "name is Rajesh", "600 roz", "rate 600", "number 98765 43210", "phone number is ...", "mobile hai ...", "wo English bolta hai", "he speaks Hindi". Give only the fields that change (phone as above; language "hi" | "en"). If he gives a number AND agrees in the same sentence ("haan, number 98765 43210"), still use "worker_edit".
- "undo": remove the last saved entry. "summary": he wants the whole picture (how much he gave, who is owed). "settle": show this week's settlement. "all_paid": everyone was paid in full. "settle_one": workerId was paid in full.
- "ask_worker": ONLY a plain "how much is due / how many days" question about one worker: workerId (or candidates). Any other question about a worker (when did he last come, which days, last month, how much was paid on a date, compare) is "ask". "ask_who": who came / did not come on a day: date, absent true when asking who did NOT come.
- "set_rate": change a worker's daily wage: workerId, rate = the NEW rate ("50 badha do" on 500 = 550). "remove_worker": the worker left: workerId.
- "ask": any other question about his khata or about the app ("sabse zyada kiska baaki hai", "is mahine kitna diya", "kaun teen din se nahi aaya", "who took the most advance", "app kaise chalate hain"): question = the question in his words.
- "multi": the sentence holds MORE THAN ONE separate task (an entry AND a question, an entry AND a new worker, undo AND a new entry, two questions): {"action":"multi","steps":[...]} where each step is a full action object from this list, in the order he said them. Everything about attendance and money of one day goes in ONE "entry" step. Never use "multi" for a single task.
- "unclear": you cannot tell.`,

  // any question about the khata or the app, answered from numbers the app has already added up
  ask: `The contractor asks a question about his khata or about the app. Input: today, weekday, lang ("hi" or "en"), question, facts, help.
facts.workers: [{name, nameHi, rate, language, dueNow, owesNow, lastCame, week, month, lastMonth, allTime, last31: {full:[dates], half:[dates], absent:[dates]}}] where week/month/lastMonth/allTime = {days, earned, payment, advance, deduction} for that period.
dueNow = what he still has to pay that worker today. owesNow = what that worker took more than he earned.
facts.crew: {week, month, all} totals {given, paid, advance, deduction, earned, due, owed, total, clear, withDue, withOwe}. facts.days: the last 14 days {date, full, half, absent, closed}. facts.money: recent payments/advances {name, date, type, amount}.
help: what the app can do and how.
Answer ONLY from facts and help. The totals are already added up: use them as they are, never add records up yourself when a total exists. Choose the period the question means (this week = week, this month = month, last month = lastMonth, so far / in total = allTime).
Return {"answer": "..."}: 1 to 3 short sentences to be SPOKEN, in lang (hi: simple Hindi in Devanagari, names as nameHi when given; en: plain English). Amounts like ₹1,500. Say dates the way people speak, never as 2026-12-12: "yesterday"/"कल" or "today"/"आज" when it is, otherwise day and month with the weekday ("Friday, 12 December" / "शुक्रवार, 12 दिसंबर"). If the facts do not hold the answer, say so in one line.`,

  // the Settle screen
  settle: `The contractor is on the weekly settlement screen. Input: today, state ("confirm" = the app asked yes/no for pendingCommand, "which" = it asked which worker, else "home"), pendingCommand, workers [{id,name,nameHi,due}], speech.
Return one of:
- {"action":"yes"} / {"action":"no"}: answer to the yes/no question.
- {"action":"all_paid","except":[ids]}: everyone was paid in full (except those he named, if any).
- {"action":"settle_one","workerId":id} or with "candidates":[ids] when unsure which: one worker paid in full.
- {"action":"pay","items":[{"workerId":id,"payment":n,"advance":n}]}: specific amounts given.
- {"action":"ask_due","workerId":id}: how much is due to one worker. {"action":"ask_total"}: how much is due in all.
A statement like "sabka payment ho gaya", "sab ko paise de diye", "everyone is paid" is all_paid. It is ask_total only when clearly asked: it starts with "kya", ends with "?", or asks "kitna".
In state "which", his words answer which worker was meant in pendingCommand: return the action of his first sentence with that worker.
- {"action":"unclear"}.`,

  // the contractor answers a worker's complaint
  dispute: `The contractor is answering a worker's complaint by voice. Input: claim {kind, date, amount, hours, text} (kind is one of attendance, fullday, overtime, advance, deduction, payment, rate, advance_request, leave, injury, general), speech.
Decide what he means: {"action":"accept"} (he agrees, "maan liya", "haan sahi hai", "de do", "jod do"), {"action":"reject"} (he refuses, "nahi aaya tha", "jhooth", "mana kar do"), {"action":"ask"} (not sure, "baad mein", "pata nahi") or, for injury and general, {"action":"accept"} means he has seen it and is acting. Add "half": true when he says the day was only a half day. Add "amount": n when he says a rupee amount (or hours for overtime).`,

  // short answers: yes / no / an amount
  reply: `The app asked a short question and waits for the answer. Input: question, expect (list of "yes", "no", "amount"), speech.
Return {"action":"yes"} | {"action":"no"} | {"action":"amount","amount":n} | {"action":"cancel"} | {"action":"unclear"}. "haan", "theek hai", "kar do" are yes; "nahi", "mat", "rehne do" are no.`,

  // the worker's phone: questions and complaints
  worker: `A daily-wage worker is asking about his OWN account on his phone. Input: today, self {name,nameHi,rate}, waitingFor (what the app asked him last, or null: {intent:"ask_date"|"ask_kind", kind}), speech.
Return {"intent": ..., ...}:
- "summary" (his whole account: "mera poora hisaab", "mahine ka hisaab"; period "month" when he says month, else "all")
- "balance" (how much is due to me), "days" (days this week), "month_days" (days this month), "advance" (advance this week), "rate" (my daily wage), "payday" (when will I be paid), "overtime_q" (my overtime), "status" with date (was my attendance marked that day)
- "dispute": a complaint or claim. kind: "attendance" (I came that day but it is not marked), "fullday" (I worked a full day but half was marked), "overtime" (hours), "advance" (advance written wrong; amount = the difference), "deduction", "payment" (I was paid less / not paid), "rate" (my rate is wrong; amount = the rate he says), "advance_request" (please give me an advance; amount), "leave" (I will be away; date), "injury", "general". Include date (YYYY-MM-DD) when said, amount, hours.
- "ask_date": a day-based complaint without a day said (kind). "ask_kind": he says his account is wrong but not about what.
- "other_worker": he asks about someone else. "noted": he only tells something (e.g. "kal aaunga"). "cancelled": "rehne do". "help": anything else.
When waitingFor is given, his speech is usually the answer to it (a day or a kind): complete that complaint.`,

  // the first screen: who is speaking
  start: `The first screen asks "who are you?". Input: speech. Return {"role":"boss"} for a contractor/thekedar/malik, {"role":"worker"} for a worker/mazdoor/labour, {"role":"demo"} for demo/sample/try, else {"role":null}.`,

  // the summaries: all the arithmetic is done by the model
  crew_summary: `Make the contractor's money summary. Input: today, lang ("hi" or "en"), period {name, from, to}, workers [{id,name,nameHi,rate}], attendance [{workerId,date,status,extra,rate}], money [{workerId,date,type,amount}].
Rules: one attendance record earns (record.rate, or else the worker's rate) x (1 for "full", 0.5 for "half", 0 for "absent"/"closed", plus extra). For each worker, over ALL records (all time): balance = earned + credit - advance - payment - deduction; due = max(0, balance); owes = max(0, -balance).
Inside the period only (date between from and to): days (full = 1, half = 0.5), earned (+ credit), payment, advance, deduction.
Return {"rows":[{"id","days","earned","payment","advance","deduction","due","owes"}], "given": sum of payment+advance in the period, "paid": payment in period, "advance": advance in period, "earned": earned in period, "due": sum of due, "owed": sum of owes, "total": number of workers, "clear": workers with balance exactly 0, "withDue": workers with due > 0, "withOwe": workers with owes > 0, "text": 2-3 short spoken sentences for the contractor in lang (Hindi in Devanagari for "hi", plain English for "en"): how much he gave, how many are paid up, how much he still owes and to how many, who took extra. Use rupee amounts like ₹1,500. Round rupees to whole numbers. Be exact.}`,

  worker_summary: `Make one worker's account summary, to be spoken to him (he may not read). Input: today, lang ("hi" or "en"), period {name, from, to}, worker {name,nameHi,rate}, attendance [{date,status,extra,rate}], money [{date,type,amount}].
Rules: one attendance record earns (record.rate, or else the worker's rate) x (1 for "full", 0.5 for "half", 0 for "absent"/"closed", plus extra). Over ALL records: balance = earned + credit - advance - payment - deduction; due = max(0,balance); owes = max(0,-balance). Inside the period: days (full = 1, half = 0.5), earned (+ credit), payment, advance, deduction.
Return {"days","earned","payment","advance","deduction","due","owes","text"}. text: 3 short warm sentences addressed to him by first name with "जी" (hi) in his language (Hindi in Devanagari for "hi", plain English for "en"): days worked and wages earned in the period, money received and advance taken, and what is still due to him from the contractor (or how much extra he took, cut from next wages, or that the account is clear). Amounts like ₹1,500. Be exact.`,
};

export const brainEnabled = () => Boolean(KEY);

// a repeat of the same sentence in the same state is answered at once
const cache = new Map();
const remember = (k, v) => { cache.set(k, v); if (cache.size > 300) cache.delete(cache.keys().next().value); };

export async function think(task, input, { timeout = 6000 } = {}) {
  if (!KEY) { const e = new Error('key not set'); e.status = 501; throw e; }
  if (!TASKS[task]) { const e = new Error('unknown task'); e.status = 400; throw e; }
  const body = JSON.stringify(input);
  const key = crypto.createHash('sha256').update(task + body).digest('hex');
  if (cache.has(key)) return cache.get(key);
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      model: task.endsWith('summary') ? SUM_MODEL : MODEL,
      temperature: 0,
      // one worker's records are few: a quick think is exact. The whole crew needs the full think (slower, but right).
      ...(task === 'worker_summary' && /generativelanguage/.test(BASE) ? { reasoning_effort: 'low' } : {}),
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: `${COMMON}\n\n${TASKS[task]}` }, { role: 'user', content: body }],
    }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    const why = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`AI brain failed (${res.status}) on "${task}" with model "${task.endsWith('summary') ? SUM_MODEL : MODEL}": ${why}`);
    const e = new Error(`AI failed (${res.status})`); e.status = 502; throw e;
  }
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || '{}';
  const out = JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g, '').replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, ''));
  const one = Array.isArray(out) ? out[0] || {} : out;
  remember(key, one);
  return one;
}
