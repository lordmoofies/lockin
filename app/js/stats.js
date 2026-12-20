// Analytics computations (pure).

import { getVariation } from './data.js';
import { addDays, mondayOf } from './dates.js';
import { personalBest, setValue } from './progression.js';
import { isStrength } from './schedule.js';

export function variationsWithData(sessions) {
  const ids = new Set();
  for (const s of sessions) {
    if (s.status !== 'completed') continue;
    for (const ex of s.exercises || []) if (!ex.skipped && ex.sets && ex.sets.length && getVariation(ex.variationId)) ids.add(ex.variationId);
  }
  return [...ids];
}

// Points per session for one variation. metric: 'best' | 'total' | 'sets'
// Returns {series: [{name, points:[{date, value}]}]}
export function seriesFor(sessions, variationId, metric = 'best', fromDate = null) {
  const rows = [];
  for (const s of sessions) {
    if (s.status !== 'completed' || (fromDate && s.date < fromDate)) continue;
    for (const ex of s.exercises || []) {
      if (ex.variationId !== variationId || ex.skipped || !ex.sets || !ex.sets.length) continue;
      rows.push({ date: s.date, values: ex.sets.map(setValue), test: s.type === 'test' });
    }
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (metric === 'sets') {
    const n = Math.min(4, Math.max(0, ...rows.filter((r) => !r.test).map((r) => r.values.length)));
    return {
      series: Array.from({ length: n }, (_, i) => ({
        name: `Set ${i + 1}`,
        points: rows.filter((r) => !r.test && r.values[i] != null).map((r) => ({ date: r.date, value: r.values[i] })),
      })),
    };
  }
  if (metric === 'total') {
    return { series: [{ name: 'Total', points: rows.filter((r) => !r.test).map((r) => ({ date: r.date, value: r.values.reduce((a, b) => a + b, 0) })) }] };
  }
  return { series: [{ name: 'Best set', points: rows.map((r) => ({ date: r.date, value: Math.max(...r.values) })) }] };
}

export function totalWorkingVolume(sessions, variationId) {
  let total = 0;
  for (const s of sessions) {
    if (s.status !== 'completed' || s.type === 'test') continue;
    for (const ex of s.exercises || []) {
      if (ex.variationId === variationId && !ex.skipped) total += (ex.sets || []).reduce((a, set) => a + setValue(set), 0);
    }
  }
  return total;
}

export function personalRecords(sessions) {
  return variationsWithData(sessions)
    .map((id) => ({ variationId: id, ...personalBest(sessions, id), total: totalWorkingVolume(sessions, id), unit: getVariation(id).unit }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// PRs set within the last `days` days: a set that beat everything before it.
export function recentPRs(sessions, today, days = 30) {
  const from = addDays(today, -days);
  const sorted = sessions.filter((s) => s.status === 'completed').sort((a, b) => (a.date < b.date ? -1 : 1));
  const best = {};
  const out = [];
  for (const s of sorted) {
    for (const ex of s.exercises || []) {
      if (ex.skipped || !ex.sets || !ex.sets.length || !getVariation(ex.variationId)) continue;
      const top = Math.max(...ex.sets.map(setValue));
      const prevBest = best[ex.variationId];
      if (prevBest == null || top > prevBest) {
        if (prevBest != null && s.date >= from) out.push({ variationId: ex.variationId, value: top, previous: prevBest, date: s.date });
        best[ex.variationId] = top;
      }
    }
  }
  return out.reverse();
}

// Completed workouts per week (Monday-start), last `weeks` weeks.
export function weeklyCounts(sessions, today, weeks = 12) {
  const thisMon = mondayOf(today);
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addDays(thisMon, -7 * i);
    const end = addDays(start, 6);
    const inWeek = sessions.filter((s) => s.status === 'completed' && s.date >= start && s.date <= end);
    out.push({ week: start, strength: inWeek.filter((s) => isStrength(s.type)).length, mobility: inWeek.filter((s) => s.type === 'mobility').length });
  }
  return out;
}

export function goalProgress(sessions, goal) {
  const pb = personalBest(sessions, goal.variationId);
  const current = pb ? pb.value : 0;
  return { ...goal, current, pct: Math.min(100, Math.round((current / goal.target) * 100)) };
}

// Plain-language weekly summary computed locally (no AI).
export function localWeeklySummary(state, today) {
  const start = addDays(today, -6);
  const week = state.sessions.filter((s) => s.status === 'completed' && s.date >= start && s.date <= today);
  const strength = week.filter((s) => isStrength(s.type)).length;
  const mobility = week.filter((s) => s.type === 'mobility').length;
  const prs = recentPRs(state.sessions, today, 7);
  const pain = [];
  for (const s of week) for (const ex of s.exercises || []) if (ex.pain) pain.push(ex.variationId);
  const lines = [`Last 7 days: ${strength} strength workout${strength === 1 ? '' : 's'} and ${mobility} mobility session${mobility === 1 ? '' : 's'}.`];
  if (prs.length) lines.push(`New bests: ${prs.map((p) => `${getVariation(p.variationId).name} ${p.value}`).join(', ')}.`);
  if (pain.length) lines.push(`Pain was noted on: ${[...new Set(pain)].map((id) => getVariation(id)?.name || id).join(', ')}. Those exercises will not progress until it settles. If it persists, get it assessed.`);
  if (!strength && !mobility) lines.push('No sessions logged this week. That is fine: pick up with the next scheduled workout, no catch-up needed.');
  return lines.join(' ');
}
