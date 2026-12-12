// Numbers behind the pictures: calendars, runs of days, and money bars.
// Pure functions over the khata, shared by the contractor and the worker screens.
import { summary, balance, addDays, weekStart, weekEnd, todayISO } from './ledger.js';

const pad = (n) => String(n).padStart(2, '0');
export const monthDays = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
export const shiftMonth = (ym, n) => {
  const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 15);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

// every day of a month with what happened on it
export function monthGrid(db, worker, ym) {
  const att = new Map(db.attendance.filter((a) => a.workerId === worker.id && a.date.startsWith(ym)).map((a) => [a.date, a]));
  const money = db.money.filter((m) => m.workerId === worker.id && m.date.startsWith(ym));
  const open = new Set((db.disputes || []).filter((d) => d.workerId === worker.id && d.status === 'open' && d.date).map((d) => d.date));
  return Array.from({ length: monthDays(ym) }, (_, i) => {
    const date = `${ym}-${pad(i + 1)}`;
    const a = att.get(date);
    return { date, status: a?.status || null, extra: a?.extra || 0, otHours: a?.otHours || 0, money: money.filter((m) => m.date === date), dispute: open.has(date) };
  });
}

// "came" (full or half), "away" (absent or work closed) or "none" (nothing written)
const kindOf = (status) => (status === 'full' || status === 'half' ? 'came' : status === 'absent' || status === 'closed' ? 'away' : 'none');

// unbroken stretches: 12 to 20 came (9 days), 21 to 23 away (3 days). Days with nothing written are their own run.
export function runs(db, worker, from, to) {
  const att = new Map(db.attendance.filter((a) => a.workerId === worker.id && a.date >= from && a.date <= to).map((a) => [a.date, a.status]));
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const kind = kindOf(att.get(d));
    const last = out[out.length - 1];
    if (last && last.kind === kind) { last.to = d; last.days++; if (att.get(d) === 'half') last.half++; }
    else out.push({ kind, from: d, to: d, days: 1, half: att.get(d) === 'half' ? 1 : 0 });
  }
  return out;
}

export function periodRange(period, today = todayISO()) {
  if (period === 'week') return { from: weekStart(today), to: weekEnd(today) };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${pad(monthDays(today.slice(0, 7)))}` };
  return { from: '0000-01-01', to: '9999-12-31' };
}

// one worker's money for a period. "due" and "owes" are always the running balance (what is left today),
// the other numbers are what happened inside the period.
export function workerMoney(db, worker, period = 'all', today = todayISO()) {
  const { from, to } = periodRange(period, today);
  const s = summary(db, worker, from, to);
  const bal = balance(db, worker);
  const earned = Math.round(s.earned + s.credit);
  const got = Math.round(s.payment + s.advance);
  return { ...s, earned, got, paid: s.payment, due: Math.max(0, bal), owes: Math.max(0, -bal), balance: bal };
}

export function crewMoney(db, today = todayISO(), period = 'all') {
  const workers = db.workers.filter((w) => !w.inactive);
  const rows = workers.map((w) => ({ w, m: workerMoney(db, w, period, today) }));
  const sum = (f) => rows.reduce((x, r) => x + f(r.m), 0);
  return {
    given: Math.round(sum((m) => m.got)),
    paid: Math.round(sum((m) => m.payment)),
    advance: Math.round(sum((m) => m.advance)),
    deduction: Math.round(sum((m) => m.deduction)),
    earned: Math.round(sum((m) => m.earned)),
    due: Math.round(sum((m) => m.due)),
    owed: Math.round(sum((m) => m.owes)),
    total: rows.length,
    clear: rows.filter((r) => r.m.balance === 0).length,
    withDue: rows.filter((r) => r.m.due > 0).length,
    withOwe: rows.filter((r) => r.m.owes > 0).length,
    rows: rows.sort((a, b) => b.m.due - a.m.due || b.m.owes - a.m.owes),
  };
}

// how many came, half and away on each of the last n days
export function crewDays(db, today = todayISO(), n = 14) {
  const active = new Set(db.workers.filter((w) => !w.inactive).map((w) => w.id));
  return Array.from({ length: n }, (_, i) => {
    const date = addDays(today, i - n + 1);
    const day = db.attendance.filter((a) => a.date === date && active.has(a.workerId));
    return { date, full: day.filter((a) => a.status === 'full').length, half: day.filter((a) => a.status === 'half').length, absent: day.filter((a) => a.status === 'absent').length, closed: day.some((a) => a.status === 'closed') };
  });
}
