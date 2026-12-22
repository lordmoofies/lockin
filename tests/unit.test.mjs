import test from 'node:test';
import assert from 'node:assert/strict';

import { buildWorkout, defaultVariations, getVariation, PATHS } from '../app/js/data.js';
import { addDays } from '../app/js/dates.js';
import { baseType, cycleWeek, makeUpToday, missedThisWeek, moveWorkout, nextWorkout, planFor, shiftWeek, skipWorkout, validMoveTargets, weekSummary } from '../app/js/schedule.js';
import { performances, personalBest, recommend, setValue } from '../app/js/progression.js';
import { createStore, defaultState, finishSession, migrate, pauseSession, resumeSession, activeMs, setCurrentVariation, startSession, STORAGE_KEY } from '../app/js/store.js';
import { exportCSV, exportJSON, importBackup } from '../app/js/backup.js';
import { parseLogText } from '../app/js/coach.js';
import { mergeStates, syncPayload } from '../app/js/sync.js';
import { stampChanges } from '../app/js/store.js';
import { recentPRs, seriesFor, weeklyCounts, goalProgress } from '../app/js/stats.js';

const MON = '2026-12-21'; // a Monday

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

// Build a completed session for one variation.
function sess(date, variationId, values, extra = {}, type = 'A') {
  const v = getVariation(variationId);
  return {
    id: `${date}-${variationId}-${Math.random()}`, date, type, status: 'completed', startedAt: `${date}T10:00:00Z`, endedAt: `${date}T10:40:00Z`, pausedMs: 0,
    exercises: [{ slotId: v.slotId, variationId, plannedSets: values.length, target: extra.target ?? null,
      sets: values.map((n) => (v.perSide ? { left: n, right: n } : { value: n })), rir: extra.rir ?? 2, form: extra.form ?? 'good', pain: !!extra.pain, skipped: false }],
  };
}

// ---------- schedule ----------

test('schedule: two-week A/B rotation with mobility and recovery days', () => {
  const sched = { anchor: MON, overrides: {} };
  const week1 = Array.from({ length: 7 }, (_, i) => planFor(addDays(MON, i), sched));
  const week2 = Array.from({ length: 7 }, (_, i) => planFor(addDays(MON, 7 + i), sched));
  assert.deepEqual(week1, ['A', 'mobility', 'B', 'recovery', 'A', 'mobility', 'recovery']);
  assert.deepEqual(week2, ['B', 'mobility', 'A', 'recovery', 'B', 'mobility', 'recovery']);
  // repeats every two weeks, and works for dates before the anchor
  assert.equal(baseType(addDays(MON, 14), MON), 'A');
  assert.equal(baseType(addDays(MON, -7), MON), 'B');
  assert.equal(cycleWeek(addDays(MON, -1), MON), 1);
});

test('schedule: moving a workout never creates back-to-back strength days', () => {
  const sched = { anchor: MON, overrides: {} };
  const hard = (d) => ['A', 'B'].includes(planFor(d, sched));
  // A missed Monday cannot be squeezed into this week without two hard days in a row
  assert.deepEqual(validMoveTargets(MON, sched, [], addDays(MON, 1), 5), []);
  // Friday's workout can move to Saturday (Friday becomes free) but not Thursday (next to Wednesday B)
  const fri = addDays(MON, 4);
  const t = validMoveTargets(fri, sched, [], MON, 6);
  assert.ok(t.includes(addDays(MON, 5)));
  assert.ok(!t.includes(addDays(MON, 3)));
  for (const d of t) assert.ok(!hard(addDays(d, -1)) || addDays(d, -1) === fri);
});

test('schedule: move and skip are recorded as overrides; missed sessions are not failures', () => {
  let sched = { anchor: MON, overrides: {} };
  assert.throws(() => moveWorkout(sched, [], MON, addDays(MON, 1), MON));
  const fri = addDays(MON, 4); const sat = addDays(MON, 5);
  sched = moveWorkout(sched, [], fri, sat, MON);
  assert.equal(planFor(fri, sched), 'recovery');
  assert.equal(planFor(sat, sched), 'A');
  sched = skipWorkout(sched, addDays(MON, 2));
  assert.equal(planFor(addDays(MON, 2), sched), 'recovery');
  const missed = missedThisWeek(sched, [], addDays(MON, 3));
  assert.deepEqual(missed.map((m) => m.date), [MON]);
  assert.deepEqual(nextWorkout(sched, [], addDays(MON, 3)), { date: sat, type: 'A' });
});

test('schedule: shifting the week after a missed Monday keeps rest days between sessions', () => {
  const sched = { anchor: MON, overrides: {} };
  const { schedule, placed } = shiftWeek(sched, [], MON, addDays(MON, 1));
  const plan = Array.from({ length: 8 }, (_, i) => planFor(addDays(MON, i), schedule));
  assert.deepEqual(plan, ['mobility', 'A', 'recovery', 'B', 'mobility', 'A', 'recovery', 'B']);
  assert.equal(placed.length, 3);
  // Two days late: the third workout would land on Sunday next to Monday's B, so it is dropped
  const late = shiftWeek(sched, [], MON, addDays(MON, 2));
  const plan2 = Array.from({ length: 8 }, (_, i) => planFor(addDays(MON, i), late.schedule));
  assert.deepEqual(plan2, ['recovery', 'mobility', 'A', 'recovery', 'B', 'mobility', 'recovery', 'B']);
  for (let i = 0; i < 7; i++) {
    const a = plan2[i]; const b = plan2[i + 1];
    assert.ok(!(['A', 'B'].includes(a) && ['A', 'B'].includes(b)), `no back-to-back on day ${i}`);
  }
});

test('schedule: weekly completion counts', () => {
  const sched = { anchor: MON, overrides: {} };
  const sessions = [sess(MON, 'pushup', [10, 10, 10]), { ...sess(addDays(MON, 1), 'pushup', [1]), type: 'mobility' }];
  const w = weekSummary(sched, sessions, addDays(MON, 2));
  assert.equal(w.plannedStrength, 3);
  assert.equal(w.doneStrength, 1);
  assert.equal(w.plannedMobility, 2);
  assert.equal(w.doneMobility, 1);
});

// ---------- equipment ----------

test('equipment: pull-up bar adds pull-ups/chin-ups and drops curls to 2 sets', () => {
  const cur = defaultVariations();
  const noBar = buildWorkout('A', { pullupBar: false }, cur);
  const bar = buildWorkout('A', { pullupBar: true }, cur);
  assert.ok(!noBar.some((e) => e.slotId === 'pullup'));
  assert.equal(bar[0].variationId, 'pullup');
  assert.equal(bar[0].sets, 3);
  assert.equal(noBar.find((e) => e.slotId === 'curl').sets, 3);
  assert.equal(bar.find((e) => e.slotId === 'curl').sets, 2);
  const b = buildWorkout('B', { pullupBar: true }, cur);
  assert.equal(b[0].variationId, 'chinup');
  assert.equal(getVariation('pullup').min, 5);
  assert.equal(getVariation('pullup').max, 7);
});

test('equipment: toggling the bar does not touch history', () => {
  const st = defaultState(MON);
  st.sessions.push(sess(MON, 'pushup', [10, 10, 10]));
  st.settings.pullupBar = true;
  const s = startSession(st, 'A', addDays(MON, 2));
  assert.equal(st.sessions.length, 2);
  assert.equal(s.exercises[0].variationId, 'pullup');
  st.settings.pullupBar = false;
  assert.equal(st.sessions[0].exercises[0].sets.length, 3);
});

// ---------- workout A / B contents ----------

test('workouts: A and B match the programme', () => {
  const cur = defaultVariations();
  const a = buildWorkout('A', { pullupBar: false }, cur).map((e) => `${e.variationId}:${e.sets}`);
  assert.deepEqual(a, ['pushup:3', 'wide-squat:3', 'self-resisted-curl:3', 'prone-w-raise:2', 'glute-bridge:3', 'dead-bug-heel-tap:2', 'crunch:2', 'calf-raise:2']);
  const b = buildWorkout('B', { pullupBar: false }, cur).map((e) => `${e.variationId}:${e.sets}`);
  assert.deepEqual(b, ['close-pushup:3', 'reverse-lunge:2', 'beginner-pike:2', 'self-resisted-curl:3', 'reverse-snow-angel:2', 'heel-dig-bridge:3', 'plank:2', 'side-plank:2']);
});

// ---------- progression ----------

test('progression: starts at the bottom of the range', () => {
  const r = recommend('pushup', [], { plannedSets: 3, today: MON });
  assert.equal(r.target, 8);
  assert.equal(recommend('plank', [], { plannedSets: 2 }).target, 30);
});

test('progression: +1 rep after hitting all sets with reps in reserve; hold otherwise', () => {
  let r = recommend('pushup', [sess(MON, 'pushup', [8, 8, 8], { target: 8, rir: 2 })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 9);
  r = recommend('pushup', [sess(MON, 'pushup', [11, 10, 10], { target: 8, rir: 2 })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 10, 'catches up to what every set reached');
  r = recommend('pushup', [sess(MON, 'pushup', [8, 8, 6], { target: 8 })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 8, 'missed a set: hold');
  r = recommend('pushup', [sess(MON, 'pushup', [8, 8, 8], { target: 8, rir: 0 })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 8, 'max effort: hold');
  r = recommend('pushup', [sess(MON, 'pushup', [8, 8, 8], { target: 8, form: 'poor' })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 8, 'poor form: hold');
  r = recommend('plank', [sess(MON, 'plank', [30, 30], { target: 30 })], { plannedSets: 2, today: addDays(MON, 2) });
  assert.equal(r.target, 35, 'seconds go up by 5');
  r = recommend('pushup', [sess(MON, 'pushup', [12, 12, 12], { target: 12 })], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 12, 'capped at the top of the range');
});

test('progression: harder variation only after two consecutive clean sessions at the top', () => {
  const one = [sess(MON, 'pushup', [12, 12, 12], { target: 12 })];
  assert.equal(recommend('pushup', one, { plannedSets: 3, today: addDays(MON, 2) }).suggestion, null);
  const two = [...one, sess(addDays(MON, 2), 'pushup', [12, 12, 12], { target: 12 })];
  const r = recommend('pushup', two, { plannedSets: 3, today: addDays(MON, 4) });
  assert.equal(r.suggestion.kind, 'harder');
  assert.equal(r.suggestion.to, 'paused-pushup');
  // Rejecting hides it until a new qualifying session
  const r2 = recommend('pushup', two, { plannedSets: 3, today: addDays(MON, 4), dismissed: [r.suggestion.key] });
  assert.equal(r2.suggestion, null);
  // Not consecutive: a weaker session in between resets
  const broken = [one[0], sess(addDays(MON, 2), 'pushup', [12, 11, 10], { target: 12 }), sess(addDays(MON, 4), 'pushup', [12, 12, 12], { target: 12 })];
  assert.equal(recommend('pushup', broken, { plannedSets: 3, today: addDays(MON, 5) }).suggestion, null);
  // Poor form blocks it
  const sloppy = [one[0], sess(addDays(MON, 2), 'pushup', [12, 12, 12], { target: 12, form: 'poor' })];
  assert.equal(recommend('pushup', sloppy, { plannedSets: 3, today: addDays(MON, 4) }).suggestion, null);
});

test('progression: pain never progresses and offers an easier variation', () => {
  const hist = [sess(MON, 'pushup', [12, 12, 12], { target: 12 }), sess(addDays(MON, 2), 'pushup', [12, 12, 12], { target: 12, pain: true })];
  const r = recommend('pushup', hist, { plannedSets: 3, today: addDays(MON, 4) });
  assert.equal(r.painFlag, true);
  assert.equal(r.target, 12);
  assert.equal(r.suggestion.kind, 'easier');
  assert.equal(r.suggestion.to, 'incline-pushup');
  assert.match(r.message, /physio|doctor/);
});

test('progression: missed weeks ease back in, never penalise', () => {
  const r = recommend('pushup', [sess(MON, 'pushup', [11, 11, 11], { target: 11 })], { plannedSets: 3, today: addDays(MON, 30) });
  assert.equal(r.target, 9);
  const r2 = recommend('pushup', [sess(MON, 'pushup', [11, 11, 11], { target: 11 })], { plannedSets: 3, today: addDays(MON, 10) });
  assert.equal(r2.target, 12);
});

test('progression: self-resisted curls use effort, not reps', () => {
  const s = sess(MON, 'self-resisted-curl', [10, 10, 10]);
  s.exercises[0].sets.forEach((x) => { x.effort = 5; });
  const r = recommend('self-resisted-curl', [s], { plannedSets: 3, today: addDays(MON, 2) });
  assert.equal(r.target, 10);
  assert.equal(r.suggestion, null);
  assert.match(r.message, /harder/);
});

test('progression: variations are tracked separately; unilateral uses weaker side', () => {
  const hist = [sess(MON, 'pushup', [12, 12, 12]), sess(addDays(MON, 2), 'paused-pushup', [6, 6, 6])];
  assert.equal(performances(hist, 'pushup').length, 1);
  assert.equal(performances(hist, 'paused-pushup').length, 1);
  assert.equal(setValue({ left: 9, right: 7 }), 7);
  assert.equal(personalBest(hist, 'pushup').value, 12);
});

test('progression: every path has the specified order', () => {
  const ids = (slot) => PATHS[slot].variations.slice(PATHS[slot].start).map((v) => v.id);
  assert.deepEqual(ids('push'), ['pushup', 'paused-pushup', 'assisted-archer-pushup']);
  assert.deepEqual(ids('triceps'), ['close-pushup', 'diamond-pushup', 'slow-diamond-pushup']);
  assert.deepEqual(ids('pike'), ['beginner-pike', 'pike', 'deep-pike']);
  assert.deepEqual(ids('squat'), ['wide-squat', 'paused-wide-squat', 'split-squat']);
  assert.deepEqual(ids('glute'), ['glute-bridge', 'single-leg-bridge', 'paused-single-leg-bridge']);
  assert.deepEqual(ids('abs'), ['crunch', 'reverse-crunch', 'bent-knee-leg-raise']);
  assert.deepEqual(ids('core'), ['dead-bug-heel-tap', 'dead-bug', 'tuck-hollow-hold']);
  assert.deepEqual(ids('plank'), ['plank', 'plank-long', 'long-lever-plank']);
  assert.deepEqual(ids('calves'), ['calf-raise', 'paused-calf-raise', 'single-leg-calf-raise']);
});

// ---------- store / sessions ----------

test('store: persists, pauses, resumes and finishes sessions', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  let id;
  store.update((st) => { id = startSession(st, 'A', MON, new Date('2026-12-21T10:00:00Z')).id; });
  store.update((st) => { st.sessions[0].exercises[0].sets.push({ value: 9 }); });
  store.update((st) => pauseSession(st, id, new Date('2026-12-21T10:10:00Z')));
  // Reload from storage (simulates closing the app)
  const store2 = createStore(storage);
  assert.equal(store2.get().sessions[0].status, 'paused');
  assert.equal(store2.get().activeSessionId, id);
  store2.update((st) => resumeSession(st, id, new Date('2026-12-21T10:30:00Z')));
  store2.update((st) => finishSession(st, id, new Date('2026-12-21T10:40:00Z')));
  const s = store2.get().sessions[0];
  assert.equal(s.status, 'completed');
  assert.equal(activeMs(s), 20 * 60 * 1000, 'paused time is excluded');
  assert.equal(store2.get().activeSessionId, null);
  assert.ok(JSON.parse(storage.getItem(STORAGE_KEY)).sessions[0].exercises[0].sets[0].value === 9);
});

test('store: corrupt storage falls back to defaults; migrate fills missing fields', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, '{not json');
  assert.equal(createStore(storage).get().sessions.length, 0);
  const m = migrate({ sessions: [], settings: { pullupBar: true } });
  assert.equal(m.settings.pullupBar, true);
  assert.equal(m.settings.restSeconds, 90);
  assert.equal(m.currentVariations.push, 'pushup');
});

test('schedule: Sunday start gives Sun/Tue/Thu training with Wednesday recovery', () => {
  const SUN = addDays(MON, -1);
  const sched = { firstDay: 0, anchor: SUN, overrides: {} };
  const wk = (o) => Array.from({ length: 7 }, (_, i) => planFor(addDays(SUN, o + i), sched));
  assert.deepEqual(wk(0), ['A', 'mobility', 'B', 'recovery', 'A', 'mobility', 'recovery']);
  assert.deepEqual(wk(7), ['B', 'mobility', 'A', 'recovery', 'B', 'mobility', 'recovery']);
  assert.equal(planFor(addDays(SUN, 3), sched), 'recovery', 'Wednesday');
});

test('store: first use starts Week 1 today (or next week if late) and never flags earlier days', () => {
  const SUN = addDays(MON, -1);
  const st = defaultState(SUN);
  assert.equal(st.schedule.firstDay, 0);
  assert.equal(planFor(SUN, st.schedule), 'A');
  assert.deepEqual(missedThisWeek(st.schedule, [], SUN, st.startDate), []);
  const wed = defaultState(addDays(SUN, 3));
  assert.equal(wed.schedule.anchor, SUN);
  assert.deepEqual(missedThisWeek(wed.schedule, [], addDays(SUN, 6), wed.startDate).map((m) => m.date), [addDays(SUN, 4)]);
  const fri = defaultState(addDays(SUN, 5));
  assert.equal(fri.schedule.anchor, addDays(SUN, 7));
  const old = migrate({ sessions: [], schedule: { anchor: MON, overrides: {} } });
  assert.equal(old.schedule.firstDay, 0);
});

test('store: accepting a progression is logged in history', () => {
  const st = defaultState(MON);
  setCurrentVariation(st, 'push', 'paused-pushup', 'harder', 'suggestion', MON);
  assert.equal(st.currentVariations.push, 'paused-pushup');
  assert.equal(st.progressionEvents[0].from, 'pushup');
});

// ---------- backup ----------

test('backup: JSON round trip, merge without duplicates, API key never exported', () => {
  const st = defaultState(MON);
  st.settings.ai.apiKey = 'sk-secret';
  st.sessions.push(sess(MON, 'pushup', [10, 9, 8]));
  const json = exportJSON(st);
  assert.ok(!json.includes('sk-secret'));
  const other = defaultState(MON);
  other.sessions.push(sess(addDays(MON, 2), 'plank', [30, 30]));
  const merged = importBackup(other, json, 'merge');
  assert.equal(merged.sessions.length, 2);
  const mergedTwice = importBackup(merged, json, 'merge');
  assert.equal(mergedTwice.sessions.length, 2);
  const replaced = importBackup(other, json, 'replace');
  assert.equal(replaced.sessions.length, 1);
  assert.equal(replaced.sessions[0].exercises[0].sets[2].value, 8);
  assert.throws(() => importBackup(other, '{"hello":1}', 'merge'), /backup/);
  assert.throws(() => importBackup(other, 'nope', 'merge'), /JSON/);
});

test('backup: CSV has one row per set, quoting notes safely', () => {
  const st = defaultState(MON);
  const s = sess(MON, 'reverse-lunge', [8, 9]);
  s.exercises[0].notes = 'felt "good", wobbly';
  st.sessions.push(s);
  const csv = exportCSV(st).trim().split('\n');
  assert.equal(csv.length, 3);
  assert.ok(csv[0].startsWith('date,session_type'));
  assert.ok(csv[1].includes('"felt ""good"", wobbly"'));
  assert.ok(csv[2].includes(',2,,9,9,'), 'second set has left/right values');
});

// ---------- coach parser ----------

test('coach: parses the example sentence', () => {
  const { entries } = parseLogText('Did 12, 11 and 9 push-ups today. Third set was hard.');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].variationId, 'pushup');
  assert.deepEqual(entries[0].sets.map((s) => s.value), [12, 11, 9]);
  assert.equal(entries[0].rir, 1);
  assert.equal(entries[0].pain, false);
});

test('coach: handles sets-of notation, specific variations, seconds and pain', () => {
  let e = parseLogText('3x10 diamond push-ups').entries[0];
  assert.equal(e.variationId, 'diamond-pushup');
  assert.deepEqual(e.sets.map((s) => s.value), [10, 10, 10]);
  e = parseLogText('Plank 40, 35 seconds').entries[0];
  assert.equal(e.variationId, 'plank');
  assert.deepEqual(e.sets.map((s) => s.value), [40, 35]);
  e = parseLogText('Reverse lunges 8 and 8. Knee hurt a bit.').entries[0];
  assert.equal(e.variationId, 'reverse-lunge');
  assert.deepEqual(e.sets[0], { left: 8, right: 8 });
  assert.equal(e.pain, true);
  const two = parseLogText('Did 6, 6, 5 pull-ups. Then 2 sets of 12 crunches, easy.').entries;
  assert.deepEqual(two.map((x) => x.variationId), ['pullup', 'crunch']);
  assert.equal(two[1].rir, 3);
});

// ---------- stats ----------

test('stats: series, PRs, weekly counts, goals', () => {
  const sessions = [sess(MON, 'pushup', [10, 9, 8]), sess(addDays(MON, 2), 'pushup', [11, 10, 9]), sess(addDays(MON, 4), 'pushup', [15], {}, 'test')];
  const best = seriesFor(sessions, 'pushup', 'best').series[0].points.map((p) => p.value);
  assert.deepEqual(best, [10, 11, 15]);
  const total = seriesFor(sessions, 'pushup', 'total').series[0].points.map((p) => p.value);
  assert.deepEqual(total, [27, 30], 'max tests are not working sets');
  const sets = seriesFor(sessions, 'pushup', 'sets').series;
  assert.equal(sets.length, 3);
  assert.deepEqual(sets[2].points.map((p) => p.value), [8, 9]);
  const prs = recentPRs(sessions, addDays(MON, 5), 30);
  assert.equal(prs[0].value, 15);
  const weeks = weeklyCounts(sessions, addDays(MON, 5), 2);
  assert.equal(weeks[1].strength, 2);
  assert.equal(goalProgress(sessions, { variationId: 'pushup', target: 20 }).pct, 75);
});

// ---------- sync ----------

function edit(st, fn, now) { const after = structuredClone(st); fn(after); stampChanges(st, after, now); return after; }

test('sync: two devices merge sessions, edits, deletions and settings', () => {
  let phone = defaultState(MON);
  let pc = structuredClone(phone);
  const a = sess(MON, 'pushup', [10, 10, 10]);
  const b = sess(addDays(MON, 2), 'plank', [40, 40]);
  phone = edit(phone, (s) => { s.sessions.push(a); }, '2026-12-21T10:00:00Z');
  pc = edit(pc, (s) => { s.sessions.push(b); }, '2026-12-21T11:00:00Z');
  // phone syncs first (gist empty), then pc merges phone's data
  pc = mergeStates(pc, JSON.parse(syncPayload(phone)).state);
  assert.equal(pc.sessions.length, 2);
  // pc edits session a and deletes b; changes settings
  pc = edit(pc, (s) => { s.sessions.find((x) => x.id === a.id).notes = 'edited on pc'; s.sessions = s.sessions.filter((x) => x.id !== b.id); s.settings.pullupBar = true; }, '2026-12-21T12:00:00Z');
  phone = mergeStates(phone, JSON.parse(syncPayload(pc)).state);
  assert.equal(phone.sessions.length, 1);
  assert.equal(phone.sessions[0].notes, 'edited on pc');
  assert.equal(phone.settings.pullupBar, true);
  // older remote settings do not overwrite newer local ones
  phone = edit(phone, (s) => { s.settings.restSeconds = 120; }, '2026-12-21T13:00:00Z');
  phone = mergeStates(phone, JSON.parse(syncPayload(pc)).state);
  assert.equal(phone.settings.restSeconds, 120);
  // deleted session does not come back from a stale copy
  phone = mergeStates(phone, { ...JSON.parse(syncPayload(pc)).state, sessions: [a, b], deleted: {} });
  assert.ok(!phone.sessions.find((x) => x.id === b.id));
});

test('sync: secrets and device-only fields never leave the device', () => {
  const st = defaultState(MON);
  st.settings.ai.apiKey = 'sk-ant-secret';
  st.sync = { token: 'ghp_secret', gistId: 'x', lastSync: null };
  const payload = syncPayload(st);
  assert.ok(!payload.includes('sk-ant-secret'));
  assert.ok(!payload.includes('ghp_secret'));
  const local = structuredClone(st);
  const merged = mergeStates(local, { ...JSON.parse(payload).state, prefsUpdatedAt: '2030-01-01T00:00:00Z' });
  assert.equal(merged.settings.ai.apiKey, 'sk-ant-secret', 'local AI key kept');
  assert.equal(merged.sync.token, 'ghp_secret', 'local token kept');
});

test('schedule: a missed workout can be made up today on request, with a back-to-back flag', () => {
  const sched = { anchor: MON, overrides: {} }; // Mon/Wed/Fri
  const tue = addDays(MON, 1);
  const r = makeUpToday(sched, [], MON, tue);
  assert.equal(planFor(tue, r.schedule), 'A');
  assert.equal(planFor(MON, r.schedule), 'recovery');
  assert.equal(planFor(addDays(MON, 2), r.schedule), 'B', 'rest of the week unchanged');
  assert.equal(r.backToBack, true);
  assert.deepEqual(missedThisWeek(r.schedule, [], tue), []);
});
