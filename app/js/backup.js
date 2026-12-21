// JSON backup/restore and CSV export.

import { getVariation, variationName } from './data.js';
import { migrate, SCHEMA_VERSION } from './store.js';

export function exportJSON(state) {
  const copy = structuredClone(state);
  // Never put the API key in a backup file.
  if (copy.settings && copy.settings.ai) copy.settings.ai.apiKey = '';
  delete copy.sync; // never export the sync token
  return JSON.stringify({ app: 'lockin', exportedAt: new Date().toISOString(), schema: SCHEMA_VERSION, state: copy }, null, 2);
}

export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  const raw = data && data.state ? data.state : data;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sessions)) {
    throw new Error('That file does not look like a backup from this app.');
  }
  for (const s of raw.sessions) {
    if (!s || typeof s.id !== 'string' || typeof s.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) {
      throw new Error('The backup contains a session with a missing id or date.');
    }
    if (!Array.isArray(s.exercises)) s.exercises = [];
  }
  return raw;
}

function unionById(a = [], b = []) {
  const map = new Map(a.map((x) => [x.id, x]));
  for (const x of b) if (x && x.id && !map.has(x.id)) map.set(x.id, x);
  return [...map.values()];
}

// mode 'replace': the backup becomes the state (keeps this device's API key).
// mode 'merge': adds sessions/events/goals that are not already here; keeps current settings.
export function importBackup(current, text, mode = 'merge') {
  const raw = parseBackup(text);
  if (mode === 'replace') {
    const next = migrate(raw);
    next.settings.ai.apiKey = current.settings.ai.apiKey;
    next.sync = current.sync;
    if (next.activeSessionId && !next.sessions.find((s) => s.id === next.activeSessionId && s.status !== 'completed')) next.activeSessionId = null;
    return next;
  }
  const next = structuredClone(current);
  next.sessions = unionById(current.sessions, raw.sessions).sort((x, y) => (x.date < y.date ? -1 : 1));
  next.progressionEvents = unionById(current.progressionEvents, raw.progressionEvents);
  next.goals = unionById(current.goals, raw.goals);
  next.dismissed = [...new Set([...(current.dismissed || []), ...(raw.dismissed || [])])];
  next.schedule = { ...current.schedule, overrides: { ...((raw.schedule || {}).overrides || {}), ...current.schedule.overrides } };
  return next;
}

const CSV_COLUMNS = ['date', 'session_type', 'session_id', 'exercise_slot', 'variation_id', 'variation_name', 'unit',
  'set', 'value', 'left', 'right', 'effort', 'target', 'reps_in_reserve', 'form', 'pain', 'skipped', 'substituted_from', 'notes'];

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One row per logged set (skipped exercises get one row with skipped=true).
export function exportCSV(state) {
  const rows = [CSV_COLUMNS.join(',')];
  const sessions = [...state.sessions].filter((s) => s.status === 'completed').sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const s of sessions) {
    for (const ex of s.exercises) {
      const v = getVariation(ex.variationId);
      const common = {
        date: s.date, session_type: s.type, session_id: s.id, exercise_slot: ex.slotId, variation_id: ex.variationId,
        variation_name: variationName(ex.variationId), unit: v ? v.unit : (ex.unit || ''), target: ex.target,
        reps_in_reserve: ex.rir, form: ex.form, pain: ex.pain ? 'true' : 'false', skipped: ex.skipped ? 'true' : 'false',
        substituted_from: ex.substitutedFrom || '', notes: ex.notes || '',
      };
      const sets = ex.sets && ex.sets.length ? ex.sets : (ex.skipped ? [null] : []);
      sets.forEach((set, i) => {
        const row = { ...common, set: set ? i + 1 : '', value: set ? set.value : '', left: set ? set.left : '', right: set ? set.right : '', effort: set ? set.effort : '' };
        rows.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(','));
      });
    }
  }
  return rows.join('\n') + '\n';
}
