// Coach: a free, offline natural-language log parser, plus an optional AI coach that runs
// only when the user enables it, enters their own API key, and confirms each request.

import { allVariations, getVariation, MOBILITY } from './data.js';

// ---------- offline parser ----------

const EXTRA_ALIASES = {
  'pushup': ['push-ups', 'push ups', 'pushups', 'push-up', 'push up', 'press-ups', 'press ups'],
  'incline-pushup': ['incline push-ups', 'incline pushups', 'incline push ups'],
  'paused-pushup': ['paused push-ups', 'paused pushups', 'pause push-ups'],
  'close-pushup': ['close-grip push-ups', 'close grip push-ups', 'close grip pushups', 'close-grip pushups', 'close pushups'],
  'diamond-pushup': ['diamond push-ups', 'diamond pushups', 'diamonds'],
  'pullup': ['pull-ups', 'pull ups', 'pullups', 'pull-up', 'pull up'],
  'chinup': ['chin-ups', 'chin ups', 'chinups', 'chin-up', 'chin up'],
  'pike': ['pike push-ups', 'pike pushups', 'pike push ups', 'pikes'],
  'wide-squat': ['squats', 'squat', 'wide squats', 'wide-stance squats'],
  'reverse-lunge': ['lunges', 'reverse lunges', 'lunge'],
  'self-resisted-curl': ['curls', 'bicep curls', 'self-resisted curls', 'self resisted curls'],
  'prone-w-raise': ['w raises', 'w-raises', 'prone w raises'],
  'reverse-snow-angel': ['snow angels', 'reverse snow angels'],
  'glute-bridge': ['bridges', 'glute bridges', 'glute bridge'],
  'heel-dig-bridge': ['heel-dig bridges', 'heel dig bridges'],
  'dead-bug-heel-tap': ['heel taps', 'dead bug heel taps'],
  'dead-bug': ['dead bugs', 'dead bug'],
  'crunch': ['crunches', 'crunch'],
  'reverse-crunch': ['reverse crunches'],
  'plank': ['plank', 'planks'],
  'side-plank': ['side plank', 'side planks'],
  'calf-raise': ['calf raises', 'calf raise', 'calves'],
};

function aliasTable() {
  const rows = [];
  for (const v of allVariations()) {
    rows.push([v.name.toLowerCase().replace(/\s*\(.*?\)/g, ''), v.id]);
    for (const a of EXTRA_ALIASES[v.id] || []) rows.push([a, v.id]);
  }
  return rows.sort((a, b) => b[0].length - a[0].length); // longest match wins
}

const ORDINALS = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, last: -1, final: -1 };
const PAIN_RE = /\b(pain|painful|hurt|hurts|hurting|twinge|ache|aching|sharp)\b/i;

function guessRir(text) {
  const t = text.toLowerCase();
  if (/\b(failure|failed|couldn'?t|could not|max(ed)?|all out)\b/.test(t)) return 0;
  if (/\b(hard|tough|difficult|struggle|struggled|grind)\b/.test(t)) return 1;
  if (/\b(easy|easily|comfortable|smooth)\b/.test(t)) return 3;
  return null;
}

/**
 * Parse text like "Did 12, 11 and 9 push-ups today. Third set was hard."
 * Returns { entries: [{variationId, sets, rir, pain, notes}], unmatched: string[] }.
 */
export function parseLogText(text) {
  const aliases = aliasTable();
  const entries = [];
  const unmatched = [];
  const sentences = text.split(/(?<=[.;!?\n])\s*/).map((s) => s.trim()).filter(Boolean);
  let lastEntry = null;
  for (const sentence of sentences) {
    const lower = sentence.toLowerCase();
    const hit = aliases.find(([a]) => new RegExp(`(^|[^a-z])${a.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}([^a-z]|$)`).test(lower));
    if (hit) {
      const v = getVariation(hit[1]);
      let sets = [];
      const sxr = lower.match(/(\d+)\s*(?:x|×|sets? of)\s*(\d+)/);
      if (sxr) {
        sets = Array.from({ length: Number(sxr[1]) }, () => Number(sxr[2]));
      } else {
        sets = (lower.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0 && n < 1000);
        if (v.unit === 'seconds' && /\bmin(ute)?s?\b/.test(lower)) sets = sets.map((n) => n * 60);
      }
      const entry = {
        variationId: v.id,
        sets: sets.map((n) => (v.perSide ? { left: n, right: n } : { value: n })),
        rir: guessRir(lower),
        pain: PAIN_RE.test(lower),
        notes: '',
      };
      entries.push(entry);
      lastEntry = entry;
    } else if (lastEntry) {
      // Follow-up sentence about the previous exercise ("Third set was hard.")
      const ord = Object.keys(ORDINALS).find((o) => lower.includes(o + ' set'));
      const rir = guessRir(lower);
      if (rir != null && (ord || lastEntry.rir == null)) lastEntry.rir = rir;
      if (PAIN_RE.test(lower)) lastEntry.pain = true;
      lastEntry.notes = [lastEntry.notes, sentence].filter(Boolean).join(' ');
    } else {
      unmatched.push(sentence);
    }
  }
  return { entries, unmatched };
}

// ---------- optional AI coach (Anthropic Claude) ----------

// Pinned SDK, loaded from a CDN only when an AI action actually runs, so the core app has
// no dependencies. Self-hosters can vendor this file instead.
const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@1.23.0';

const SYSTEM = `You are a calisthenics coach inside a home-workout tracking app.
Rules:
- Base every statement on the logged data you are given. If data is missing, say so.
- Never diagnose injuries or medical conditions. If pain is reported or persistent, advise stopping that exercise and getting assessed by a physiotherapist or doctor.
- Never encourage training through pain, daily maximal efforts, calorie restriction or weight-loss goals.
- Keep progressions gradual: leave 1-3 reps in reserve, increase reps or seconds in small steps, and only suggest a harder variation after clean sessions at the top of the range.
- Missed workouts are normal; never frame them as failure.
- Be concise and practical. Use plain sentences, no tables.`;

async function client(apiKey) {
  const mod = await import(/* @vite-ignore */ SDK_URL);
  const Anthropic = mod.default || mod.Anthropic;
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

function textOf(response) {
  if (response.stop_reason === 'refusal') throw new Error('The AI declined this request.');
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}

async function ask(settings, userContent, { json = null, maxTokens = 4000 } = {}) {
  if (!settings.ai || !settings.ai.enabled) throw new Error('The AI coach is turned off in Settings.');
  if (!settings.ai.apiKey) throw new Error('Add your Anthropic API key in Settings first.');
  const c = await client(settings.ai.apiKey);
  const params = {
    model: settings.ai.model || 'claude-opus-5-5',
    max_tokens: maxTokens,
    system: SYSTEM,
    messages: [{ role: 'user', content: userContent }],
    output_config: { effort: 'low', ...(json ? { format: { type: 'json_schema', schema: json } } : {}) },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  const res = await c.beta.messages.create(params);
  return textOf(res);
}

const LOG_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['entries'],
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['variationId', 'sets', 'rir', 'pain', 'notes'],
        properties: {
          variationId: { type: 'string' },
          sets: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['value', 'left', 'right'],
            properties: { value: { type: ['number', 'null'] }, left: { type: ['number', 'null'] }, right: { type: ['number', 'null'] } } } },
          rir: { type: ['integer', 'null'] },
          pain: { type: 'boolean' },
          notes: { type: 'string' },
        },
      },
    },
  },
};

export function exerciseCatalogue() {
  return allVariations().map((v) => `${v.id}: ${v.name} (${v.unit}${v.perSide ? ', per side' : ''})`).join('\n');
}

// What will be sent, so the user can review it before confirming.
export function aiLogPayload(text) {
  return `Convert this workout note into structured log entries. Use only these exercise ids:\n${exerciseCatalogue()}\n\nFor per-side exercises fill left/right and set value null; otherwise fill value and set left/right null. rir = reps in reserve (0 = failure, 1 = hard, 3 = easy), null if unknown. pain = true only if pain is mentioned.\n\nNote: """${text}"""`;
}

export async function aiParseLog(settings, text) {
  const out = JSON.parse(await ask(settings, aiLogPayload(text), { json: LOG_SCHEMA }));
  const entries = (out.entries || []).filter((e) => getVariation(e.variationId)).map((e) => {
    const v = getVariation(e.variationId);
    return { ...e, sets: e.sets.map((s) => (v.perSide ? { left: s.left ?? s.value, right: s.right ?? s.value } : { value: s.value ?? s.left })) };
  });
  return { entries, unmatched: [] };
}

// Compact, human-readable training log for summaries and suggestions.
export function compactLog(state, fromDate) {
  const lines = [];
  for (const s of state.sessions.filter((x) => x.status === 'completed' && x.date >= fromDate).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const parts = [];
    for (const ex of s.exercises) {
      const name = getVariation(ex.variationId)?.name || MOBILITY.find((m) => m.id === ex.variationId)?.name || ex.variationId;
      if (ex.skipped) { parts.push(`${name}: skipped`); continue; }
      if (!ex.sets.length) continue;
      const sets = ex.sets.map((x) => (x.left != null ? `${x.left}L/${x.right}R` : x.value) + (x.effort ? ` @effort ${x.effort}` : '')).join(', ');
      const extra = [ex.target ? `target ${ex.target}` : '', ex.rir != null ? `RIR ${ex.rir}` : '', ex.form ? `form ${ex.form}` : '', ex.pain ? 'PAIN reported' : '', ex.notes ? `note: ${ex.notes}` : ''].filter(Boolean).join('; ');
      parts.push(`${name}: ${sets}${extra ? ` (${extra})` : ''}`);
    }
    lines.push(`${s.date} ${s.type}: ${parts.join(' | ') || 'no sets logged'}`);
  }
  return lines.join('\n') || 'No completed sessions in this period.';
}

export function aiSummaryPayload(state, fromDate) {
  return `Summarise this person's training since ${fromDate} in under 150 words: consistency, notable progress, and one or two things to focus on next week.\n\n${compactLog(state, fromDate)}`;
}

export function aiAdjustPayload(state, fromDate) {
  return `Based only on this log, suggest up to three small, safe adjustments for the next two weeks (e.g. hold a target, try an easier variation, extra rest). Respect any pain notes.\n\n${compactLog(state, fromDate)}`;
}

export function aiExplainPayload(state, variationId, recommendationText, fromDate) {
  const v = getVariation(variationId);
  return `Explain how to perform "${v.name}" safely (setup, key cues, common mistakes) and explain this app's current recommendation for it: "${recommendationText}". Keep it under 180 words.\n\nRecent log for context:\n${compactLog({ sessions: state.sessions.map((s) => ({ ...s, exercises: s.exercises.filter((e) => e.variationId === variationId) })) }, fromDate)}`;
}

export function aiText(settings, payload) {
  return ask(settings, payload);
}
