// Two-week A/B rotation with mobility and recovery days. Each cycle week starts on
// `schedule.firstDay` (0 = Sunday ... 6 = Saturday; 1 = Monday if unset). Days of the cycle week:
//   Week 1: day 1 A, day 3 B, day 5 A     Week 2: day 1 B, day 3 A, day 5 B
//   days 2 + 6: mobility                  days 4 + 7: recovery
// With a Monday start that is Mon/Wed/Fri training, Tue/Sat mobility, Thu/Sun recovery.
// Workouts can be moved; a move may never put two strength days back to back.

import { addDays, daysBetween, weekday, weekDates, weekStart } from './dates.js';


export const STRENGTH = ['A', 'B'];
export const isStrength = (t) => t === 'A' || t === 'B';

// Which week of the cycle (0 = Week 1, 1 = Week 2) a date falls in.
export const firstDayOf = (schedule) => (schedule && Number.isInteger(schedule.firstDay) ? schedule.firstDay : 1);

export function cycleWeek(iso, anchor, firstDay = 1) {
  const weeks = Math.floor(daysBetween(weekStart(anchor, firstDay), weekStart(iso, firstDay)) / 7);
  return ((weeks % 2) + 2) % 2;
}

export function baseType(iso, anchor, firstDay = 1) {
  const day = (weekday(iso) - firstDay + 7) % 7; // 0 = first day of the cycle week
  const wk = cycleWeek(iso, anchor, firstDay);
  switch (day) {
    case 0: return wk === 0 ? 'A' : 'B';
    case 2: return wk === 0 ? 'B' : 'A';
    case 4: return wk === 0 ? 'A' : 'B';
    case 1: case 5: return 'mobility';
    default: return 'recovery';
  }
}

// Weekday numbers (0 = Sunday) of each kind of day, for labels.
export function dayLayout(firstDay = 1) {
  const at = (n) => (firstDay + n) % 7;
  return { strength: [at(0), at(2), at(4)], mobility: [at(1), at(5)], recovery: [at(3), at(6)] };
}

// The plan for a date, after any reschedule.
export function planFor(iso, schedule) {
  const o = schedule.overrides && schedule.overrides[iso];
  if (o) return o.type;
  return baseType(iso, schedule.anchor, firstDayOf(schedule));
}

export function overrideFor(iso, schedule) {
  return (schedule.overrides && schedule.overrides[iso]) || null;
}

// Did the user finish a strength (or given type) session on this date?
export function completedOn(iso, sessions, types = STRENGTH) {
  return sessions.find((s) => s.date === iso && s.status === 'completed' && types.includes(s.type)) || null;
}

function strengthActivityOn(iso, schedule, sessions, ignoreDate) {
  if (iso === ignoreDate) return !!completedOn(iso, sessions);
  return isStrength(planFor(iso, schedule)) || !!completedOn(iso, sessions);
}

// Dates a strength workout on `from` could move to, within `horizon` days after `today`.
// Rules: target is not already a strength day, and neither neighbour is a strength day,
// so there are never two hard days in a row and no "make-up" doubling.
export function validMoveTargets(from, schedule, sessions, today, horizon = 6) {
  const out = [];
  for (let i = 0; i <= horizon; i++) {
    const d = addDays(today, i);
    if (d === from) continue;
    if (strengthActivityOn(d, schedule, sessions, from)) continue;
    if (strengthActivityOn(addDays(d, -1), schedule, sessions, from)) continue;
    if (strengthActivityOn(addDays(d, 1), schedule, sessions, from)) continue;
    out.push(d);
  }
  return out;
}

// Returns a new schedule with the workout moved. Throws if the move is not allowed.
export function moveWorkout(schedule, sessions, from, to, today) {
  const type = planFor(from, schedule);
  if (!isStrength(type)) throw new Error('Only strength workouts can be moved');
  if (!validMoveTargets(from, schedule, sessions, today, 30).includes(to)) {
    throw new Error('That day would put two strength sessions back to back');
  }
  const overrides = { ...(schedule.overrides || {}) };
  overrides[from] = { type: 'recovery', note: `moved to ${to}` };
  overrides[to] = { type, movedFrom: from };
  return { ...schedule, overrides };
}

// Shift the rest of the week's strength workouts later so a missed one is done today,
// e.g. missed Monday A -> Tue A, Thu B, Sat A. Anything that would spill past Sunday, or land
// next to another strength day, is simply dropped (no doubling up).
export function shiftWeek(schedule, sessions, from, today) {
  const k = Math.max(1, daysBetween(from, today));
  const fd = firstDayOf(schedule);
  const sunday = addDays(weekStart(from, fd), 6); // last day of this cycle week
  const moves = weekDates(from, fd)
    .filter((d) => d >= from && isStrength(planFor(d, schedule)) && !completedOn(d, sessions))
    .map((d) => ({ from: d, to: addDays(d, k), type: planFor(d, schedule) }));
  const next = { ...schedule, overrides: { ...(schedule.overrides || {}) } };
  for (const m of moves) {
    const displaced = planFor(m.to, schedule);
    next.overrides[m.from] = { type: displaced === 'mobility' ? 'mobility' : 'recovery', note: 'week shifted' };
  }
  const placed = [];
  for (const m of moves) {
    if (m.to > sunday) continue;
    next.overrides[m.to] = { type: m.type, movedFrom: m.from };
    placed.push(m);
  }
  for (const m of [...placed].reverse()) {
    const hard = (d) => isStrength(planFor(d, next)) || !!completedOn(d, sessions);
    if (hard(addDays(m.to, -1)) || hard(addDays(m.to, 1))) {
      next.overrides[m.to] = { type: 'recovery', note: 'skipped (week shifted)' };
      placed.splice(placed.indexOf(m), 1);
    }
  }
  return { schedule: next, placed };
}

// Make up a missed workout today, leaving the rest of the week as planned. This may put two
// strength days back to back, so the UI only offers it as an explicit choice with a warning.
export function makeUpToday(schedule, sessions, from, today) {
  const type = planFor(from, schedule);
  if (!isStrength(type)) throw new Error('Only strength workouts can be made up');
  const overrides = { ...(schedule.overrides || {}) };
  overrides[from] = { type: 'recovery', note: `made up on ${today}` };
  overrides[today] = { type, movedFrom: from, makeUp: true };
  const next = { ...schedule, overrides };
  const hard = (d) => isStrength(planFor(d, next)) || !!completedOn(d, sessions);
  return { schedule: next, backToBack: hard(addDays(today, -1)) || hard(addDays(today, 1)) };
}

// Mark a planned workout as skipped. Missing a session is fine: nothing is made up.
export function skipWorkout(schedule, date) {
  const overrides = { ...(schedule.overrides || {}) };
  overrides[date] = { type: 'recovery', note: 'skipped', skipped: planFor(date, schedule) };
  return { ...schedule, overrides };
}

export function clearOverride(schedule, date) {
  const overrides = { ...(schedule.overrides || {}) };
  delete overrides[date];
  return { ...schedule, overrides };
}

// Next strength workout from `today` (inclusive) that has not been done yet.
export function nextWorkout(schedule, sessions, today, horizon = 14) {
  for (let i = 0; i <= horizon; i++) {
    const d = addDays(today, i);
    const t = planFor(d, schedule);
    if (isStrength(t) && !completedOn(d, sessions)) return { date: d, type: t };
  }
  return null;
}

export function upcoming(schedule, today, days = 7) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i);
    return { date, type: planFor(date, schedule), override: overrideFor(date, schedule) };
  });
}

// Past planned strength days this week that were neither done nor moved: shown gently,
// with an option to move them. They are never counted as "failed".
export function missedThisWeek(schedule, sessions, today, startDate = '') {
  return weekDates(today, firstDayOf(schedule))
    .filter((d) => d < today && d >= startDate)
    .filter((d) => isStrength(planFor(d, schedule)) && !completedOn(d, sessions))
    .map((d) => ({ date: d, type: planFor(d, schedule) }));
}

export function weekSummary(schedule, sessions, today) {
  const days = weekDates(today, firstDayOf(schedule)).map((date) => {
    const type = planFor(date, schedule);
    const done = sessions.filter((s) => s.date === date && s.status === 'completed');
    return { date, type, done };
  });
  const plannedStrength = days.filter((d) => isStrength(d.type)).length;
  const doneStrength = days.filter((d) => d.done.some((s) => isStrength(s.type))).length;
  const plannedMobility = days.filter((d) => d.type === 'mobility').length;
  const doneMobility = days.filter((d) => d.done.some((s) => s.type === 'mobility')).length;
  return { days, plannedStrength, doneStrength, plannedMobility, doneMobility };
}

// The A/B workout to suggest if the user wants to train on an unplanned day:
// the opposite of the most recent completed strength session.
export function suggestedType(sessions) {
  const last = [...sessions].filter((s) => s.status === 'completed' && isStrength(s.type))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return last ? (last.type === 'A' ? 'B' : 'A') : 'A';
}

// Warn if training strength today would make back-to-back hard days.
export function backToBackWarning(sessions, today) {
  const y = addDays(today, -1);
  return !!completedOn(y, sessions);
}
