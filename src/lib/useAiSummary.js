// The summaries are worked out by the AI (server/brain.js: crew_summary, worker_summary).
// While it thinks, or if it cannot be reached, the app's own numbers are shown.
// The app's numbers also check the AI: where they differ, the screen says so (money must be right).
import { useEffect, useState } from 'react';
import { think } from './brain.js';

const KEYS = ['given', 'paid', 'advance', 'earned', 'due', 'owed', 'total', 'clear', 'withDue', 'withOwe', 'days', 'payment', 'deduction', 'owes'];

export function useAiSummary(task, context, db, today, enabled) {
  const [res, setRes] = useState({ loading: false, ai: null, sig: '' });
  // a new entry, payment or worker makes a new summary
  const sig = `${task}|${JSON.stringify(context)}|${db.attendance.length}|${db.money.length}|${db.money.reduce((x, m) => x + m.amount, 0)}|${db.attendance.map((a) => a.status[0]).join('')}|${db.workers.length}`;
  useEffect(() => {
    if (!enabled) { setRes({ loading: false, ai: null, sig }); return undefined; }
    let live = true;
    setRes((r) => ({ loading: true, ai: r.ai, sig: r.sig }));
    think(task, '', context, today).then((ai) => { if (live) setRes({ loading: false, ai: ai && typeof ai === 'object' ? ai : null, sig }); });
    return () => { live = false; };
  }, [sig, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  // ready: the answer is for what is on screen now (not the last period)
  return { loading: res.loading, ai: res.sig === sig ? res.ai : null, ready: !res.loading && res.sig === sig };
}

// AI numbers over the app's numbers; "checks" lists where the two differ
export function merged(ai, mine) {
  if (!ai) return { v: mine, checks: {} };
  const v = { ...mine };
  const checks = {};
  for (const k of KEYS) {
    if (!(k in mine)) continue;
    const n = Number(ai[k]);
    if (!Number.isFinite(n)) continue;
    v[k] = Math.round(n * 100) / 100;
    if (Math.abs(n - mine[k]) > 0.5) checks[k] = mine[k];
  }
  return { v, checks };
}
