// Device sync through a secret GitHub gist. The user provides a GitHub token with only the
// "gist" scope; it stays on the device. Each device merges its data with the gist and writes back.

import { migrate } from './store.js';

export const GIST_FILE = 'lockin-sync.json';
const GIST_DESCRIPTION = 'lockin sync data';
const API = 'https://api.github.com';

const time = (x) => (x ? Date.parse(x) || 0 : 0);

function unionById(a = [], b = [], deleted = {}) {
  const map = new Map();
  for (const item of [...a, ...b]) {
    if (!item || !item.id || deleted[item.id]) continue;
    const cur = map.get(item.id);
    if (!cur || time(item.updatedAt) > time(cur.updatedAt)) map.set(item.id, item);
  }
  return [...map.values()];
}

// Merge two states. Lists merge item by item (newest edit wins, deletions stick);
// settings/schedule come from whichever device changed them last. Device-only fields stay local.
export function mergeStates(local, remoteRaw) {
  const remote = migrate(remoteRaw);
  const deleted = { ...remote.deleted, ...local.deleted };
  for (const [id, t] of Object.entries(remote.deleted)) if (time(t) > time(deleted[id])) deleted[id] = t;
  const out = structuredClone(local);
  out.deleted = deleted;
  out.sessions = unionById(local.sessions, remote.sessions, deleted).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  out.goals = unionById(local.goals, remote.goals, deleted);
  out.progressionEvents = unionById(local.progressionEvents, remote.progressionEvents, deleted)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  out.dismissed = [...new Set([...(local.dismissed || []), ...(remote.dismissed || [])])];
  if (time(remote.prefsUpdatedAt) > time(local.prefsUpdatedAt)) {
    const ai = local.settings.ai; // the AI key never syncs
    out.settings = { ...remote.settings, ai: { ...remote.settings.ai, apiKey: ai.apiKey } };
    out.schedule = remote.schedule;
    out.currentVariations = remote.currentVariations;
    out.startDate = remote.startDate;
    out.prefsUpdatedAt = remote.prefsUpdatedAt;
  }
  if (out.activeSessionId && !out.sessions.find((s) => s.id === out.activeSessionId)) out.activeSessionId = null;
  return out;
}

// What goes into the gist: everything except secrets and device-only state.
export function syncPayload(state) {
  const copy = structuredClone(state);
  delete copy.sync;
  copy.activeSessionId = null;
  if (copy.settings && copy.settings.ai) copy.settings.ai.apiKey = '';
  return JSON.stringify({ app: 'lockin', syncedAt: new Date().toISOString(), state: copy });
}

async function gh(token, path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(options.headers || {}) },
  });
  if (res.status === 401) throw new Error('GitHub rejected the token. Check it has the "gist" permission and has not expired.');
  if (!res.ok) throw new Error(`GitHub error ${res.status}`);
  return res.json();
}

async function findGist(token) {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(token, `/gists?per_page=100&page=${page}`);
    const hit = list.find((g) => g.files && g.files[GIST_FILE]);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  return null;
}

async function readGist(token, id) {
  const g = await gh(token, `/gists/${id}`);
  const f = g.files && g.files[GIST_FILE];
  if (!f) return null;
  let text = f.content;
  if (f.truncated && f.raw_url) text = await (await fetch(f.raw_url)).text();
  const data = JSON.parse(text);
  return data.state || data;
}

/**
 * Sync once. Returns {state, gistId, created}. The caller saves `state`.
 */
export async function syncNow(state) {
  const token = state.sync && state.sync.token;
  if (!token) throw new Error('Add a GitHub token first.');
  let gistId = state.sync.gistId || (await findGist(token));
  let merged = state;
  let created = false;
  if (gistId) {
    const remote = await readGist(token, gistId); // never overwrite the gist if it cannot be read
    if (remote) merged = mergeStates(state, remote);
    await gh(token, `/gists/${gistId}`, { method: 'PATCH', body: JSON.stringify({ files: { [GIST_FILE]: { content: syncPayload(merged) } } }) });
  } else {
    const g = await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: GIST_DESCRIPTION, public: false, files: { [GIST_FILE]: { content: syncPayload(merged) } } }) });
    gistId = g.id;
    created = true;
  }
  return { state: merged, gistId, created };
}
