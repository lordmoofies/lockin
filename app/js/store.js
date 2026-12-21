// Local-first persistence. The whole app state is one JSON document saved to localStorage
// on every change. Export/import (backup.js) moves it between devices.

import { buildWorkout, defaultVariations, MOBILITY, PATHS } from './data.js';
import { addDays, todayISO, weekday, weekStart } from './dates.js';

export const STORAGE_KEY = 'lockin.state';
export const SCHEMA_VERSION = 1;

export function uid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// Cycle weeks start on Sunday: Sun/Tue/Thu training, Mon/Fri mobility, Wed/Sat recovery.
export const DEFAULT_FIRST_DAY = 0;

// Week 1 starts this cycle week, or next week if only the last two days of this one are left.
export function defaultSchedule(today, firstDay) {
  const start = weekStart(today, firstDay);
  const late = (weekday(today) - firstDay + 7) % 7 >= 5;
  return { firstDay, anchor: late ? addDays(start, 7) : start, overrides: {} };
}

export function defaultState(today = todayISO()) {
  return {
    version: SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    settings: {
      theme: 'system',            // system | light | dark
      pullupBar: false,
      restSeconds: 90,
      autoRest: true,
      sound: true,
      vibrate: true,
      ai: { enabled: false, apiKey: '', model: 'claude-opus-5-5' },
    },
    startDate: today,
    schedule: defaultSchedule(today, DEFAULT_FIRST_DAY),
    currentVariations: defaultVariations(),
    sessions: [],
    progressionEvents: [],        // {id, date, slotId, from, to, kind, source}
    dismissed: [],                // suggestion keys the user rejected
    goals: [],                    // {id, variationId, target}
    activeSessionId: null,
    deleted: {},                  // id -> time, so deletions sync
    sync: { token: '', gistId: '', lastSync: null }, // device-only
  };
}

// Fill in anything missing (older backups, new slots added in later versions).
export function migrate(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const s = { ...base, ...raw };
  s.settings = { ...base.settings, ...(raw.settings || {}) };
  s.settings.ai = { ...base.settings.ai, ...((raw.settings || {}).ai || {}) };
  s.schedule = { ...base.schedule, ...(raw.schedule || {}) };
  if (!Number.isInteger(s.schedule.firstDay)) s.schedule.firstDay = DEFAULT_FIRST_DAY;
  if (!raw.startDate) {
    const dates = (raw.sessions || []).map((x) => x.date).filter(Boolean).sort();
    s.startDate = dates[0] || (raw.createdAt ? raw.createdAt.slice(0, 10) : base.startDate);
  }
  s.schedule.overrides = { ...(s.schedule.overrides || {}) };
  s.currentVariations = { ...base.currentVariations, ...(raw.currentVariations || {}) };
  for (const k of Object.keys(s.currentVariations)) if (!PATHS[k]) delete s.currentVariations[k];
  s.deleted = raw.deleted && typeof raw.deleted === 'object' ? raw.deleted : {};
  s.sync = { token: '', gistId: '', lastSync: null, ...(raw.sync || {}) };
  for (const key of ['sessions', 'progressionEvents', 'dismissed', 'goals']) {
    s[key] = Array.isArray(raw[key]) ? raw[key] : [];
  }
  if (s.activeSessionId && !s.sessions.find((x) => x.id === s.activeSessionId)) s.activeSessionId = null;
  s.version = SCHEMA_VERSION;
  return s;
}

// ---------- change tracking (lets two devices merge safely when syncing) ----------

const SYNCED_LISTS = ['sessions', 'goals', 'progressionEvents'];

export function prefsOf(st) {
  const settings = structuredClone(st.settings || {});
  if (settings.ai) delete settings.ai.apiKey;
  return { settings, schedule: st.schedule, currentVariations: st.currentVariations, startDate: st.startDate };
}

const sig = (x) => JSON.stringify(x, (k, v) => (k === 'updatedAt' ? undefined : v));

// Stamp edited items with updatedAt, record deletions as tombstones, and note when
// settings/schedule/variations changed.
export function stampChanges(before, after, now = new Date().toISOString()) {
  after.deleted = { ...(after.deleted || {}) };
  for (const key of SYNCED_LISTS) {
    const prev = new Map((before[key] || []).map((x) => [x.id, x]));
    const ids = new Set();
    for (const item of after[key] || []) {
      ids.add(item.id);
      const old = prev.get(item.id);
      if (!old || sig(old) !== sig(item)) item.updatedAt = now;
    }
    for (const id of prev.keys()) if (!ids.has(id)) after.deleted[id] = now;
  }
  if (sig(prefsOf(before)) !== sig(prefsOf(after))) after.prefsUpdatedAt = now;
}

export function createStore(storage = globalThis.localStorage, today = todayISO()) {
  let state;
  const listeners = new Set();
  try {
    const raw = storage && storage.getItem(STORAGE_KEY);
    state = raw ? migrate(JSON.parse(raw)) : defaultState(today);
  } catch {
    state = defaultState(today);
  }
  const persist = () => {
    try { storage && storage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { console.error('Save failed', e); }
  };
  return {
    get: () => state,
    // Apply a change: `fn` mutates a deep copy, which then becomes the state.
    update(fn) {
      const draft = structuredClone(state);
      fn(draft);
      stampChanges(state, draft);
      state = draft;
      persist();
      listeners.forEach((l) => l(state));
      return state;
    },
    replace(next) {
      state = migrate(next);
      persist();
      listeners.forEach((l) => l(state));
    },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  };
}

// ---------- session helpers (mutate the draft passed in) ----------

export function startSession(state, type, date, now = new Date()) {
  let exercises;
  if (type === 'mobility') {
    exercises = MOBILITY.map((m) => ({ slotId: 'mobility', variationId: m.id, plannedSets: m.sets, target: m.amount, sets: [] }));
  } else {
    exercises = buildWorkout(type, state.settings, state.currentVariations).map((e) => ({
      slotId: e.slotId, variationId: e.variationId, plannedSets: e.sets, target: null, sets: [],
      rir: null, form: null, pain: false, notes: '', skipped: false,
    }));
  }
  const session = {
    id: uid(), date, type, status: 'active',
    startedAt: now.toISOString(), endedAt: null, pausedAt: null, pausedMs: 0,
    warmupDone: type === 'mobility', exercises, notes: '',
    equipment: { pullupBar: !!state.settings.pullupBar },
  };
  state.sessions.push(session);
  state.activeSessionId = session.id;
  return session;
}

export function getSession(state, id) {
  return state.sessions.find((s) => s.id === id) || null;
}

export function pauseSession(state, id, now = new Date()) {
  const s = getSession(state, id);
  if (s && s.status === 'active') { s.status = 'paused'; s.pausedAt = now.toISOString(); }
}

export function resumeSession(state, id, now = new Date()) {
  const s = getSession(state, id);
  if (s && s.status === 'paused') {
    s.pausedMs += now - new Date(s.pausedAt);
    s.pausedAt = null;
    s.status = 'active';
    state.activeSessionId = s.id;
  }
}

export function finishSession(state, id, now = new Date()) {
  const s = getSession(state, id);
  if (!s) return null;
  if (s.status === 'paused') resumeSession(state, id, now);
  s.status = 'completed';
  s.endedAt = now.toISOString();
  if (state.activeSessionId === id) state.activeSessionId = null;
  return s;
}

export function discardSession(state, id) {
  state.sessions = state.sessions.filter((s) => s.id !== id);
  if (state.activeSessionId === id) state.activeSessionId = null;
}

export function reopenSession(state, id) {
  const s = getSession(state, id);
  if (!s || state.activeSessionId) return false;
  s.status = 'active';
  state.activeSessionId = id;
  return true;
}

export function activeMs(session, now = new Date()) {
  const end = session.endedAt ? new Date(session.endedAt) : session.pausedAt ? new Date(session.pausedAt) : now;
  return Math.max(0, end - new Date(session.startedAt) - (session.pausedMs || 0));
}

export function setCurrentVariation(state, slotId, to, kind, source = 'manual', date = todayISO()) {
  const from = state.currentVariations[slotId];
  if (from === to) return;
  state.currentVariations[slotId] = to;
  state.progressionEvents.push({ id: uid(), date, slotId, from, to, kind, source });
}
