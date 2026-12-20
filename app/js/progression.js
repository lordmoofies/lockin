// Deterministic progression engine. No AI involved.
//
// Rules, per exercise variation:
//  - First time: start at the bottom of the target range.
//  - After a session where every planned set reached the target, with form not breaking
//    down, no pain, and at least 1 rep in reserve: add 1 rep (or 5 s) next time, up to the top.
//  - Otherwise hold the target. Never drop because of a missed workout.
//  - After 3+ weeks away: ease back in a couple of steps below the last target.
//  - Suggest the next (harder) variation after two consecutive sessions with all planned sets
//    at the top of the range, controlled form and no pain. The user accepts or rejects it.
//  - Suggest an easier variation after reported pain, or two sessions in a row well below range.
//  - Reported pain always blocks progression.
//  - Self-resisted curls are subjective: reps stay fixed and guidance is based on effort.

import { getVariation, neighbours } from './data.js';
import { daysBetween } from './dates.js';

export const RIR_LABELS = { 0: '0 · max', 1: '1', 2: '2', 3: '3+' };

export function stepFor(v) {
  return v.unit === 'seconds' ? 5 : 1;
}

// The comparable value of a set: for left/right work, the weaker side.
export function setValue(set) {
  if (set == null) return 0;
  if (set.left != null || set.right != null) return Math.min(Number(set.left) || 0, Number(set.right) || 0);
  return Number(set.value) || 0;
}

// Completed, non-skipped performances of a variation, oldest first. Max tests are excluded.
export function performances(sessions, variationId) {
  const out = [];
  for (const s of sessions) {
    if (s.status !== 'completed' || s.type === 'test') continue;
    for (const ex of s.exercises || []) {
      if (ex.variationId !== variationId || ex.skipped || !ex.sets || ex.sets.length === 0) continue;
      out.push({ sessionId: s.id, date: s.date, ...ex });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function hitAll(perf, target, plannedSets) {
  const sets = perf.sets || [];
  const needed = perf.plannedSets || plannedSets || sets.length;
  if (sets.length < needed) return false;
  return sets.slice(0, needed).every((s) => setValue(s) >= target);
}

function clean(perf) {
  return !perf.pain && perf.form !== 'poor';
}

function avg(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

/**
 * Recommendation for the next session of a variation.
 * @returns {{target:number, min:number, max:number, unit:string, perSide:boolean,
 *   message:string, suggestion:null|{kind:'harder'|'easier', to:string, reason:string, key:string},
 *   painFlag:boolean, last:object|null}}
 */
export function recommend(variationId, sessions, { plannedSets, today, dismissed = [] } = {}) {
  const v = getVariation(variationId);
  if (!v) throw new Error(`Unknown variation ${variationId}`);
  const step = stepFor(v);
  const hist = performances(sessions, variationId);
  const last = hist[hist.length - 1] || null;
  const prev = hist[hist.length - 2] || null;
  const base = { min: v.min, max: v.max, unit: v.unit, perSide: !!v.perSide, last, painFlag: false, suggestion: null };
  const { easier, harder } = neighbours(variationId);
  const withSuggestion = (r, kind, to, reason) => {
    if (!to || !last) return r;
    const key = `${kind}:${variationId}:${last.sessionId}`;
    if (dismissed.includes(key)) return r;
    return { ...r, suggestion: { kind, to, reason, key } };
  };

  if (!last) {
    return { ...base, target: v.min, message: `First time: aim for ${v.min}${v.unit === 'seconds' ? ' s' : ''} per set and stop with 1–3 reps in reserve.` };
  }

  // Quick logs have no target: fall back to the most recent session that had one.
  const withTarget = [...hist].reverse().find((p) => Number(p.target) > 0);
  const lastTarget = Math.min(v.max, Math.max(v.min, Number(last.target) || (withTarget ? Number(withTarget.target) : v.min)));

  if (v.subjective) {
    const efforts = (last.sets || []).map((s) => Number(s.effort)).filter((n) => n > 0);
    const e = avg(efforts);
    let message = 'Keep resistance so that effort feels about 7–8 out of 10.';
    if (last.pain) message = 'You reported pain last time: use lighter resistance or skip, and stop if it hurts.';
    else if (efforts.length && e < 6) message = `Last effort averaged ${e.toFixed(1)}/10: press a little harder with the resisting hand.`;
    else if (efforts.length && e >= 9) message = `Last effort averaged ${e.toFixed(1)}/10: ease the resistance slightly and keep reps smooth.`;
    return { ...base, painFlag: !!last.pain, target: v.min, message };
  }

  if (last.pain) {
    const r = { ...base, painFlag: true, target: lastTarget,
      message: 'You reported pain last time, so there is no progression. Try the easier variation, reduce range, or skip. If pain keeps coming back, get it checked by a physio or doctor.' };
    return withSuggestion(r, 'easier', easier, 'Pain was reported');
  }

  if (today && daysBetween(last.date, today) > 21) {
    return { ...base, target: Math.max(v.min, lastTarget - 2 * step),
      message: 'Welcome back. Starting a little lighter for the first session; you will be back where you were quickly.' };
  }

  let target = lastTarget;
  let message;
  const allHit = hitAll(last, lastTarget, plannedSets);
  const rir = last.rir == null ? 2 : Number(last.rir);
  if (allHit && clean(last) && rir >= 1 && lastTarget < v.max) {
    // +1 step, or catch up to what every set already reached, never past the top of the range.
    const weakest = Math.min(...(last.sets || []).slice(0, last.plannedSets || plannedSets || 99).map(setValue));
    target = Math.min(v.max, Math.max(lastTarget + step, weakest));
    message = `All sets hit ${lastTarget} with reps in reserve: try ${target} per set.`;
  } else if (allHit && clean(last) && lastTarget >= v.max) {
    message = harder ? 'At the top of the range. Two clean sessions here unlock the next variation.'
      : 'At the top of the range for this exercise. Keep it controlled and slow the tempo.';
  } else if (allHit && rir === 0) {
    message = 'All sets hit, but the last one was a max effort. Repeat this target and aim to leave 1–3 reps in reserve.';
  } else if (last.form === 'poor') {
    message = 'Form broke down last time. Same target, focus on clean reps; stop the set when form slips.';
  } else {
    message = `Same target as last time: ${lastTarget} per set.`;
  }
  let r = { ...base, target, message };

  // Harder variation: two consecutive sessions, all planned sets at the top of the range.
  if (prev && harder) {
    const top = (p) => hitAll(p, v.max, plannedSets) && clean(p);
    if (top(last) && top(prev)) {
      r = withSuggestion(r, 'harder', harder, `Two sessions in a row with every set at ${v.max}${v.unit === 'seconds' ? ' s' : ''} and clean form.`);
    }
  }
  // Easier variation: two sessions in a row averaging clearly below the range.
  if (!r.suggestion && prev && easier) {
    const struggling = (p) => avg((p.sets || []).map(setValue)) < v.min - step || p.form === 'poor';
    if (struggling(last) && struggling(prev)) {
      r = withSuggestion(r, 'easier', easier, 'Two sessions below the target range. An easier variation builds the same strength.');
    }
  }
  return r;
}

// Best single set, best total and date for a variation (max tests included).
export function personalBest(sessions, variationId) {
  let best = null;
  for (const s of sessions) {
    if (s.status !== 'completed') continue;
    for (const ex of s.exercises || []) {
      if (ex.variationId !== variationId || ex.skipped) continue;
      for (const set of ex.sets || []) {
        const val = setValue(set);
        if (!best || val > best.value) best = { value: val, date: s.date, sessionId: s.id };
      }
    }
  }
  return best;
}
