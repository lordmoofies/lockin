# lockin

A personal, local-first training and progress-tracking app (bodyweight for now). It runs in any modern browser
(iPhone Safari, macOS, Windows), installs to the Home Screen as an app, works offline, and keeps all
data on your device. No account, no server-side database, no paid API needed.

## What it does

- **Today**: today's scheduled workout with targets, a big *Start workout* button, this week's completion,
  next workout and recovery days, progression suggestions, recent records, and a quick natural-language log.
- **Workout runner**: exercises in order, warm-up first, one-tap set logging with large steppers,
  left/right entry for unilateral work, a hold timer for timed exercises, previous-session results,
  configurable rest timer (auto-starts, ±15 s, beep/vibrate), skip and substitute, reps-in-reserve,
  form quality, pain flag and notes, pause/resume (survives closing the app).
- **Programme**: two-week A/B rotation. Default: Week 1 Sun A, Tue B, Thu A; Week 2 Sun B, Tue A, Thu B;
  Mon/Fri mobility; Wed/Sat recovery. Switch to Mon/Wed/Fri training in Settings → Schedule.
  next 14 days with *Move* and *Undo*, current variation per exercise with
  manual easier/harder, mobility routine and warm-up.
- **Rescheduling**: a workout can only move to a day with no strength session on either side.
  A missed session can be done today by shifting the rest of the week (e.g. missed Monday becomes
  Tue A, Thu B, Sat A); anything that would cause back-to-back days is dropped, never doubled up.
- **History**: every session, expandable, editable (reopen) and deletable.
- **Progress**: interactive line charts per exercise variation (best set, total reps, each set) with
  4W/12W/6M/All ranges, workouts per week, personal records, user-defined goals, occasional max tests,
  progression history and a weekly summary.
- **Settings**: light/dark/system theme, pull-up bar, rest timer, cycle week, JSON/CSV export,
  JSON import (merge or replace), persistent-storage request, optional AI coach, reset.

## Progression engine (deterministic, no AI)

Implemented in `app/js/progression.js` and covered by tests.

- New exercise: start at the bottom of the target range, leave 1–3 reps in reserve.
- All planned sets reached the target, form not breaking down, no pain, at least 1 rep in reserve:
  next target goes up by 1 rep (5 s for holds), or up to what every set already reached, capped at the top of the range.
- Otherwise the target holds. A max-effort last set (0 in reserve) holds the target.
- Two consecutive sessions with every planned set at the top of the range, clean form and no pain:
  the next variation is *suggested*. You accept (*Switch*) or reject (*Not now*).
- Pain reported: no progression for that exercise, an easier variation is offered, and the app suggests
  professional assessment if pain persists.
- Missed workouts are never penalised. After 3+ weeks away the first target eases back in.
- Every variation is tracked separately so history stays comparable.
- Self-resisted curls track perceived effort (1–10, aim 7–8); reps are not treated as a strength measure.
- Max tests count for records and goals, not for workout targets.

Paths: push-ups (regular → paused → assisted archer), triceps (close-grip → diamond → slow diamond),
shoulders (beginner pike → pike → deeper pike), squats (wide-stance → paused → split squat), glutes
(bridge → single-leg → paused single-leg), abs (crunch → reverse crunch → bent-knee leg raise), core (heel
taps → dead bug → tuck hollow hold), planks (regular → longer hold → long-lever), calves (bilateral → paused
→ single-leg), plus pull-ups and chin-ups. Each path also has one easier fallback where it makes sense.

Edit `app/js/data.js` to change exercises, ranges, cues or workouts.

## Pull-up bar

Turn on *Settings → Equipment → I have a pull-up bar*. Workout A gains pull-ups 3 × 5–7, Workout B gains
chin-ups 3 × 5–7, and curls drop to 2 sets. Nothing in your history changes; turning it off just hides them.

## Run it

### Locally (no install beyond Node, or any static server)

```bash
node scripts/serve.mjs          # http://localhost:8080
# or: python3 -m http.server 8080 --directory app
```

### Docker (self-hosting)

```bash
docker compose up -d --build    # http://<host>:8080
```

The image is `nginx:alpine` plus the static files (about 50 KB of app code). To update, pull the new files
and run the same command. Data lives in each browser, so rebuilding the container never touches it.

### On your iPhone

1. Serve the app somewhere your phone can reach (Docker on a home machine, or any static host).
2. Open it in Safari, tap **Share → Add to Home Screen**. It then opens full-screen like an app.
3. For offline use and the most durable storage, serve it over **HTTPS**. Easy options:
   - **Tailscale**: `tailscale serve --bg 8080` on the Docker host gives a private HTTPS URL on your devices.
   - **Caddy** or another reverse proxy with a certificate in front of the container.
   - **Static hosting** such as GitHub Pages, Cloudflare Pages or Netlify: upload the `app/` folder.
     Data still stays on your device; the host only serves the files.

### macOS / Windows

Open the same URL in Safari, Chrome or Edge. Chrome/Edge offer *Install app*; Safari on macOS offers
*File → Add to Dock*.

## Your data

- Stored in the browser's `localStorage` on each device (key `lockin.state`). Devices do not sync automatically.
- **Export JSON** regularly (Settings → Data & backup). Import it on another device with *Merge* (adds what
  is missing) or *Replace*. **Export CSV** gives one row per set for spreadsheets.
- On iPhone, Safari can clear storage for sites that are not added to the Home Screen and go unused for
  weeks. Add it to the Home Screen and keep backups.
- The AI API key is never included in backups.

## Sync between devices

Settings → *Sync between devices*. Create a GitHub token with only the **gist** permission
([direct link](https://github.com/settings/tokens/new?scopes=gist&description=lockin%20sync)) and paste it on
each device. The first device creates a secret gist (`lockin-sync.json`); the others find it automatically.
Sync runs when the app opens, when it comes back on screen, shortly after changes and right after a workout.
Edits and deletions merge item by item (newest wins), settings come from whichever device changed them last,
and the token and AI key never leave the device. A secret gist is unlisted rather than encrypted: only someone
with its exact URL can read it.

## Optional AI coach

Off by default. Enable it in Settings and paste an Anthropic API key (stored only in that browser).
It then offers: *Read it with AI* (turns a free-text log into structured sets), *AI summary*,
*AI suggestions* and *Explain this exercise*. Every request opens a sheet showing exactly the text that
will be sent; nothing is sent until you press *Send*. The coach is instructed to base answers on your
logged data, respect pain and recovery, never diagnose, and never set weight-loss goals. Logs parsed by
AI are shown for confirmation before anything is saved.

Without AI, the free built-in parser already handles text like
"Did 12, 11 and 9 push-ups today. Third set was hard.", "3x10 diamond push-ups" or "Plank 40, 35 seconds".

The Anthropic SDK is loaded from a CDN (`esm.sh`, pinned version) only when an AI button is used, so the
core app has no third-party code. Model defaults to `claude-opus-5-5` and can be changed in Settings.

## Architecture

- Static PWA: `index.html`, one stylesheet, ES modules, a service worker. No framework, no build step,
  no runtime dependencies.
- `app/js/data.js` exercise library, paths, workouts, mobility, warm-up
- `app/js/schedule.js` rotation, moves, skips, week shift
- `app/js/progression.js` progression rules and records
- `app/js/store.js` state, persistence, session lifecycle
- `app/js/backup.js` JSON/CSV export and import
- `app/js/stats.js` analytics
- `app/js/charts.js` SVG line/bar charts with tap tooltips
- `app/js/coach.js` offline parser and optional AI coach
- `app/js/app.js` the five views and the workout runner

The logic modules are pure and run in Node, which keeps them easy to test and extend.

## Tests

```bash
npm install            # only needed for the browser tests (puppeteer-core)
npm test               # unit tests: schedule, progression, equipment, persistence, backup, parser, stats
npm run test:e2e       # headless Chrome: logging, pause/reload/resume, history, bar setting,
                       # week shift, quick log, charts, import/export, dark theme, mobile layout
```

The browser tests need Chrome or Chromium (`CHROME_PATH=/path/to/chrome` if not at `/usr/bin/google-chrome`).
Append `?today=YYYY-MM-DD` to the URL to preview any day of the schedule.

## Safety

The app includes a warm-up before every workout, never progresses through reported pain, does not
encourage daily max efforts, keeps progression gradual, sets no calorie or weight-loss goals, and
suggests a physiotherapist or doctor for persistent pain. It is a training log, not medical advice.
