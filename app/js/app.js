// UI: hash-routed views rendered as HTML strings, with delegated event handlers.

import { getVariation, MOBILITY, neighbours, PATHS, WARMUP, WORKOUTS, buildWorkout, variationName, allVariations } from './data.js';
import { addDays, dayShort, prettyDate, shortDate, todayISO, weekDates, weekStart, dayLong } from './dates.js';
import { backToBackWarning, clearOverride, completedOn, cycleWeek, dayLayout, firstDayOf, isStrength, missedThisWeek, moveWorkout, nextWorkout,
  overrideFor, planFor, shiftWeek, makeUpToday, skipWorkout, suggestedType, upcoming, validMoveTargets, weekSummary } from './schedule.js';
import { performances, personalBest, recommend, RIR_LABELS, setValue } from './progression.js';
import { activeMs, createStore, defaultState, discardSession, finishSession, getSession, pauseSession, reopenSession,
  resumeSession, setCurrentVariation, startSession, uid } from './store.js';
import { exportCSV, exportJSON, importBackup } from './backup.js';
import { goalProgress, localWeeklySummary, personalRecords, recentPRs, seriesFor, variationsWithData, weeklyCounts } from './stats.js';
import { barChart, lineChart } from './charts.js';
import { mergeStates, syncNow } from './sync.js';
import { aiAdjustPayload, aiExplainPayload, aiLogPayload, aiParseLog, aiSummaryPayload, aiText, parseLogText } from './coach.js';

const params = new URLSearchParams(location.search);
// ?today=YYYY-MM-DD lets you preview another day (used by the tests).
const today = () => (/^\d{4}-\d{2}-\d{2}$/.test(params.get('today') || '') ? params.get('today') : todayISO());
const store = createStore(globalThis.localStorage, today());

const syncState = { running: false, error: null, timer: null };

async function runSync({ manual = false } = {}) {
  const st = state();
  if (!st.sync || !st.sync.token || syncState.running) return;
  if (!navigator.onLine) { if (manual) toast('You are offline'); return; }
  syncState.running = true; syncState.error = null;
  if (location.hash.startsWith('#settings')) rerender();
  try {
    const res = await syncNow(st);
    // Merge again with anything that changed locally while the request was in flight.
    const next = mergeStates(state(), res.state);
    next.sync = { ...state().sync, gistId: res.gistId, lastSync: new Date().toISOString() };
    syncState.running = false;
    applyingSync = true;
    store.replace(next);
    applyingSync = false;
    if (manual) toast(res.created ? 'Sync set up. Add the same token on your other device.' : 'Synced');
  } catch (e) {
    syncState.running = false;
    syncState.error = e.message || String(e);
    if (manual) toast(syncState.error);
    if (location.hash.startsWith('#settings')) rerender();
  }
}
let applyingSync = false;
function scheduleSync(delay = 15000) {
  clearTimeout(syncState.timer);
  syncState.timer = setTimeout(() => runSync(), delay);
}

const ui = {
  open: null,            // index of the expanded exercise in the runner
  drafts: {},            // per-exercise input drafts
  substituteFor: null,
  rest: null,            // {endsAt, total}
  hold: null,            // {idx, startedAt}
  historyOpen: null,
  confirmDelete: null,
  moveFor: null,
  chart: { variationId: null, metric: 'best', range: '12w' },
  quickLog: null,        // parsed preview
  quickText: '',
  info: {},
  confirmReset: false,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const typeLabel = (t) => ({ A: 'Workout A', B: 'Workout B', mobility: 'Mobility', recovery: 'Recovery', test: 'Max test', log: 'Quick log' }[t] || t);
const unitSuffix = (v) => (v && v.unit === 'seconds' ? ' s' : '');
const fmtVal = (v, n) => `${n}${unitSuffix(v)}`;
const fmtSet = (v, s) => {
  if (s.left != null || s.right != null) return `${s.left}/${s.right}${unitSuffix(v)}`;
  return `${s.value}${unitSuffix(v)}`;
};
const mmss = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

function state() { return store.get(); }
function activeSession() { const s = state(); return s.activeSessionId ? getSession(s, s.activeSessionId) : null; }

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 2600);
}

// ---------- suggestions ----------

function currentSlots(st) {
  const seen = new Set();
  const out = [];
  for (const type of ['A', 'B']) {
    for (const e of buildWorkout(type, st.settings, st.currentVariations)) {
      if (seen.has(e.slotId)) continue;
      seen.add(e.slotId);
      out.push(e);
    }
  }
  return out;
}

function pendingSuggestions(st) {
  const out = [];
  for (const e of currentSlots(st)) {
    const r = recommend(e.variationId, st.sessions, { plannedSets: e.sets, today: today(), dismissed: st.dismissed });
    if (r.suggestion) out.push({ slotId: e.slotId, from: e.variationId, ...r.suggestion });
  }
  return out;
}

function suggestionCard(sug) {
  const verb = sug.kind === 'harder' ? 'Ready for a harder variation' : 'Try an easier variation';
  return `<div class="suggestion ${sug.kind}">
    <div><b>${verb}</b>: ${esc(variationName(sug.from))} → <b>${esc(variationName(sug.to))}</b></div>
    <div class="muted small">${esc(sug.reason)}</div>
    <div class="row gap">
      <button class="btn small primary" data-action="accept-suggestion" data-slot="${sug.slotId}" data-to="${sug.to}" data-kind="${sug.kind}">Switch</button>
      <button class="btn small" data-action="reject-suggestion" data-key="${esc(sug.key)}">Not now</button>
    </div></div>`;
}

// ---------- views ----------

function viewToday() {
  const st = state();
  const t = today();
  const active = activeSession();
  const plan = planFor(t, st.schedule);
  const ov = overrideFor(t, st.schedule);
  let html = `<header class="page-head"><h1>Today</h1><span class="muted">${prettyDate(t)}</span></header>`;

  if (active) {
    const done = active.exercises.filter((e) => e.skipped || e.sets.length >= e.plannedSets).length;
    html += `<section class="card accent">
      <div class="row between"><div><b>${typeLabel(active.type)}</b> ${active.status === 'paused' ? 'paused' : 'in progress'}</div>
      <span class="muted">${done}/${active.exercises.length} done</span></div>
      <button class="btn primary big" data-action="go-workout">Resume workout</button></section>`;
  }

  const doneToday = st.sessions.filter((s) => s.date === t && s.status === 'completed');
  html += '<section class="card">';
  if (isStrength(plan)) {
    const list = buildWorkout(plan, st.settings, st.currentVariations);
    const completed = completedOn(t, st.sessions);
    html += `<div class="eyebrow">${ov && ov.movedFrom ? `Moved from ${dayLong(ov.movedFrom)}` : 'Scheduled'}</div><h2>${typeLabel(plan)}</h2>`;
    html += `<ul class="plan-list">${list.map((e) => {
      const v = getVariation(e.variationId);
      const r = recommend(e.variationId, st.sessions, { plannedSets: e.sets, today: t, dismissed: st.dismissed });
      return `<li><span>${esc(v.name)}</span><span class="muted">${e.sets} × ${fmtVal(v, r.target)}${v.perSide ? '/side' : ''}</span></li>`;
    }).join('')}</ul>`;
    if (ov && ov.makeUp && !completed) {
      const nb = [addDays(t, -1), addDays(t, 1)].filter((d) => isStrength(planFor(d, st.schedule)) || completedOn(d, st.sessions));
      if (nb.length) html += `<p class="warn-line">Make-up session: you also have strength training ${nb.map((d) => (d < t ? 'yesterday' : 'tomorrow')).join(' and ')}. Keep 2–3 reps in reserve today, and ease off tomorrow if you feel beaten up.</p>`;
    }
    if (completed) {
      html += '<p class="ok-line">✓ Done. Nice work. Rest and recover.</p>';
      if (!active && !doneToday.some((x) => x.type === 'mobility')) html += '<button class="btn ghost" data-action="start" data-type="mobility">Do mobility too (light, any time later)</button>';
    } else if (!active) {
      if (backToBackWarning(st.sessions, t)) html += '<p class="warn-line">You did a strength workout yesterday. Consider moving this one so you get a recovery day between sessions.</p>';
      html += `<button class="btn primary big" data-action="start" data-type="${plan}">Start workout</button>`;
      html += `<button class="btn ghost" data-action="toggle-move" data-date="${t}">Move or skip today's workout</button>`;
      if (ui.moveFor === t) html += moveChooser(t);
    }
  } else if (plan === 'mobility') {
    html += `<div class="eyebrow">Scheduled</div><h2>Mobility</h2><p class="muted">About 10 minutes. Gentle, no strain.</p>
      <ul class="plan-list">${MOBILITY.map((m) => `<li><span>${esc(m.name)}</span><span class="muted">${m.sets} × ${m.amount}${m.unit === 'seconds' ? ' s' : ''}${m.perSide ? '/side' : ''}</span></li>`).join('')}</ul>`;
    if (doneToday.some((s) => s.type === 'mobility')) html += '<p class="ok-line">✓ Mobility done.</p>';
    else if (!active) html += '<button class="btn primary big" data-action="start" data-type="mobility">Start mobility</button>';
  } else {
    html += `<div class="eyebrow">${ov && ov.note ? esc(ov.note) : 'Scheduled'}</div><h2>Recovery day</h2>
      <p class="muted">Rest is when you get stronger. A walk or light stretching is plenty.</p>`;
    if (!active) {
      const sug = suggestedType(st.sessions);
      html += `<details class="sub"><summary>Train anyway</summary>
        ${backToBackWarning(st.sessions, t) ? '<p class="warn-line">You trained yesterday. Two strength days in a row is not recommended.</p>' : ''}
        <div class="row gap wrap">
          <button class="btn" data-action="start" data-type="${sug}">Start ${typeLabel(sug)}</button>
          <button class="btn" data-action="start" data-type="mobility">Start mobility</button>
        </div></details>`;
    }
  }
  html += '</section>';

  // Missed sessions this week: gentle, optional.
  const missed = missedThisWeek(st.schedule, st.sessions, t, st.startDate);
  for (const m of missed) {
    html += `<section class="card soft"><div><b>${dayLong(m.date)}'s ${typeLabel(m.type)}</b> wasn't logged. No need to make it up.</div>
      <div class="row gap wrap">
        ${!active && shiftWeek(st.schedule, st.sessions, m.date, t).placed.some((p) => p.to === t) ? `<button class="btn small primary" data-action="shift-week" data-date="${m.date}">Do it today, shift the week</button>` : ''}
        ${!active && planFor(t, st.schedule) !== 'A' && planFor(t, st.schedule) !== 'B' && !completedOn(t, st.sessions) ? `<button class="btn small" data-action="make-up" data-date="${m.date}">Make it up today only</button>` : ''}
        <button class="btn small" data-action="toggle-move" data-date="${m.date}">Move it</button>
        <button class="btn small ghost" data-action="skip-day" data-date="${m.date}">Let it go</button>
      </div>${ui.moveFor === m.date ? moveChooser(m.date) : ''}</section>`;
  }

  // Week strip
  const wk = weekSummary(st.schedule, st.sessions, t);
  html += `<section class="card"><div class="row between"><h3>This week</h3>
    <span class="muted small">${wk.doneStrength}/${wk.plannedStrength} workouts · ${wk.doneMobility}/${wk.plannedMobility} mobility</span></div>
    <div class="week-strip">${wk.days.map((d) => {
      const done = d.done.length > 0;
      const letter = isStrength(d.type) ? d.type : d.type === 'mobility' ? 'M' : '·';
      return `<div class="day ${d.date === t ? 'today' : ''} ${done ? 'done' : ''} t-${d.type}"><span class="dname">${dayShort(d.date)[0]}</span><span class="dtype">${done ? '✓' : letter}</span></div>`;
    }).join('')}</div>
    <div class="progress-bar"><span style="width:${wk.plannedStrength ? Math.round((wk.doneStrength / wk.plannedStrength) * 100) : 0}%"></span></div></section>`;

  // Next workout & recovery days
  const next = nextWorkout(st.schedule, st.sessions, addDays(t, 1));
  const rec = upcoming(st.schedule, addDays(t, 1), 7).filter((d) => d.type === 'recovery').map((d) => dayShort(d.date));
  html += `<section class="card"><h3>Coming up</h3>
    <div class="kv"><span>Next workout after today</span><b>${next ? `${prettyDate(next.date)} · ${typeLabel(next.type)}` : 'None scheduled'}</b></div>
    <div class="kv"><span>Recovery days</span><b>${rec.join(', ') || 'none this week'}</b></div></section>`;

  const sugs = pendingSuggestions(st);
  if (sugs.length) html += `<section class="card"><h3>Progression</h3>${sugs.map(suggestionCard).join('')}</section>`;

  const prs = recentPRs(st.sessions, t, 30).slice(0, 5);
  if (prs.length) {
    html += `<section class="card"><h3>Recent records</h3>${prs.map((p) => {
      const v = getVariation(p.variationId);
      return `<div class="kv"><span>${esc(v.name)}</span><b>${fmtVal(v, p.value)} <span class="muted small">(was ${p.previous}) · ${shortDate(p.date)}</span></b></div>`;
    }).join('')}</section>`;
  }

  html += quickLogCard();
  return html;
}

function moveChooser(date) {
  const st = state();
  const targets = validMoveTargets(date, st.schedule, st.sessions, today(), 6);
  return `<div class="chooser"><div class="muted small">Move to a day that keeps a rest day either side:</div>
    <div class="row gap wrap">${targets.map((d) => `<button class="btn small" data-action="move" data-from="${date}" data-to="${d}">${prettyDate(d)}</button>`).join('') || '<span class="muted small">No suitable day in the next week. Skipping is fine.</span>'}
    <button class="btn small ghost" data-action="skip-day" data-date="${date}">Skip it</button></div></div>`;
}

function quickLogCard() {
  const st = state();
  let html = `<section class="card"><h3>Quick log</h3>
    <p class="muted small">Type what you did, e.g. “Did 12, 11 and 9 push-ups today. Third set was hard.”</p>
    <textarea id="quick-text" rows="2" placeholder="Describe your sets…">${esc(ui.quickText)}</textarea>
    <div class="row gap wrap"><button class="btn" data-action="quick-parse">Read it</button>
    ${st.settings.ai.enabled ? '<button class="btn ghost" data-action="quick-parse-ai">Read it with AI…</button>' : ''}</div>`;
  if (ui.quickLog) {
    const { entries, unmatched } = ui.quickLog;
    if (!entries.length) html += '<p class="warn-line">I could not find an exercise in that. Try naming it, e.g. “3x10 squats”.</p>';
    else {
      html += `<div class="preview"><div class="eyebrow">Check before saving</div>${entries.map((e, i) => {
        const v = getVariation(e.variationId);
        return `<div class="preview-row"><select data-change="quick-variation" data-i="${i}">${allVariations().map((x) => `<option value="${x.id}" ${x.id === e.variationId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <div>Sets: <b>${e.sets.map((s) => fmtSet(v, s)).join(', ') || 'none'}</b>${e.rir != null ? ` · reps in reserve ${RIR_LABELS[e.rir]}` : ''}${e.pain ? ' · <span class="danger-text">pain noted</span>' : ''}</div>
          ${e.notes ? `<div class="muted small">${esc(e.notes)}</div>` : ''}</div>`;
      }).join('')}
      ${unmatched.length ? `<div class="muted small">Not understood: ${esc(unmatched.join(' '))}</div>` : ''}
      <div class="row gap"><button class="btn primary" data-action="quick-save">Save to today</button><button class="btn ghost" data-action="quick-cancel">Cancel</button></div></div>`;
    }
  }
  return html + '</section>';
}

// ---------- workout runner ----------

function viewWorkout() {
  const s = activeSession();
  if (!s) { location.hash = '#today'; return ''; }
  if (s.status === 'paused') {
    return `<header class="page-head"><h1>${typeLabel(s.type)}</h1></header>
      <section class="card accent"><h2>Paused</h2><p class="muted">Your progress is saved. Resume whenever you are ready.</p>
      <button class="btn primary big" data-action="resume">Resume</button>
      <button class="btn ghost" data-action="finish">Finish and save as is</button></section>`;
  }
  let html = `<header class="runner-head">
    <div><div class="eyebrow">${prettyDate(s.date)}</div><h1>${typeLabel(s.type)}</h1></div>
    <div class="row gap"><span class="elapsed" id="elapsed">${mmss(activeMs(s))}</span>
    <button class="btn small" data-action="pause">Pause</button></div></header>`;

  if (!s.warmupDone) {
    html += `<section class="card warmup"><h3>Warm-up · 3–5 min</h3><ul class="plan-list">${WARMUP.map((w) => `<li><span>${esc(w.name)}</span><span class="muted">${esc(w.amount)}</span></li>`).join('')}</ul>
      <p class="muted small">Stop any exercise that causes pain. Discomfort from effort is fine; sharp or joint pain is not.</p>
      <button class="btn primary" data-action="warmup-done">Warm-up done</button></section>`;
  }

  if (ui.open == null || (ui.open !== -1 && !s.exercises[ui.open])) {
    const idx = s.exercises.findIndex((e) => !e.skipped && e.sets.length < e.plannedSets);
    ui.open = idx === -1 ? null : idx;
  }
  html += s.exercises.map((ex, i) => (s.type === 'mobility' ? mobilityCard(s, ex, i) : exerciseCard(s, ex, i))).join('');

  html += `<section class="card"><h3>Session notes</h3>
    <textarea rows="2" data-change="session-notes" placeholder="Sleep, energy, anything worth remembering">${esc(s.notes)}</textarea>
    <button class="btn primary big" data-action="finish">Finish workout</button>
    <button class="btn ghost danger-text" data-action="discard">Discard this session</button></section>`;
  return html;
}

function exerciseCard(s, ex, i) {
  const st = state();
  const v = getVariation(ex.variationId);
  const open = ui.open === i;
  const status = ex.skipped ? 'Skipped' : `${ex.sets.length}/${ex.plannedSets}`;
  const complete = ex.skipped || ex.sets.length >= ex.plannedSets;
  let html = `<section class="card exercise ${open ? 'open' : ''} ${complete ? 'complete' : ''}" id="ex-${i}">
    <button class="ex-head" data-action="open-ex" data-i="${i}">
      <span><span class="ex-name">${esc(v.name)}</span>${ex.substitutedFrom ? `<span class="tag">sub</span>` : ''}</span>
      <span class="ex-status">${complete && !ex.skipped ? '✓ ' : ''}${status}</span></button>`;
  if (!open) return html + '</section>';
  if (ex.skipped) {
    return html + `<p class="muted">Skipped. That's fine.</p><button class="btn small" data-action="unskip" data-i="${i}">Undo skip</button></section>`;
  }
  const r = recommend(ex.variationId, st.sessions.filter((x) => x.id !== s.id), { plannedSets: ex.plannedSets, today: s.date, dismissed: st.dismissed });
  const target = ex.target ?? r.target;
  html += `<div class="target"><b>${ex.plannedSets} × ${fmtVal(v, target)}</b>${v.perSide ? ' per side' : ''} <span class="muted">· range ${v.min}–${v.max}${unitSuffix(v)}</span></div>`;
  html += `<p class="muted small">${esc(r.message)}</p>`;
  const prev = performances(st.sessions.filter((x) => x.id !== s.id), ex.variationId).pop();
  if (prev) html += `<div class="last">Last time (${shortDate(prev.date)}): <b>${prev.sets.map((x) => fmtSet(v, x)).join(', ')}</b>${prev.rir != null ? ` · RIR ${RIR_LABELS[prev.rir]}` : ''}</div>`;
  if (ui.info[ex.variationId]) html += `<ul class="cues">${v.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`;

  html += `<div class="sets">${ex.sets.map((x, j) => `<span class="set-chip">${j + 1}: ${fmtSet(v, x)}${x.effort ? ` · E${x.effort}` : ''}
    <button aria-label="Remove set ${j + 1}" data-action="remove-set" data-i="${i}" data-j="${j}">×</button></span>`).join('')}</div>`;

  // Input
  const d = draftFor(i, ex, v, target);
  html += '<div class="entry">';
  if (v.perSide) {
    html += `<div class="sides">${stepper(i, 'left', d.left, v, 'Left')}${stepper(i, 'right', d.right, v, 'Right')}</div>`;
  } else {
    html += stepper(i, 'value', d.value, v, v.unit === 'seconds' ? 'Seconds' : 'Reps');
  }
  if (v.unit === 'seconds') {
    const holding = ui.hold && ui.hold.idx === i;
    html += `<button class="btn ${holding ? 'danger' : ''}" data-action="hold" data-i="${i}">${holding ? `Stop hold <span id="hold-time">0 s</span>` : 'Start hold timer'}</button>`;
  }
  if (v.subjective) {
    html += `<div class="label">Effort (how hard you resisted)</div><div class="chips">${[5, 6, 7, 8, 9, 10].map((n) => `<button class="chip ${d.effort === n ? 'on' : ''}" data-action="effort" data-i="${i}" data-n="${n}">${n}</button>`).join('')}</div>`;
  }
  html += ex.sets.length >= ex.plannedSets
    ? `<button class="btn" data-action="log-set" data-i="${i}">Log an extra set</button></div>`
    : `<button class="btn primary big" data-action="log-set" data-i="${i}">Log set ${ex.sets.length + 1} of ${ex.plannedSets}</button></div>`;

  // Feedback
  if (ex.sets.length) {
    html += `<div class="feedback">
      <div class="label">Reps left in the tank on the last set</div>
      <div class="chips">${[0, 1, 2, 3].map((n) => `<button class="chip ${ex.rir === n ? 'on' : ''}" data-action="rir" data-i="${i}" data-n="${n}">${RIR_LABELS[n]}</button>`).join('')}</div>
      <div class="label">Form</div>
      <div class="chips">${[['good', 'Good'], ['ok', 'OK'], ['poor', 'Breaking down']].map(([k, l]) => `<button class="chip ${ex.form === k ? 'on' : ''}" data-action="form" data-i="${i}" data-k="${k}">${l}</button>`).join('')}</div>
      <button class="chip pain ${ex.pain ? 'on' : ''}" data-action="pain" data-i="${i}">${ex.pain ? '⚠ Pain reported' : 'Report pain'}</button>
      ${ex.pain ? '<p class="warn-line">Stop this exercise for today. Pain blocks progression for it until it settles. If it keeps coming back, get it checked by a physiotherapist or doctor.</p>' : ''}
      <input type="text" class="notes" data-change="ex-notes" data-i="${i}" placeholder="Notes (optional)" value="${esc(ex.notes)}"></div>`;
  }

  // Actions
  html += `<div class="row gap wrap ex-actions">
    <button class="btn small ghost" data-action="info" data-v="${ex.variationId}">${ui.info[ex.variationId] ? 'Hide cues' : 'How to'}</button>
    <button class="btn small ghost" data-action="substitute" data-i="${i}">Substitute</button>
    <button class="btn small ghost" data-action="skip-ex" data-i="${i}">Skip</button>
    ${i < s.exercises.length - 1 ? `<button class="btn small" data-action="open-ex" data-i="${i + 1}">Next ›</button>` : ''}</div>`;
  if (ui.substituteFor === i) {
    const path = PATHS[ex.slotId];
    html += `<div class="chooser"><div class="muted small">Swap for another variation (tracked separately):</div><div class="row gap wrap">
      ${path.variations.filter((x) => x.id !== ex.variationId).map((x) => `<button class="btn small" data-action="do-substitute" data-i="${i}" data-v="${x.id}">${esc(x.name)}</button>`).join('') || '<span class="muted small">No alternatives for this one. Skip it instead.</span>'}</div></div>`;
  }
  return html + '</section>';
}

function stepper(i, field, value, v, label) {
  const step = v.unit === 'seconds' ? 5 : 1;
  return `<div class="stepper"><div class="label">${label}</div><div class="stepper-row">
    <button class="step" data-action="step" data-i="${i}" data-f="${field}" data-d="${-step}" aria-label="Less">−</button>
    <input type="number" inputmode="numeric" min="0" value="${value}" data-change="draft" data-i="${i}" data-f="${field}" aria-label="${label}">
    <button class="step" data-action="step" data-i="${i}" data-f="${field}" data-d="${step}" aria-label="More">+</button></div></div>`;
}

function draftFor(i, ex, v, target) {
  if (!ui.drafts[i]) {
    const lastSet = ex.sets[ex.sets.length - 1];
    const val = lastSet ? setValue(lastSet) : target;
    ui.drafts[i] = { value: val, left: lastSet?.left ?? val, right: lastSet?.right ?? val, effort: lastSet?.effort ?? 7 };
  }
  return ui.drafts[i];
}

function mobilityCard(s, ex, i) {
  const m = MOBILITY.find((x) => x.id === ex.variationId);
  const amount = `${m.amount}${m.unit === 'seconds' ? ' s' : ''}${m.perSide ? ' per side' : ''}`;
  const complete = ex.sets.length >= ex.plannedSets;
  return `<section class="card exercise open ${complete ? 'complete' : ''}">
    <div class="row between"><b>${esc(m.name)}</b><span class="muted">${ex.plannedSets} × ${amount}</span></div>
    <ul class="cues">${m.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    <div class="row gap wrap">${Array.from({ length: ex.plannedSets }, (_, j) => `<button class="chip ${ex.sets[j] ? 'on' : ''}" data-action="mob-set" data-i="${i}" data-j="${j}">${ex.sets[j] ? '✓ ' : ''}Set ${j + 1}</button>`).join('')}
    ${m.unit === 'seconds' ? `<button class="chip" data-action="mob-timer" data-s="${m.amount}">${m.amount} s timer</button>` : ''}</div></section>`;
}

// ---------- programme ----------

function viewProgramme() {
  const st = state();
  const t = today();
  const wk = cycleWeek(t, st.schedule.anchor, firstDayOf(st.schedule));
  let html = `<header class="page-head"><h1>Programme</h1><span class="muted">Week ${wk + 1} of 2</span></header>`;
  const sugs = pendingSuggestions(st);
  if (sugs.length) html += `<section class="card"><h3>Progression ready</h3>${sugs.map(suggestionCard).join('')}</section>`;

  html += '<section class="card"><h3>Next 14 days</h3><div class="schedule">';
  for (const d of upcoming(st.schedule, t, 14)) {
    const done = st.sessions.some((s) => s.date === d.date && s.status === 'completed' && (s.type === d.type || (isStrength(d.type) && isStrength(s.type))));
    html += `<div class="sched-row t-${d.type} ${d.date === t ? 'today' : ''}">
      <span class="sd">${prettyDate(d.date)}</span><span class="st"><b>${typeLabel(d.type)}</b>${d.override ? ` <span class="muted small">${d.override.movedFrom ? `moved from ${shortDate(d.override.movedFrom)}` : esc(d.override.note || '')}</span>` : ''}${done ? ' ✓' : ''}</span>
      <span class="sa">${isStrength(d.type) && !done ? `<button class="btn small ghost" data-action="toggle-move" data-date="${d.date}">Move</button>` : ''}
      ${d.override ? `<button class="btn small ghost" data-action="undo-override" data-date="${d.date}">Undo</button>` : ''}</span></div>`;
    if (ui.moveFor === d.date) html += moveChooser(d.date);
  }
  html += '</div><p class="muted small">Moving a workout never stacks two strength days back to back. Missed sessions are simply skipped.</p></section>';

  for (const type of ['A', 'B']) {
    html += `<section class="card"><h3>${typeLabel(type)}</h3>`;
    for (const slot of WORKOUTS[type].slots) {
      const path = PATHS[slot.slot];
      if (slot.bar && !st.settings.pullupBar) {
        html += `<div class="slot disabled"><div class="slot-name">${esc(path.name)}</div><div class="muted small">Added when you enable the pull-up bar in Settings.</div></div>`;
        continue;
      }
      const sets = st.settings.pullupBar && slot.setsWithBar ? slot.setsWithBar : slot.sets;
      const vid = st.currentVariations[slot.slot];
      const v = getVariation(vid);
      const r = recommend(vid, st.sessions, { plannedSets: sets, today: t, dismissed: st.dismissed });
      const { easier, harder } = neighbours(vid);
      html += `<div class="slot"><div class="row between"><div><div class="slot-name">${esc(v.name)}</div>
        <div class="muted small">${sets} × ${v.min}–${v.max}${unitSuffix(v)}${v.perSide ? ' per side' : ''} · next session: ${fmtVal(v, r.target)}${v.perSide ? '/side' : ''} each set</div></div>
        <div class="path">${path.variations.map((x, k) => `<i class="${x.id === vid ? 'on' : k < path.start ? 'easy' : ''}" title="${esc(x.name)}"></i>`).join('')}</div></div>
        ${path.variations.length > 1 ? `<div class="row gap">${easier ? `<button class="btn small ghost" data-action="set-variation" data-slot="${slot.slot}" data-to="${easier}" data-kind="easier">‹ Easier</button>` : ''}
        ${harder ? `<button class="btn small ghost" data-action="set-variation" data-slot="${slot.slot}" data-to="${harder}" data-kind="harder">Harder ›</button>` : ''}</div>` : ''}</div>`;
    }
    html += '</section>';
  }
  const ML = dayLayout(firstDayOf(st.schedule)).mobility.map((n) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][n]);
  html += `<section class="card"><h3>Mobility (${ML.join(' & ')})</h3><ul class="plan-list">${MOBILITY.map((m) => `<li><span>${esc(m.name)}</span><span class="muted">${m.sets} × ${m.amount}${m.unit === 'seconds' ? ' s' : ''}${m.perSide ? '/side' : ''}</span></li>`).join('')}</ul></section>`;
  html += `<section class="card"><h3>Warm-up (before every workout)</h3><ul class="plan-list">${WARMUP.map((w) => `<li><span>${esc(w.name)}</span><span class="muted">${esc(w.amount)}</span></li>`).join('')}</ul></section>`;
  html += `<section class="card"><h3>How progression works</h3><ul class="cues">
    <li>Start at the bottom of each range and leave 1–3 reps in reserve.</li>
    <li>Hit every set with good form and reps to spare: next time adds 1 rep (or 5 s).</li>
    <li>Two sessions in a row with every set at the top of the range: you'll be offered the next variation. You choose.</li>
    <li>Pain always stops progression for that exercise. Missed workouts never count against you.</li></ul></section>`;
  return html;
}

// ---------- history ----------

function viewHistory() {
  const st = state();
  const sessions = [...st.sessions].filter((s) => s.status === 'completed').sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.startedAt < b.startedAt ? 1 : -1)));
  let html = '<header class="page-head"><h1>History</h1></header>';
  if (!sessions.length) return html + '<section class="card"><p class="muted">No sessions yet. Your finished workouts will show up here.</p></section>';
  for (const s of sessions) {
    const open = ui.historyOpen === s.id;
    const setsCount = s.exercises.reduce((a, e) => a + (e.sets?.length || 0), 0);
    html += `<section class="card hist ${open ? 'open' : ''}"><button class="ex-head" data-action="hist-open" data-id="${s.id}">
      <span><b>${typeLabel(s.type)}</b> <span class="muted small">${prettyDate(s.date)}</span></span>
      <span class="muted small">${setsCount} sets${s.endedAt && s.startedAt && s.type !== 'test' && s.type !== 'log' ? ` · ${mmss(activeMs(s))}` : ''}</span></button>`;
    if (open) {
      html += sessionDetail(s);
      html += `<div class="row gap wrap">
        <button class="btn small" data-action="reopen" data-id="${s.id}">Edit</button>
        ${ui.confirmDelete === s.id ? `<button class="btn small danger" data-action="delete-session" data-id="${s.id}">Really delete</button>` : `<button class="btn small ghost danger-text" data-action="ask-delete" data-id="${s.id}">Delete</button>`}</div>`;
    }
    html += '</section>';
  }
  return html;
}

function sessionDetail(s) {
  return `<div class="detail">${s.exercises.map((ex) => {
    const v = getVariation(ex.variationId);
    const name = variationName(ex.variationId);
    if (ex.skipped) return `<div class="detail-row"><span>${esc(name)}</span><span class="muted">skipped</span></div>`;
    if (!ex.sets?.length) return '';
    const meta = [ex.rir != null ? `RIR ${RIR_LABELS[ex.rir]}` : '', ex.form ? `form ${ex.form}` : '', ex.pain ? '<span class="danger-text">pain</span>' : ''].filter(Boolean).join(' · ');
    return `<div class="detail-row"><span>${esc(name)}${ex.substitutedFrom ? ' <span class="tag">sub</span>' : ''}</span>
      <span><b>${ex.sets.map((x) => (v ? fmtSet(v, x) : '✓') + (x.effort ? `·E${x.effort}` : '')).join(', ')}</b>${meta ? `<div class="muted small">${meta}</div>` : ''}${ex.notes ? `<div class="muted small">${esc(ex.notes)}</div>` : ''}</span></div>`;
  }).join('')}${s.notes ? `<p class="muted small">${esc(s.notes)}</p>` : ''}</div>`;
}

// ---------- progress ----------

function viewProgress() {
  const st = state();
  const t = today();
  const withData = variationsWithData(st.sessions);
  if (!ui.chart.variationId || !withData.includes(ui.chart.variationId)) ui.chart.variationId = withData[0] || null;
  let html = '<header class="page-head"><h1>Progress</h1></header>';

  html += '<section class="card"><h3>Exercise trend</h3>';
  if (!withData.length) {
    html += '<p class="muted">Log a workout or a max test to see charts here.</p>';
  } else {
    const v = getVariation(ui.chart.variationId);
    const pb = personalBest(st.sessions, v.id);
    html += `<div class="controls">
      <select data-change="chart-variation" aria-label="Exercise">${withData.map((id) => `<option value="${id}" ${id === v.id ? 'selected' : ''}>${esc(getVariation(id).name)}</option>`).join('')}</select>
      <div class="seg">${[['best', 'Best set'], ['total', 'Total'], ['sets', 'Each set']].map(([k, l]) => `<button class="${ui.chart.metric === k ? 'on' : ''}" data-action="chart-metric" data-k="${k}">${l}</button>`).join('')}</div>
      <div class="seg">${[['4w', '4W'], ['12w', '12W'], ['6m', '6M'], ['all', 'All']].map(([k, l]) => `<button class="${ui.chart.range === k ? 'on' : ''}" data-action="chart-range" data-k="${k}">${l}</button>`).join('')}</div></div>
      <div id="line-chart"></div>
      <div class="stats3"><div><span class="muted small">Best</span><b>${pb ? fmtVal(v, pb.value) : '–'}</b></div>
      <div><span class="muted small">Working total</span><b>${personalRecords(st.sessions).find((p) => p.variationId === v.id)?.total ?? 0}${unitSuffix(v)}</b></div>
      <div><span class="muted small">Sessions</span><b>${performances(st.sessions, v.id).length}</b></div></div>`;
  }
  html += '</section>';

  html += '<section class="card"><h3>Workouts per week</h3><div id="bar-chart"></div><p class="muted small">Strength workouts in the last 12 weeks. 3 is the plan; anything is better than nothing.</p></section>';

  // Goals
  html += `<section class="card"><h3>Goals</h3>${st.goals.map((g) => {
    const p = goalProgress(st.sessions, g);
    const v = getVariation(g.variationId);
    return `<div class="goal"><div class="row between"><span>${esc(v?.name || g.variationId)}</span><span><b>${p.current}</b> / ${g.target}${unitSuffix(v)} <button class="link" data-action="remove-goal" data-id="${g.id}" aria-label="Remove goal">×</button></span></div>
      <div class="progress-bar"><span style="width:${p.pct}%"></span></div></div>`;
  }).join('') || '<p class="muted small">Set a target, e.g. 15 pull-ups or a 60 s plank.</p>'}
    <div class="row gap wrap form-row"><select id="goal-variation" aria-label="Goal exercise">${allVariations().map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
    <input id="goal-target" type="number" inputmode="numeric" min="1" placeholder="Target" aria-label="Goal target">
    <button class="btn small" data-action="add-goal">Add goal</button></div></section>`;

  // Records
  const recs = personalRecords(st.sessions);
  if (recs.length) {
    html += `<section class="card"><h3>Personal records</h3>${recs.map((r) => {
      const v = getVariation(r.variationId);
      return `<div class="kv"><span>${esc(v.name)}</span><b>${fmtVal(v, r.value)} <span class="muted small">${shortDate(r.date)}</span></b></div>`;
    }).join('')}</section>`;
  }

  // Max test
  html += `<section class="card"><h3>Record a max test</h3><p class="muted small">Occasional tests (every 4–6 weeks at most) show strength without driving daily max efforts. They count for records, not for workout targets.</p>
    <div class="row gap wrap form-row"><select id="test-variation" aria-label="Test exercise">${allVariations().map((x) => `<option value="${x.id}" ${x.id === 'pushup' ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    <input id="test-value" type="number" inputmode="numeric" min="1" placeholder="Reps / s" aria-label="Test result">
    <input id="test-date" type="date" value="${t}" aria-label="Test date">
    <button class="btn small" data-action="add-test">Save</button></div></section>`;

  // Progression history
  if (st.progressionEvents.length) {
    html += `<section class="card"><h3>Progression history</h3>${[...st.progressionEvents].reverse().slice(0, 30).map((e) =>
      `<div class="kv"><span>${shortDate(e.date)} · ${esc(variationName(e.from))} → <b>${esc(variationName(e.to))}</b></span><span class="muted small">${e.kind}</span></div>`).join('')}</section>`;
  }

  // Coach
  html += `<section class="card"><h3>Weekly summary</h3><p>${esc(localWeeklySummary(st, t))}</p>
    ${st.settings.ai.enabled ? `<div class="row gap wrap"><button class="btn small ghost" data-action="ai-summary">AI summary…</button><button class="btn small ghost" data-action="ai-adjust">AI suggestions…</button>
    ${ui.chart.variationId ? '<button class="btn small ghost" data-action="ai-explain">Explain this exercise…</button>' : ''}</div>` : '<p class="muted small">Optional AI coaching can be turned on in Settings.</p>'}</section>`;
  return html;
}

function afterProgress() {
  const st = state();
  const t = today();
  const el = document.getElementById('line-chart');
  if (el && ui.chart.variationId) {
    const from = { '4w': addDays(t, -28), '12w': addDays(t, -84), '6m': addDays(t, -182), all: null }[ui.chart.range];
    const v = getVariation(ui.chart.variationId);
    lineChart(el, seriesFor(st.sessions, v.id, ui.chart.metric, from).series, { unit: unitSuffix(v) });
  }
  const bar = document.getElementById('bar-chart');
  if (bar) {
    const weeks = weeklyCounts(st.sessions, t, 12);
    barChart(bar, weeks.map((w) => ({ label: shortDate(w.week), value: w.strength, title: `Week of ${shortDate(w.week)}: ${w.strength} workouts, ${w.mobility} mobility` })), { max: 4 });
  }
}

// ---------- settings ----------

function viewSettings() {
  const st = state();
  const s = st.settings;
  const wk = cycleWeek(today(), st.schedule.anchor, firstDayOf(st.schedule));
  const fd = firstDayOf(st.schedule);
  const L = dayLayout(fd);
  const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const toggle = (key, label, desc) => `<label class="toggle"><span><b>${label}</b>${desc ? `<span class="muted small">${desc}</span>` : ''}</span>
    <input type="checkbox" data-change="setting-bool" data-key="${key}" ${s[key] ? 'checked' : ''}><i></i></label>`;
  return `<header class="page-head"><h1>Settings</h1></header>
  <section class="card"><h3>Appearance</h3><div class="seg wide">${['system', 'light', 'dark'].map((k) => `<button class="${s.theme === k ? 'on' : ''}" data-action="theme" data-k="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div></section>
  <section class="card"><h3>Equipment</h3>
    ${toggle('pullupBar', 'I have a pull-up bar', 'Adds pull-ups (3 × 5–7) to A and chin-ups (3 × 5–7) to B, and reduces curls to 2 sets. History is kept either way.')}</section>
  <section class="card"><h3>Rest timer</h3>
    <div class="chips">${[60, 90, 120, 180].map((n) => `<button class="chip ${s.restSeconds === n ? 'on' : ''}" data-action="rest-default" data-n="${n}">${n} s</button>`).join('')}
    <input type="number" class="small-input" min="10" max="600" value="${s.restSeconds}" data-change="rest-custom" aria-label="Rest seconds"></div>
    ${toggle('autoRest', 'Start automatically after each set')}
    ${toggle('sound', 'Beep when rest is over')}
    ${toggle('vibrate', 'Vibrate when rest is over', 'Where the device supports it (not iPhone Safari).')}</section>
  <section class="card"><h3>Schedule</h3>
    <div class="label">Training days</div><div class="seg wide">${[[0, 'Sun · Tue · Thu'], [1, 'Mon · Wed · Fri']].map(([k, l]) => `<button class="${fd === k ? 'on' : ''}" data-action="set-first-day" data-k="${k}">${l}</button>`).join('')}</div>
    <p class="muted small">Week 1: ${DN[L.strength[0]]} A, ${DN[L.strength[1]]} B, ${DN[L.strength[2]]} A. Week 2: ${DN[L.strength[0]]} B, ${DN[L.strength[1]]} A, ${DN[L.strength[2]]} B. Mobility ${DN[L.mobility[0]]} & ${DN[L.mobility[1]]}, recovery ${DN[L.recovery[0]]} & ${DN[L.recovery[1]]}. Changing this makes the current week Week 1.</p>
    <div class="label">This week is</div><div class="seg wide">${[0, 1].map((k) => `<button class="${wk === k ? 'on' : ''}" data-action="set-week" data-k="${k}">Week ${k + 1}</button>`).join('')}</div></section>
  <section class="card"><h3>Data & backup</h3><p class="muted small">Everything is stored on this device only. Export regularly, and import to move between devices.</p>
    <div class="row gap wrap"><button class="btn small" data-action="export-json">Export JSON backup</button><button class="btn small" data-action="export-csv">Export CSV</button></div>
    <div class="label">Import a JSON backup</div>
    <div class="row gap wrap"><select id="import-mode" aria-label="Import mode"><option value="merge">Merge with this device</option><option value="replace">Replace everything here</option></select>
    <input type="file" id="import-file" accept="application/json,.json" data-change="import-file" aria-label="Backup file"></div>
    <button class="btn small ghost" data-action="persist">Ask the browser to keep data permanently</button>
    <p class="muted small" id="storage-info"></p></section>
  ${syncCard(st)}
  <section class="card"><h3>AI coach (optional)</h3>
    ${toggle('aiEnabled', 'Enable AI coach', 'Uses Anthropic’s Claude with your own API key. Nothing is sent until you press an AI button and confirm what will be sent.')}
    ${s.ai.enabled ? `<div class="label">Anthropic API key</div><input type="password" autocomplete="off" data-change="ai-key" value="${esc(s.ai.apiKey)}" placeholder="sk-ant-…">
    <div class="label">Model</div><input type="text" data-change="ai-model" value="${esc(s.ai.model)}">
    <p class="muted small">The key is stored only in this browser and is never included in backups. The AI never diagnoses injuries.</p>` : ''}</section>
  <section class="card"><h3>Safety</h3><ul class="cues">
    <li>Warm up before every workout. Effort is fine; pain is not. Stop any exercise that hurts.</li>
    <li>Leave 1–3 reps in reserve. Max tests are occasional, never daily.</li>
    <li>If pain persists or returns, get assessed by a physiotherapist or doctor.</li>
    <li>This app sets no calorie or weight-loss targets. Eat enough to recover and grow.</li></ul></section>
  <section class="card"><h3>Reset</h3>${ui.confirmReset
    ? '<p class="warn-line">This deletes every session on this device. Export first if unsure.</p><button class="btn danger" data-action="reset-confirm">Delete everything</button> <button class="btn ghost" data-action="reset-cancel">Cancel</button>'
    : '<button class="btn small ghost danger-text" data-action="reset">Reset all data…</button>'}</section>
  <p class="muted small center">lockin · data stays on this device</p>`;
}

function syncCard(st) {
  const sy = st.sync || {};
  const status = syncState.running ? 'Syncing…'
    : syncState.error ? `<span class="danger-text">${esc(syncState.error)}</span>`
    : sy.lastSync ? `Last synced ${new Date(sy.lastSync).toLocaleString()}` : 'Not set up yet';
  return `<section class="card"><h3>Sync between devices</h3>
    <p class="muted small">Keeps your phone and computer in step using a secret gist in your GitHub account. Free, and nothing else sees your data.</p>
    <ol class="cues small"><li><a href="https://github.com/settings/tokens/new?scopes=gist&description=lockin%20sync" target="_blank" rel="noopener">Create a GitHub token</a> with only the <b>gist</b> box ticked (pick a long or no expiry).</li>
    <li>Paste it below on <b>each</b> device. The first sync creates the gist; the others find it.</li></ol>
    <div class="label">GitHub token</div><input type="password" autocomplete="off" data-change="sync-token" value="${esc(sy.token || '')}" placeholder="ghp_…">
    <div class="row gap wrap" style="margin-top:10px"><button class="btn small primary" data-action="sync-now" ${sy.token ? '' : 'disabled'}>Sync now</button>
    ${sy.token ? '<button class="btn small ghost" data-action="sync-forget">Stop syncing on this device</button>' : ''}</div>
    <p class="muted small" id="sync-status">${status}</p>
    <p class="muted small">Syncs automatically when the app opens, comes back to the screen, and shortly after changes. The token stays on this device and is never in backups.</p></section>`;
}

async function afterSettings() {
  const el = document.getElementById('storage-info');
  if (el && navigator.storage && navigator.storage.persisted) {
    const p = await navigator.storage.persisted();
    el.textContent = p ? 'Storage is marked persistent.' : 'Storage is not yet marked persistent. On iPhone, add the app to your Home Screen for the most reliable storage.';
  }
}

function viewSummary(id) {
  const st = state();
  const s = getSession(st, id);
  if (!s) return viewToday();
  const prs = recentPRs(st.sessions, s.date, 0).filter((p) => p.date === s.date);
  let html = `<header class="page-head"><h1>Saved</h1><span class="muted">${typeLabel(s.type)} · ${mmss(activeMs(s))}</span></header>`;
  if (prs.length) html += `<section class="card accent"><h3>New records</h3>${prs.map((p) => `<div class="kv"><span>${esc(variationName(p.variationId))}</span><b>${p.value} (was ${p.previous})</b></div>`).join('')}</section>`;
  html += `<section class="card"><h3>What you did</h3>${sessionDetail(s)}</section>`;
  if (isStrength(s.type)) {
    html += `<section class="card"><h3>Next time</h3>${s.exercises.filter((e) => !e.skipped && e.sets.length).map((e) => {
      const v = getVariation(e.variationId);
      const r = recommend(e.variationId, st.sessions, { plannedSets: e.plannedSets, today: today(), dismissed: st.dismissed });
      return `<div class="next-row"><b>${esc(v.name)}</b>: ${fmtVal(v, r.target)}${v.perSide ? '/side' : ''}<div class="muted small">${esc(r.message)}</div></div>`;
    }).join('')}</section>`;
    const sugs = pendingSuggestions(st);
    if (sugs.length) html += `<section class="card">${sugs.map(suggestionCard).join('')}</section>`;
  }
  html += '<button class="btn primary big" data-action="go-today">Done</button>';
  return html;
}

// ---------- render ----------

const routes = { today: viewToday, workout: viewWorkout, programme: viewProgramme, history: viewHistory, progress: viewProgress, settings: viewSettings };

function render() {
  const [route, arg] = (location.hash.slice(1) || 'today').split('/');
  const main = document.getElementById('main');
  const st = state();
  document.documentElement.dataset.theme = st.settings.theme;
  const view = route === 'summary' ? () => viewSummary(arg) : routes[route] || viewToday;
  const scroll = window.scrollY;
  main.innerHTML = view();
  document.querySelectorAll('nav.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.route === (route === 'workout' || route === 'summary' ? 'today' : route)));
  if (route === 'progress') afterProgress();
  if (route === 'settings') afterSettings();
  if (render.keepScroll) window.scrollTo(0, scroll);
  render.keepScroll = false;
  renderRest();
}

function rerender() { render.keepScroll = true; render(); }

// ---------- rest timer ----------

let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.value = 0.15;
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.35);
  } catch { /* audio unavailable */ }
}

function startRest(seconds) {
  ui.rest = { endsAt: Date.now() + seconds * 1000, total: seconds, done: false };
  // Unlock audio on iOS during a user gesture.
  if (state().settings.sound) { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* ignore */ } }
  renderRest();
}

function renderRest() {
  const bar = document.getElementById('rest');
  if (!ui.rest) { bar.hidden = true; return; }
  bar.hidden = false;
  const left = ui.rest.endsAt - Date.now();
  bar.querySelector('.rest-time').textContent = left > 0 ? mmss(left) : 'Rest done';
  bar.classList.toggle('finished', left <= 0);
  bar.querySelector('.rest-fill').style.width = `${Math.max(0, Math.min(100, (left / (ui.rest.total * 1000)) * 100))}%`;
}

setInterval(() => {
  if (ui.rest) {
    const left = ui.rest.endsAt - Date.now();
    if (left <= 0 && !ui.rest.done) {
      ui.rest.done = true;
      const s = state().settings;
      if (s.sound) beep();
      if (s.vibrate && navigator.vibrate) navigator.vibrate([200, 100, 200]);
      setTimeout(() => { if (ui.rest && ui.rest.done) { ui.rest = null; renderRest(); } }, 5000);
    }
    renderRest();
  }
  const el = document.getElementById('elapsed');
  const s = activeSession();
  if (el && s) el.textContent = mmss(activeMs(s));
  const h = document.getElementById('hold-time');
  if (h && ui.hold) h.textContent = `${Math.floor((Date.now() - ui.hold.startedAt) / 1000)} s`;
}, 250);

// ---------- actions ----------

function updateSession(fn) {
  store.update((st) => { const s = getSession(st, st.activeSessionId); if (s) fn(s, st); });
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function modal(title, bodyHtml, buttons) {
  const el = document.getElementById('modal');
  el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h3>${esc(title)}</h3><div class="sheet-body">${bodyHtml}</div>
    <div class="row gap wrap">${buttons.map((b, i) => `<button class="btn ${b.primary ? 'primary' : 'ghost'}" data-modal="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
  el.hidden = false;
  el.querySelectorAll('[data-modal]').forEach((btn) => btn.addEventListener('click', () => {
    const b = buttons[Number(btn.dataset.modal)];
    el.hidden = true; el.innerHTML = '';
    if (b.onClick) b.onClick();
  }));
}

// Every AI request shows exactly what will be sent and waits for confirmation.
function confirmAI(title, payload, run) {
  modal(title, `<p class="small">This will send the text below to Anthropic’s API using your key. Nothing else from your data is sent.</p><pre class="payload">${esc(payload)}</pre>`, [
    { label: 'Cancel' },
    { label: 'Send', primary: true, onClick: async () => {
      modal('Working…', '<p class="muted">Waiting for the AI coach…</p>', [{ label: 'Close' }]);
      try { await run(); } catch (e) { modal('AI coach', `<p class="warn-line">${esc(e.message || String(e))}</p>`, [{ label: 'Close' }]); }
    } },
  ]);
}

function recommendTargets(st, session) {
  for (const ex of session.exercises) {
    if (ex.slotId === 'mobility') continue;
    ex.target = recommend(ex.variationId, st.sessions.filter((x) => x.id !== session.id), { plannedSets: ex.plannedSets, today: session.date, dismissed: st.dismissed }).target;
  }
}

const actions = {
  'go-workout': () => { location.hash = '#workout'; },
  'go-today': () => { location.hash = '#today'; },
  start: (d) => {
    store.update((st) => { const s = startSession(st, d.type, today()); recommendTargets(st, s); });
    ui.open = null; ui.drafts = {}; ui.rest = null;
    location.hash = '#workout';
    window.scrollTo(0, 0);
  },
  pause: () => { updateSession((s, st) => pauseSession(st, s.id)); ui.rest = null; ui.hold = null; location.hash = '#today'; toast('Workout paused. Resume any time.'); },
  resume: () => { store.update((st) => resumeSession(st, st.activeSessionId)); rerender(); },
  'warmup-done': () => updateSession((s) => { s.warmupDone = true; }),
  'open-ex': (d) => { ui.open = ui.open === Number(d.i) ? -1 : Number(d.i); ui.substituteFor = null; render.keepScroll = true; render(); const el = document.getElementById(`ex-${d.i}`); if (el && ui.open === Number(d.i)) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
  step: (d) => {
    const draft = ui.drafts[d.i];
    draft[d.f] = Math.max(0, (Number(draft[d.f]) || 0) + Number(d.d));
    rerender();
  },
  effort: (d) => { ui.drafts[d.i].effort = Number(d.n); rerender(); },
  'log-set': (d) => {
    const i = Number(d.i);
    const draft = ui.drafts[i];
    let finishedExercise = false;
    updateSession((s) => {
      const ex = s.exercises[i];
      const v = getVariation(ex.variationId);
      const set = v.perSide ? { left: Number(draft.left) || 0, right: Number(draft.right) || 0 } : { value: Number(draft.value) || 0 };
      if (v.subjective) set.effort = draft.effort;
      ex.sets.push(set);
      finishedExercise = ex.sets.length === ex.plannedSets;
    });
    ui.hold = null;
    const st = state();
    if (st.settings.autoRest) startRest(st.settings.restSeconds);
    if (finishedExercise) toast('Exercise done. Rate reps in reserve and form below.');
  },
  'remove-set': (d) => updateSession((s) => { s.exercises[Number(d.i)].sets.splice(Number(d.j), 1); }),
  rir: (d) => updateSession((s) => { s.exercises[Number(d.i)].rir = Number(d.n); }),
  form: (d) => updateSession((s) => { s.exercises[Number(d.i)].form = d.k; }),
  pain: (d) => updateSession((s) => { const ex = s.exercises[Number(d.i)]; ex.pain = !ex.pain; }),
  info: (d) => { ui.info[d.v] = !ui.info[d.v]; rerender(); },
  'skip-ex': (d) => { updateSession((s) => { s.exercises[Number(d.i)].skipped = true; }); ui.open = null; rerender(); },
  unskip: (d) => updateSession((s) => { s.exercises[Number(d.i)].skipped = false; }),
  substitute: (d) => { ui.substituteFor = ui.substituteFor === Number(d.i) ? null : Number(d.i); rerender(); },
  'do-substitute': (d) => {
    const i = Number(d.i);
    store.update((st) => {
      const s = getSession(st, st.activeSessionId);
      const ex = s.exercises[i];
      if (!ex.substitutedFrom) ex.substitutedFrom = ex.variationId;
      ex.variationId = d.v;
      if (ex.substitutedFrom === d.v) ex.substitutedFrom = null;
      ex.sets = [];
      ex.target = recommend(d.v, st.sessions.filter((x) => x.id !== s.id), { plannedSets: ex.plannedSets, today: s.date }).target;
    });
    delete ui.drafts[i];
    ui.substituteFor = null;
    rerender();
  },
  hold: (d) => {
    const i = Number(d.i);
    if (ui.hold && ui.hold.idx === i) {
      const secs = Math.round((Date.now() - ui.hold.startedAt) / 1000);
      const draft = ui.drafts[i];
      draft.value = secs; draft.left = secs; draft.right = secs;
      ui.hold = null;
    } else {
      ui.hold = { idx: i, startedAt: Date.now() };
      ui.rest = null;
    }
    rerender();
  },
  'mob-set': (d) => updateSession((s) => {
    const ex = s.exercises[Number(d.i)];
    const j = Number(d.j);
    if (ex.sets[j]) ex.sets.splice(j, 1); else ex.sets.push({ value: ex.target });
  }),
  'mob-timer': (d) => startRest(Number(d.s)),
  finish: () => {
    const id = state().activeSessionId;
    store.update((st) => { finishSession(st, id); });
    ui.rest = null; ui.hold = null; ui.open = null; ui.drafts = {};
    location.hash = `#summary/${id}`;
    scheduleSync(1000);
    window.scrollTo(0, 0);
  },
  discard: () => modal('Discard this session?', '<p>The sets logged in this session will be deleted.</p>', [
    { label: 'Keep it' },
    { label: 'Discard', primary: true, onClick: () => { store.update((st) => discardSession(st, st.activeSessionId)); ui.rest = null; location.hash = '#today'; } },
  ]),
  'toggle-move': (d) => { ui.moveFor = ui.moveFor === d.date ? null : d.date; rerender(); },
  move: (d) => {
    try {
      store.update((st) => { st.schedule = moveWorkout(st.schedule, st.sessions, d.from, d.to, today()); });
      ui.moveFor = null;
      toast(`Moved to ${prettyDate(d.to)}`);
    } catch (e) { toast(e.message); }
  },
  'shift-week': (d) => {
    const { schedule, placed } = shiftWeek(state().schedule, state().sessions, d.date, today());
    store.update((st) => { st.schedule = schedule; });
    toast(`Week shifted: ${placed.map((p) => `${dayShort(p.to)} ${p.type}`).join(', ')}`);
  },
  'make-up': (d) => {
    const { schedule, backToBack } = makeUpToday(state().schedule, state().sessions, d.date, today());
    store.update((st) => { st.schedule = schedule; });
    toast(backToBack ? 'Moved to today. Heads up: that makes two strength days in a row.' : 'Moved to today.');
  },
  'skip-day': (d) => { store.update((st) => { st.schedule = skipWorkout(st.schedule, d.date); }); ui.moveFor = null; toast('Skipped. No catch-up needed.'); },
  'undo-override': (d) => {
    store.update((st) => {
      const o = st.schedule.overrides[d.date];
      st.schedule = clearOverride(st.schedule, d.date);
      if (o && o.movedFrom) st.schedule = clearOverride(st.schedule, o.movedFrom);
      if (o && o.note && o.note.startsWith('moved to ')) st.schedule = clearOverride(st.schedule, o.note.slice(9));
      if (o && (o.note === 'week shifted' || o.note === 'skipped (week shifted)' || o.movedFrom)) {
        for (const day of weekDates(d.date, firstDayOf(st.schedule))) {
          const x = st.schedule.overrides[day];
          if (x && (x.note === 'week shifted' || x.note === 'skipped (week shifted)' || x.movedFrom)) st.schedule = clearOverride(st.schedule, day);
        }
      }
    });
  },
  'accept-suggestion': (d) => { store.update((st) => setCurrentVariation(st, d.slot, d.to, d.kind, 'suggestion', today())); toast(`Switched to ${variationName(d.to)}`); },
  'reject-suggestion': (d) => store.update((st) => { st.dismissed.push(d.key); }),
  'set-variation': (d) => { store.update((st) => setCurrentVariation(st, d.slot, d.to, d.kind, 'manual', today())); },
  'hist-open': (d) => { ui.historyOpen = ui.historyOpen === d.id ? null : d.id; ui.confirmDelete = null; rerender(); },
  'ask-delete': (d) => { ui.confirmDelete = d.id; rerender(); },
  'delete-session': (d) => { store.update((st) => discardSession(st, d.id)); ui.confirmDelete = null; toast('Session deleted'); },
  reopen: (d) => {
    let ok = false;
    store.update((st) => { ok = reopenSession(st, d.id); });
    if (ok) { ui.open = null; ui.drafts = {}; location.hash = '#workout'; } else toast('Finish or pause-and-finish the current workout first.');
  },
  'chart-metric': (d) => { ui.chart.metric = d.k; rerender(); },
  'chart-range': (d) => { ui.chart.range = d.k; rerender(); },
  'add-goal': () => {
    const vid = document.getElementById('goal-variation').value;
    const target = Number(document.getElementById('goal-target').value);
    if (!target) { toast('Enter a target number'); return; }
    store.update((st) => { st.goals.push({ id: uid(), variationId: vid, target }); });
  },
  'remove-goal': (d) => store.update((st) => { st.goals = st.goals.filter((g) => g.id !== d.id); }),
  'add-test': () => {
    const vid = document.getElementById('test-variation').value;
    const value = Number(document.getElementById('test-value').value);
    const date = document.getElementById('test-date').value || today();
    if (!value) { toast('Enter your result'); return; }
    const v = getVariation(vid);
    store.update((st) => {
      st.sessions.push({ id: uid(), date, type: 'test', status: 'completed', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), pausedMs: 0,
        exercises: [{ slotId: v.slotId, variationId: vid, plannedSets: 1, sets: [v.perSide ? { left: value, right: value } : { value }], skipped: false, pain: false, notes: 'max test' }], notes: '' });
    });
    toast('Max test saved');
  },
  'quick-parse': () => { ui.quickText = document.getElementById('quick-text').value; ui.quickLog = parseLogText(ui.quickText); rerender(); },
  'quick-parse-ai': () => {
    ui.quickText = document.getElementById('quick-text').value;
    if (!ui.quickText.trim()) return;
    confirmAI('Read with AI', aiLogPayload(ui.quickText), async () => {
      ui.quickLog = await aiParseLog(state().settings, ui.quickText);
      document.getElementById('modal').hidden = true;
      rerender();
    });
  },
  'quick-cancel': () => { ui.quickLog = null; rerender(); },
  'quick-save': () => {
    const { entries } = ui.quickLog;
    store.update((st) => {
      st.sessions.push({ id: uid(), date: today(), type: 'log', status: 'completed', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), pausedMs: 0,
        exercises: entries.filter((e) => e.sets.length).map((e) => ({ slotId: getVariation(e.variationId).slotId, variationId: e.variationId, plannedSets: e.sets.length,
          target: null, sets: e.sets, rir: e.rir, form: null, pain: !!e.pain, notes: e.notes || '', skipped: false })), notes: ui.quickText });
    });
    ui.quickLog = null; ui.quickText = '';
    toast('Saved to history');
  },
  'ai-summary': () => {
    const from = addDays(today(), -28);
    confirmAI('AI weekly summary', aiSummaryPayload(state(), from), async () => {
      const text = await aiText(state().settings, aiSummaryPayload(state(), from));
      modal('AI summary', `<p class="pre">${esc(text)}</p>`, [{ label: 'Close' }]);
    });
  },
  'ai-adjust': () => {
    const from = addDays(today(), -28);
    confirmAI('AI suggestions', aiAdjustPayload(state(), from), async () => {
      const text = await aiText(state().settings, aiAdjustPayload(state(), from));
      modal('AI suggestions', `<p class="pre">${esc(text)}</p><p class="muted small">Suggestions only. The app's progression stays in your hands.</p>`, [{ label: 'Close' }]);
    });
  },
  'ai-explain': () => {
    const st = state();
    const vid = ui.chart.variationId;
    const r = recommend(vid, st.sessions, { today: today(), dismissed: st.dismissed });
    const payload = aiExplainPayload(st, vid, r.message, addDays(today(), -56));
    confirmAI('Explain exercise', payload, async () => {
      const text = await aiText(st.settings, payload);
      modal(getVariation(vid).name, `<p class="pre">${esc(text)}</p>`, [{ label: 'Close' }]);
    });
  },
  'sync-now': () => runSync({ manual: true }),
  'sync-forget': () => { store.update((st) => { st.sync = { token: '', gistId: '', lastSync: null }; }); syncState.error = null; toast('Sync turned off on this device'); },
  theme: (d) => store.update((st) => { st.settings.theme = d.k; }),
  'rest-default': (d) => store.update((st) => { st.settings.restSeconds = Number(d.n); }),
  'set-week': (d) => store.update((st) => { st.schedule.anchor = addDays(weekStart(today(), firstDayOf(st.schedule)), -7 * Number(d.k)); }),
  'set-first-day': (d) => store.update((st) => {
    const fd = Number(d.k);
    st.schedule.firstDay = fd;
    st.schedule.anchor = weekStart(today(), fd); // this week becomes Week 1
    for (const date of Object.keys(st.schedule.overrides)) if (date >= today()) delete st.schedule.overrides[date];
  }),
  'export-json': () => download(`lockin-backup-${today()}.json`, exportJSON(state()), 'application/json'),
  'export-csv': () => download(`lockin-sets-${today()}.csv`, exportCSV(state()), 'text/csv'),
  persist: async () => {
    if (navigator.storage && navigator.storage.persist) {
      const ok = await navigator.storage.persist();
      toast(ok ? 'Storage marked persistent' : 'The browser declined. Installing to the Home Screen helps.');
      rerender();
    } else toast('Not supported in this browser');
  },
  reset: () => { ui.confirmReset = true; rerender(); },
  'reset-cancel': () => { ui.confirmReset = false; rerender(); },
  'reset-confirm': () => { ui.confirmReset = false; store.replace(defaultState(today())); toast('All data deleted'); },
  'rest-minus': () => { if (ui.rest) { ui.rest.endsAt -= 15000; renderRest(); } },
  'rest-plus': () => { if (ui.rest) { ui.rest.endsAt += 15000; ui.rest.total += 15; ui.rest.done = false; renderRest(); } },
  'rest-skip': () => { ui.rest = null; renderRest(); },
};

const changes = {
  draft: (d, el) => { ui.drafts[d.i][d.f] = Number(el.value) || 0; },
  'ex-notes': (d, el) => updateSession((s) => { s.exercises[Number(d.i)].notes = el.value; }),
  'session-notes': (d, el) => updateSession((s) => { s.notes = el.value; }),
  'setting-bool': (d, el) => store.update((st) => {
    if (d.key === 'aiEnabled') st.settings.ai.enabled = el.checked;
    else st.settings[d.key] = el.checked;
  }),
  'rest-custom': (d, el) => store.update((st) => { st.settings.restSeconds = Math.max(10, Math.min(600, Number(el.value) || 90)); }),
  'sync-token': (d, el) => { store.update((st) => { st.sync.token = el.value.trim(); }); if (el.value.trim()) runSync({ manual: true }); },
  'ai-key': (d, el) => store.update((st) => { st.settings.ai.apiKey = el.value.trim(); }),
  'ai-model': (d, el) => store.update((st) => { st.settings.ai.model = el.value.trim() || 'claude-opus-5-5'; }),
  'chart-variation': (d, el) => { ui.chart.variationId = el.value; rerender(); },
  'quick-variation': (d, el) => {
    const e = ui.quickLog.entries[Number(d.i)];
    const v = getVariation(el.value);
    e.variationId = el.value;
    e.sets = e.sets.map((s) => (v.perSide ? { left: s.left ?? s.value, right: s.right ?? s.value } : { value: s.value ?? s.left }));
    rerender();
  },
  'import-file': async (d, el) => {
    const file = el.files && el.files[0];
    if (!file) return;
    const mode = document.getElementById('import-mode').value;
    try {
      const text = await file.text();
      const next = importBackup(state(), text, mode);
      store.replace(next);
      toast(mode === 'replace' ? 'Backup restored' : 'Backup merged');
    } catch (e) { toast(e.message); }
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el.dataset, el); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  const fn = changes[el.dataset.change];
  if (fn) fn(el.dataset, el);
});
// Keep the stepper draft in sync while typing, so "Log set" uses the typed number.
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-change="draft"]');
  if (el) changes.draft(el.dataset, el);
  if (e.target.id === 'quick-text') ui.quickText = e.target.value;
});

store.subscribe(() => { rerender(); if (!applyingSync) scheduleSync(); });
window.addEventListener('hashchange', () => { ui.moveFor = null; render(); window.scrollTo(0, 0); });
window.addEventListener('resize', () => { if (location.hash.startsWith('#progress')) afterProgress(); });
// Refresh when the app comes back to the foreground (date may have changed, timers resynced).
document.addEventListener('visibilitychange', () => { if (!document.hidden) { rerender(); runSync(); } });

render();
runSync();

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !params.has('nosw')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Expose for debugging and tests.
window.__lockin = { store, ui };
