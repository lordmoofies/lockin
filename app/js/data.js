// Exercise library, progression paths, workouts and routines.
// Pure data: no DOM access, importable from Node tests.

// Each "slot" is a place in a workout that follows one progression path.
// Variations are ordered easiest -> hardest. `start` is the index a new user begins at;
// anything before `start` is an "easier" fallback. Every variation is tracked separately
// in history, so results stay comparable.
//
// unit: 'reps' | 'seconds'. perSide: log left and right separately.
// subjective: reps are not an objective measure (self-resisted curls), so effort is logged.

export const PATHS = {
  pullup: {
    name: 'Pull-ups',
    requires: 'pullupBar',
    start: 1,
    variations: [
      { id: 'negative-pullup', name: 'Negative pull-up (5 s lower)', unit: 'reps', min: 3, max: 5,
        cues: ['Jump or step to the top', 'Lower for a slow 5 count', 'Full hang at the bottom'] },
      { id: 'pullup', name: 'Pull-up', unit: 'reps', min: 5, max: 7,
        cues: ['Overhand grip, slightly wider than shoulders', 'Start from a dead hang, shoulders set', 'Chin over the bar, lower under control', 'Stop when your form starts to slip'] },
      { id: 'paused-pullup', name: 'Pull-up, 2 s pause at top', unit: 'reps', min: 5, max: 7,
        cues: ['Hold chin over bar for 2 s', 'Lower for 3 s'] },
      { id: 'archer-pullup', name: 'Archer pull-up', unit: 'reps', perSide: true, min: 3, max: 5,
        cues: ['Wide grip, pull towards one hand', 'Other arm straightens and assists', 'Alternate sides each set or log each side'] },
    ],
  },
  chinup: {
    name: 'Chin-ups',
    requires: 'pullupBar',
    start: 1,
    variations: [
      { id: 'negative-chinup', name: 'Negative chin-up (5 s lower)', unit: 'reps', min: 3, max: 5,
        cues: ['Underhand grip', 'Lower for a slow 5 count'] },
      { id: 'chinup', name: 'Chin-up', unit: 'reps', min: 5, max: 7,
        cues: ['Underhand, shoulder-width grip', 'Drive elbows down to your ribs', 'Full hang at the bottom: biceps work through full range'] },
      { id: 'paused-chinup', name: 'Chin-up, 2 s pause at top', unit: 'reps', min: 5, max: 7,
        cues: ['Squeeze at the top for 2 s', 'Lower for 3 s'] },
      { id: 'close-chinup', name: 'Close-grip chin-up, slow lower', unit: 'reps', min: 5, max: 7,
        cues: ['Hands close together', '4 s lowering phase'] },
    ],
  },
  push: {
    name: 'Push-ups',
    start: 1,
    variations: [
      { id: 'incline-pushup', name: 'Incline push-up', unit: 'reps', min: 8, max: 12,
        cues: ['Hands on a sturdy table or step', 'Straight line from head to heels'] },
      { id: 'pushup', name: 'Push-up', unit: 'reps', min: 8, max: 12,
        cues: ['Hands just outside shoulders', 'Squeeze glutes, ribs down', 'Chest to a fist height from the floor', 'Elbows about 45° from your body'] },
      { id: 'paused-pushup', name: 'Paused push-up (2 s bottom)', unit: 'reps', min: 6, max: 10,
        cues: ['Hold 2 s just above the floor', 'Stay tight, no sagging hips'] },
      { id: 'assisted-archer-pushup', name: 'Assisted archer push-up', unit: 'reps', perSide: true, min: 5, max: 8,
        cues: ['Wide hands, shift weight to one side', 'Other arm stays mostly straight and helps', 'Reps per side'] },
    ],
  },
  triceps: {
    name: 'Triceps push-ups',
    start: 1,
    variations: [
      { id: 'incline-close-pushup', name: 'Incline close-grip push-up', unit: 'reps', min: 6, max: 10,
        cues: ['Hands under shoulders on a raised surface', 'Elbows brush your sides'] },
      { id: 'close-pushup', name: 'Close-grip push-up', unit: 'reps', min: 6, max: 10,
        cues: ['Hands under shoulders', 'Elbows stay close to your ribs', 'Lock out fully at the top'] },
      { id: 'diamond-pushup', name: 'Diamond push-up', unit: 'reps', min: 6, max: 10,
        cues: ['Thumbs and index fingers form a diamond under your chest', 'Elbows track back, not out'] },
      { id: 'slow-diamond-pushup', name: 'Slow diamond push-up (3 s down)', unit: 'reps', min: 5, max: 8,
        cues: ['3 s lowering, 1 s up'] },
    ],
  },
  pike: {
    name: 'Pike push-ups',
    start: 0,
    variations: [
      { id: 'beginner-pike', name: 'Beginner pike push-up', unit: 'reps', min: 5, max: 8,
        cues: ['Feet closer to hands than a push-up, hips up', 'Lower the top of your head towards the floor', 'Bend knees if hamstrings are tight'] },
      { id: 'pike', name: 'Pike push-up', unit: 'reps', min: 5, max: 8,
        cues: ['Walk feet in until hips are high, legs straight', 'Head lands in front of your hands (tripod)'] },
      { id: 'deep-pike', name: 'Deeper pike push-up (feet raised)', unit: 'reps', min: 5, max: 8,
        cues: ['Feet on a low step or chair', 'More bodyweight over the shoulders'] },
    ],
  },
  squat: {
    name: 'Squats',
    start: 0,
    variations: [
      { id: 'wide-squat', name: 'Wide-stance squat', unit: 'reps', min: 8, max: 15,
        cues: ['Wider than shoulders, toes turned out naturally', 'Heels on a thin book or plate if your ankles are tight', 'Knees follow the toes', 'Brace before each rep, keep ribs stacked over pelvis', 'Stop just above the point where your pelvis tucks under or your back rounds', 'Depth will improve with the mobility work; do not chase it'] },
      { id: 'paused-wide-squat', name: 'Paused wide-stance squat (2 s)', unit: 'reps', min: 8, max: 12,
        cues: ['Pause 2 s at the bottom', 'Stay braced through the pause'] },
      { id: 'split-squat', name: 'Split squat', unit: 'reps', perSide: true, min: 8, max: 12,
        cues: ['Long stance, back heel up', 'Torso tall, front foot flat', 'Hold a wall for balance if needed', 'Stop if your lower back complains'] },
    ],
  },
  lunge: {
    name: 'Reverse lunges',
    start: 0,
    variations: [
      { id: 'reverse-lunge', name: 'Reverse lunge', unit: 'reps', perSide: true, min: 8, max: 10,
        cues: ['Step back, lower the back knee gently', 'Keep pelvis level and ribs down', 'Push through the front heel'] },
    ],
  },
  curl: {
    name: 'Self-resisted curls',
    start: 0,
    variations: [
      { id: 'self-resisted-curl', name: 'Self-resisted bicep curl', unit: 'reps', perSide: true, subjective: true, min: 10, max: 10,
        cues: ['Press down with the other hand while curling', 'Slow on the way down too', 'Rate effort 1–10: aim for 7–8'] },
    ],
  },
  wraise: {
    name: 'Prone W raises',
    start: 0,
    variations: [
      { id: 'prone-w-raise', name: 'Prone W raise', unit: 'reps', min: 12, max: 15,
        cues: ['Lie face down, arms in a W', 'Squeeze shoulder blades down and back', 'Lift hands and elbows slightly, hold 1 s'] },
    ],
  },
  snowangel: {
    name: 'Reverse snow angels',
    start: 0,
    variations: [
      { id: 'reverse-snow-angel', name: 'Reverse snow angel', unit: 'reps', min: 12, max: 15,
        cues: ['Face down, arms hovering', 'Sweep from hips to overhead and back', 'Keep neck long'] },
    ],
  },
  glute: {
    name: 'Glute bridges',
    start: 0,
    variations: [
      { id: 'glute-bridge', name: 'Glute bridge', unit: 'reps', min: 12, max: 15,
        cues: ['Tilt pelvis back slightly before lifting', 'Squeeze glutes, do not arch the low back', 'Pause 1 s at the top'] },
      { id: 'single-leg-bridge', name: 'Single-leg glute bridge', unit: 'reps', perSide: true, min: 8, max: 12,
        cues: ['Keep hips level', 'Drive through the heel'] },
      { id: 'paused-single-leg-bridge', name: 'Paused single-leg bridge (2 s)', unit: 'reps', perSide: true, min: 8, max: 12,
        cues: ['Hold 2 s at the top, hips level'] },
    ],
  },
  heeldig: {
    name: 'Heel-dig bridges',
    start: 0,
    variations: [
      { id: 'heel-dig-bridge', name: 'Heel-dig bridge', unit: 'reps', min: 12, max: 15,
        cues: ['Toes up, dig heels into the floor', 'Feel the hamstrings', 'Ribs down, pelvis tucked slightly'] },
    ],
  },
  core: {
    name: 'Core (anti-extension)',
    start: 0,
    variations: [
      { id: 'dead-bug-heel-tap', name: 'Dead bug heel taps', unit: 'reps', perSide: true, min: 8, max: 12,
        cues: ['Press low back gently into the floor', 'Knees at 90°, lower one heel to tap', 'Exhale as the heel goes down'] },
      { id: 'dead-bug', name: 'Dead bug', unit: 'reps', perSide: true, min: 6, max: 10,
        cues: ['Opposite arm and leg extend', 'Low back stays in contact with the floor'] },
      { id: 'tuck-hollow-hold', name: 'Tuck hollow hold', unit: 'seconds', min: 15, max: 30,
        cues: ['Low back pressed down, knees tucked', 'Shoulders off the floor'] },
    ],
  },
  abs: {
    name: 'Abs (flexion)',
    start: 0,
    variations: [
      { id: 'crunch', name: 'Crunch', unit: 'reps', min: 10, max: 15,
        cues: ['Curl ribs towards pelvis', 'Hands lightly by your ears, do not pull the neck', 'Exhale on the way up'] },
      { id: 'reverse-crunch', name: 'Reverse crunch', unit: 'reps', min: 8, max: 15,
        cues: ['Curl hips off the floor towards your ribs', 'Lower slowly, no swinging'] },
      { id: 'bent-knee-leg-raise', name: 'Bent-knee leg raise', unit: 'reps', min: 8, max: 12,
        cues: ['Low back stays down', 'Lower only as far as you can keep it there'] },
    ],
  },
  plank: {
    name: 'Planks',
    start: 1,
    variations: [
      { id: 'knee-plank', name: 'Knee plank', unit: 'seconds', min: 20, max: 40,
        cues: ['Forearms down, straight line from head to knees'] },
      { id: 'plank', name: 'Plank', unit: 'seconds', min: 30, max: 45,
        cues: ['Elbows under shoulders', 'Squeeze glutes, tuck pelvis slightly', 'Breathe; stop when hips sag'] },
      { id: 'plank-long', name: 'Plank, longer hold', unit: 'seconds', min: 45, max: 60,
        cues: ['Same position, longer hold'] },
      { id: 'long-lever-plank', name: 'Long-lever plank', unit: 'seconds', min: 20, max: 40,
        cues: ['Elbows further forward than shoulders', 'Much harder: keep ribs down'] },
    ],
  },
  sideplank: {
    name: 'Side planks',
    start: 0,
    variations: [
      { id: 'side-plank', name: 'Side plank', unit: 'seconds', perSide: true, min: 20, max: 30,
        cues: ['Elbow under shoulder', 'Hips high, body in a straight line', 'Bend the bottom knee to make it easier'] },
    ],
  },
  calves: {
    name: 'Calf raises',
    start: 0,
    variations: [
      { id: 'calf-raise', name: 'Calf raise', unit: 'reps', min: 15, max: 20,
        cues: ['Full range: heels down, rise high', 'Use a step edge for more range'] },
      { id: 'paused-calf-raise', name: 'Paused calf raise (2 s top)', unit: 'reps', min: 12, max: 20,
        cues: ['Hold 2 s at the top'] },
      { id: 'single-leg-calf-raise', name: 'Single-leg calf raise', unit: 'reps', perSide: true, min: 10, max: 15,
        cues: ['Fingertips on a wall for balance'] },
    ],
  },
};

// Workout templates. `sets` may be a function of settings (curls drop to 2 sets with a bar).
// `bar: true` slots only appear when the pull-up bar setting is enabled.
export const WORKOUTS = {
  A: {
    name: 'Workout A',
    slots: [
      { slot: 'pullup', sets: 3, bar: true },
      { slot: 'push', sets: 3 },
      { slot: 'squat', sets: 3 },
      { slot: 'curl', sets: 3, setsWithBar: 2 },
      { slot: 'wraise', sets: 2 },
      { slot: 'glute', sets: 3 },
      { slot: 'core', sets: 2 },
      { slot: 'abs', sets: 2 },
      { slot: 'calves', sets: 2 },
    ],
  },
  B: {
    name: 'Workout B',
    slots: [
      { slot: 'chinup', sets: 3, bar: true },
      { slot: 'triceps', sets: 3 },
      { slot: 'lunge', sets: 2 },
      { slot: 'pike', sets: 2 },
      { slot: 'curl', sets: 3, setsWithBar: 2 },
      { slot: 'snowangel', sets: 2 },
      { slot: 'heeldig', sets: 3 },
      { slot: 'plank', sets: 2 },
      { slot: 'sideplank', sets: 2 },
    ],
  },
};

export const MOBILITY = [
  { id: 'hip-flexor-stretch', name: 'Hip flexor stretch', sets: 2, amount: 30, unit: 'seconds', perSide: true,
    cues: ['Half-kneeling, tuck the pelvis under', 'Gently shift forward until the front of the hip stretches'] },
  { id: 'hamstring-stretch', name: 'Hamstring stretch', sets: 2, amount: 30, unit: 'seconds', perSide: true,
    cues: ['Lying on your back, strap or hands behind the thigh', 'Keep the other leg flat'] },
  { id: 'ankle-mobilisation', name: 'Ankle mobilisation', sets: 2, amount: 10, unit: 'reps', perSide: true,
    cues: ['Knee to wall, heel stays down', 'Slowly drive the knee forward over the little toe, 2 s hold', 'Measure toe-to-wall now and then: 10 cm+ is a good target'] },
  { id: 'wall-slides', name: 'Wall slides', sets: 2, amount: 10, unit: 'reps',
    cues: ['Back and arms against a wall', 'Ribs down, low back stays flat', 'Slide up only as far as you can without arching; the range grows over weeks'] },
  { id: 'pelvic-tilts', name: 'Pelvic tilts', sets: 2, amount: 10, unit: 'reps',
    cues: ['On your back, knees bent', 'Rock the pelvis to flatten then gently arch the low back', 'Small, controlled range: builds pelvic control'] },
  { id: 'cat-cow', name: 'Cat-cow', sets: 1, amount: 10, unit: 'reps',
    cues: ['Move slowly through the whole spine'] },
];

export const WARMUP = [
  { name: 'March on the spot or easy jumping jacks', amount: '60 s' },
  { name: 'Arm circles, forwards and back', amount: '10 each' },
  { name: 'Cat-cow', amount: '6' },
  { name: 'Glute bridges, easy', amount: '10' },
  { name: 'Bodyweight wide squats to a comfortable depth', amount: '8' },
  { name: 'Scapular push-ups (or scapular hangs if you have a bar)', amount: '8' },
  { name: 'Easy set of the first exercise at half effort', amount: '1 set' },
];

// ---------- lookups ----------

const VARIATION_INDEX = (() => {
  const idx = {};
  for (const [slotId, path] of Object.entries(PATHS)) {
    path.variations.forEach((v, i) => { idx[v.id] = { ...v, slotId, index: i }; });
  }
  return idx;
})();

export function getVariation(id) {
  return VARIATION_INDEX[id] || null;
}

export function allVariations() {
  return Object.values(VARIATION_INDEX);
}

export function defaultVariations() {
  const out = {};
  for (const [slotId, path] of Object.entries(PATHS)) out[slotId] = path.variations[path.start].id;
  return out;
}

export function variationName(id) {
  const v = getVariation(id);
  if (v) return v.name;
  const m = MOBILITY.find((x) => x.id === id);
  return m ? m.name : id;
}

export function neighbours(variationId) {
  const v = getVariation(variationId);
  if (!v) return { easier: null, harder: null };
  const list = PATHS[v.slotId].variations;
  return {
    easier: v.index > 0 ? list[v.index - 1].id : null,
    harder: v.index < list.length - 1 ? list[v.index + 1].id : null,
  };
}

// Build the concrete exercise list for a workout given the current settings.
export function buildWorkout(type, settings, currentVariations) {
  const w = WORKOUTS[type];
  if (!w) return [];
  const bar = !!settings.pullupBar;
  return w.slots
    .filter((s) => !s.bar || bar)
    .map((s) => ({
      slotId: s.slot,
      variationId: currentVariations[s.slot] || PATHS[s.slot].variations[PATHS[s.slot].start].id,
      sets: bar && s.setsWithBar ? s.setsWithBar : s.sets,
    }));
}
