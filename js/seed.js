// Seed data: real lifts from the PRD plus placeholder T3 work. Everything is editable in-app.

import { mobilitySeed } from './mobility.js';
import { addFoot } from './foot.js';
import { DEFAULT_PRESETS } from './interval.js';
export { DEFAULT_PRESETS };
import { GS_EQUIPMENT, GS_FAMILIES, GS_EXERCISES, GS_VIDEOS, gsVideo, EXERCISE_ROLES, PATTERN_OVERRIDES, ARCHIVED_V40, ROLE_V40 } from './library.js';
import { splitCategories, splitLunges } from './categories.js';

export const EQUIPMENT = [
  'barbell', 'rack', 'bench', 'dumbbells', 'kettlebell',
  'dip-belt', 'pullup-bar', 'rings', 'dip-station', 'bands', 'ab-wheel', 'box',
  'hyper-pro', 'leg-developer', // Freak Athlete Hyper Pro and its leg extension / leg curl attachment
  'assault-bike', // air bike for conditioning
];
// Everything the library knows about, including gear only the Garage Strength exercises use (not at any location to start).
export const ALL_EQUIPMENT = [...EQUIPMENT, ...GS_EQUIPMENT];

// The Basement is a barbell setup: no kettlebell, dip belt, pull-up bar, rings or dip station there.
export const NOT_IN_BASEMENT = ['kettlebell', 'dip-belt', 'pullup-bar', 'rings', 'dip-station'];

// Movements that need the Hyper Pro itself (a back extension, GHR or leg curl can't be done without it).
export const HYPER_PRO_ONLY = ['ex-back-ext', 'ex-back-ext-90', 'ex-reverse-hyper', 'ex-ghr', 'ex-ghd-situp', 'ex-sorensen',
  'ex-belt-squat', 'ex-leg-ext', 'ex-seated-legcurl', 'ex-lying-legcurl'];

// Gear that doesn't need a gym session: an exercise using only these can be done in a spare few minutes.
export const ANYTIME_GEAR = ['pullup-bar', 'rings', 'bands', 'ab-wheel'];
export const defaultAnytime = (equipment, bodyweight = false) => !bodyweight && equipment.every(eq => ANYTIME_GEAR.includes(eq));

// Region matters for explosive work: heavy work in a region makes explosive work there technique, not power.
const FAMILY_REGION = { 'fam-squat': 'lower', 'fam-vpull': 'upper', 'fam-dip': 'upper', 'fam-clean': 'full', 'fam-incline': 'upper',
  'fam-upperback': 'upper', 'fam-arms': 'upper', 'fam-core': 'full', 'fam-jumps': 'lower', 'fam-cond': 'full',
  'fam-hams': 'lower', 'fam-hinge': 'lower', 'fam-quads': 'lower', 'fam-calves': 'lower',
  ...Object.fromEntries(GS_FAMILIES.map(f => [f.id, f.region])) };
const EXPLOSIVE_FAMILIES = ['fam-clean', 'fam-jumps', ...GS_FAMILIES.filter(f => f.explosive).map(f => f.id)];

function ex(id, name, familyId, rank, metric, equipment, opts = {}) {
  return {
    id, name, familyId, rank, metric, equipment,
    anytime: defaultAnytime(equipment, !!opts.bodyweight),
    region: FAMILY_REGION[familyId] ?? 'full', explosive: EXPLOSIVE_FAMILIES.includes(familyId),
    bodyweight: false, youtube: '', start: null, cues: '', startMax: null, testedMax: null, maxReps: null, restSec: null,
    role: EXERCISE_ROLES[id] ?? 'main', ...(id in PATTERN_OVERRIDES ? { pattern: PATTERN_OVERRIDES[id] } : {}),
    ...opts,
  };
}

// One Garage Strength row (js/library.js) as an exercise.
export function gsExercise([id, name, familyId, metric, equipment, video, opts = {}], rank) {
  return ex(id, name, familyId, rank, metric, [...equipment], { youtube: gsVideo(video), ...opts });
}

// Jumps (the JUMP tier): contacts per session, and short sets on about a minute's rest. Also added by the v18 upgrade.
export const JUMP_TIER = { repMin: 12, repMax: 30, intMin: null, intMax: null };
const jsc = (sets, reps, minutes) => ({ id: `s-j-${sets}x${reps}`, name: `${sets}×${reps}`, sets, reps, restSec: 60, minutes, tiers: ['JUMP'] });
export const JUMP_SCHEMES = [jsc(4, 3, 5), jsc(5, 3, 6), jsc(6, 3, 7), jsc(3, 5, 5), jsc(4, 5, 6), jsc(5, 5, 7), jsc(3, 8, 6)];

// Conditioning (the COND tier): calories on the Assault bike, as EMOM workouts. Sets are rounds, reps are calories,
// `emom` the seconds each round has (work, then the rest of the interval), `ramp` the calories added each round.
// Counted in calories per session. Only in a workout when you turn on Add conditioning. Also added by the v23 upgrade.
export const WAVE_SCHEMES = [
  { id: 's-w-321', name: 'Wave 3-2-1', sets: 3, reps: 3, restSec: 120, minutes: 8, tiers: ['T1', 'T2', 'TECH'], wave: [3, 2, 1], loadPct: [0.75, 0.85, 0.92] },
  { id: 's-w-321x2', name: 'Wave 3-2-1 ×2', sets: 6, reps: 3, restSec: 120, minutes: 14, tiers: ['T1', 'T2'], wave: [3, 2, 1, 3, 2, 1], loadPct: [0.75, 0.82, 0.88, 0.78, 0.86, 0.93] },
  { id: 's-w-2s', name: 'Build 6×2', sets: 6, reps: 2, restSec: 90, minutes: 11, tiers: ['T1', 'T2', 'TECH'], wave: [2, 2, 2, 2, 2, 2], loadPct: [0.68, 0.73, 0.78, 0.82, 0.86, 0.90] },
  { id: 's-w-3s', name: 'Build 5×3', sets: 5, reps: 3, restSec: 90, minutes: 10, tiers: ['T1', 'T2', 'TECH'], wave: [3, 3, 3, 3, 3], loadPct: [0.65, 0.70, 0.75, 0.80, 0.85] },
  { id: 's-w-1s', name: 'Build 8×1', sets: 8, reps: 1, restSec: 90, minutes: 13, tiers: ['T1', 'T2'], wave: [1, 1, 1, 1, 1, 1, 1, 1], loadPct: [0.70, 0.75, 0.80, 0.84, 0.88, 0.91, 0.94, 0.96] },
];

export const COND_TIER = { repMin: 90, repMax: 400, setMin: 8, intMin: null, intMax: null }; // 90 calories, or 8 rounds
const csc = (id, name, sets, reps, emom, minutes, more = {}) => ({ id, name, sets, reps, restSec: 0, emom, minutes, tiers: ['COND'], ...more });
export const COND_SCHEMES = [
  csc('s-c-emom10x12', 'EMOM 10 · 12 cal', 10, 12, 60, 10),
  csc('s-c-emom12x15', 'EMOM 12 · 15 cal', 12, 15, 60, 12),
  csc('s-c-emom20x10', 'EMOM 20 · 10 cal', 20, 10, 60, 20),
  csc('s-c-e2mom8x15', 'E2MOM 16 · 15 cal', 8, 15, 120, 16),   // every 2 minutes: work one, rest one
  csc('s-c-e2mom5x20', 'E2MOM 10 · 20 cal sprint', 5, 20, 120, 10),
  csc('s-c-ladder10', 'EMOM 10 ladder · 5→14 cal', 10, 5, 60, 10, { ramp: 1 }), // one more calorie each minute
];
export const COND_FAMILY = { id: 'fam-cond', name: 'Conditioning', defaultExerciseId: 'ex-assault-bike' };
export const condExercise = () => ex('ex-assault-bike', 'Assault bike', 'fam-cond', 1, 'reps', ['assault-bike'], { repUnit: 'cal', role: 'accessory' });

export function seed() {
  const families = [
    { id: 'fam-squat', name: 'Squat pattern', defaultExerciseId: 'ex-back-squat' },
    { id: 'fam-vpull', name: 'Vertical pull', defaultExerciseId: 'ex-wpullup' },
    { id: 'fam-dip', name: 'Dip', defaultExerciseId: 'ex-wdip' },
    { id: 'fam-clean', name: 'Clean variations', defaultExerciseId: 'ex-power-clean' },
    { id: 'fam-incline', name: 'Incline press', defaultExerciseId: 'ex-incline-bench' },
    { id: 'fam-upperback', name: 'Upper back (pump)', defaultExerciseId: 'ex-ring-facepull' },
    { id: 'fam-arms', name: 'Arms (pump)', defaultExerciseId: 'ex-db-curl' },
    { id: 'fam-core', name: 'Core', defaultExerciseId: 'ex-hanging-knee' },
    { id: 'fam-jumps', name: 'Jumps', defaultExerciseId: 'ex-broad-jump' },
    { ...COND_FAMILY },
    { id: 'fam-hams', name: 'Hamstrings', defaultExerciseId: 'ex-nordic' },
    { id: 'fam-hinge', name: 'Hinge', defaultExerciseId: 'ex-back-ext' },
    { id: 'fam-quads', name: 'Quads', defaultExerciseId: 'ex-leg-ext' },
    { id: 'fam-calves', name: 'Calves', defaultExerciseId: 'ex-calf-raise' },
    ...GS_FAMILIES.map(({ id, name, defaultExerciseId }) => ({ id, name, defaultExerciseId })),
  ];

  // Rank runs harder (1) to easier within each family.
  const exercises = [
    ex('ex-back-squat', 'Back squat', 'fam-squat', 1, 'load_reps', ['barbell', 'rack']),
    ex('ex-front-squat', 'Front squat', 'fam-squat', 2, 'load_reps', ['barbell', 'rack']),
    ex('ex-bss', 'Bulgarian split squat', 'fam-squat', 3, 'load_reps', ['dumbbells', 'bench']),
    ex('ex-goblet', 'Goblet squat', 'fam-squat', 4, 'load_reps', ['kettlebell']),
    ex('ex-pistol', 'Pistol squat', 'fam-squat', 5, 'reps', []),
    ex('ex-air-squat', 'Air squat', 'fam-squat', 6, 'reps', []),

    ex('ex-wpullup', 'Weighted pull-up', 'fam-vpull', 1, 'load_reps', ['pullup-bar', 'dip-belt'], { bodyweight: true }),
    ex('ex-wchinup', 'Weighted chin-up', 'fam-vpull', 2, 'load_reps', ['pullup-bar', 'dip-belt'], { bodyweight: true }),
    ex('ex-pullup', 'Pull-up', 'fam-vpull', 3, 'reps', ['pullup-bar']),
    ex('ex-chinup', 'Chin-up', 'fam-vpull', 4, 'reps', ['pullup-bar']),
    ex('ex-ring-row', 'Ring row', 'fam-vpull', 5, 'reps', ['rings']),

    ex('ex-wdip', 'Weighted dip', 'fam-dip', 1, 'load_reps', ['dip-station', 'dip-belt'], { bodyweight: true }),
    ex('ex-wring-dip', 'Weighted ring dip', 'fam-dip', 1.5, 'load_reps', ['rings', 'dip-belt'], { bodyweight: true }),
    ex('ex-ring-dip', 'Ring dip', 'fam-dip', 2, 'reps', ['rings']),
    ex('ex-bar-dip', 'Bar dip', 'fam-dip', 3, 'reps', ['dip-station']),
    ex('ex-pushup', 'Push-up', 'fam-dip', 4, 'reps', []),

    ex('ex-power-clean', 'Power clean', 'fam-clean', 1, 'load_reps', ['barbell'], { maxReps: 5 }),
    ex('ex-hang-clean', 'Hang clean', 'fam-clean', 2, 'load_reps', ['barbell'], { maxReps: 5 }),
    ex('ex-hang-power-clean', 'Hang power clean', 'fam-clean', 3, 'load_reps', ['barbell'], { maxReps: 5 }),
    ex('ex-clean-pull', 'Clean pull', 'fam-clean', 4, 'load_reps', ['barbell'], { maxReps: 6 }),
    ex('ex-db-hang-clean', 'DB hang power clean', 'fam-clean', 5, 'load_reps', ['dumbbells'], { maxReps: 5 }),

    ex('ex-incline-bench', 'Incline bench press', 'fam-incline', 1, 'load_reps', ['barbell', 'bench', 'rack']),
    ex('ex-incline-db', 'Incline DB press', 'fam-incline', 2, 'load_reps', ['dumbbells', 'bench']),
    ex('ex-ring-pushup', 'Ring push-up', 'fam-incline', 3, 'reps', ['rings']),
    ex('ex-fe-pushup', 'Feet-elevated push-up', 'fam-incline', 4, 'reps', []),

    ex('ex-ring-facepull', 'Ring face pull', 'fam-upperback', 1, 'reps', ['rings']),
    ex('ex-db-reardelt', 'DB rear-delt fly', 'fam-upperback', 2, 'load_reps', ['dumbbells']),
    ex('ex-band-pullapart', 'Band pull-apart', 'fam-upperback', 3, 'reps', ['bands']),

    ex('ex-db-curl', 'DB curl', 'fam-arms', 1, 'load_reps', ['dumbbells']),
    ex('ex-db-oh-tri', 'DB overhead triceps extension', 'fam-arms', 2, 'load_reps', ['dumbbells']),
    ex('ex-ring-curl', 'Ring curl', 'fam-arms', 3, 'reps', ['rings']),
    ex('ex-ring-tri', 'Ring triceps extension', 'fam-arms', 4, 'reps', ['rings']),

    ex('ex-hanging-leg', 'Hanging leg raise', 'fam-core', 1, 'reps', ['pullup-bar']),
    ex('ex-ab-wheel', 'Ab wheel rollout', 'fam-core', 2, 'reps', ['ab-wheel']),
    ex('ex-ring-rollout', 'Ring rollout', 'fam-core', 2, 'reps', ['rings']),
    ex('ex-hanging-knee', 'Hanging knee raise', 'fam-core', 3, 'reps', ['pullup-bar']),
    ex('ex-dead-bug', 'Dead bug', 'fam-core', 4, 'reps', []),

    ex('ex-depth-jump', 'Depth jump', 'fam-jumps', 1, 'reps', ['box'], { maxReps: 5 }),
    ex('ex-box-jump', 'Box jump', 'fam-jumps', 2, 'reps', ['box'], { maxReps: 5 }),
    ex('ex-broad-jump', 'Broad jump', 'fam-jumps', 3, 'reps', [], { maxReps: 5 }),
    condExercise(),
    ex('ex-jump-squat', 'Jump squat', 'fam-jumps', 4, 'reps', [], { maxReps: 8 }),
    ex('ex-skater-jump', 'Skater jump', 'fam-jumps', 5, 'reps', [], { maxReps: 8 }),
    ex('ex-jump-lunge', 'Jump lunge', 'fam-jumps', 6, 'reps', [], { maxReps: 10 }),

    // Freak Athlete Hyper Pro (with the GHD pad) and the Leg Developer attachment: accessory (T3) work.
    ex('ex-nordic', 'Nordic curl', 'fam-hams', 1, 'reps', ['hyper-pro'], { maxReps: 5 }),
    ex('ex-ghr', 'Glute-ham raise', 'fam-hams', 2, 'reps', ['hyper-pro'], { maxReps: 8 }),
    ex('ex-seated-legcurl', 'Seated leg curl', 'fam-hams', 3, 'load_reps', ['hyper-pro', 'leg-developer']),
    ex('ex-lying-legcurl', 'Lying leg curl', 'fam-hams', 4, 'load_reps', ['hyper-pro', 'leg-developer']),
    ex('ex-deficit-rdl', 'Deficit Romanian deadlift', 'fam-hams', 5, 'load_reps', ['barbell']),
    ex('ex-back-ext-90', '90° back extension', 'fam-hinge', 1, 'load_reps', ['hyper-pro']),
    ex('ex-back-ext', 'Back extension', 'fam-hinge', 2, 'load_reps', ['hyper-pro']),
    ex('ex-reverse-hyper', 'Reverse hyper', 'fam-hinge', 3, 'load_reps', ['hyper-pro']),
    ex('ex-hip-thrust', 'Hip thrust', 'fam-hinge', 4, 'load_reps', ['hyper-pro']),
    ex('ex-sorensen', 'Sorensen hold', 'fam-hinge', 5, 'time', ['hyper-pro']),
    ex('ex-belt-squat', 'Belt squat', 'fam-quads', 1, 'load_reps', ['hyper-pro']),
    ex('ex-leg-ext', 'Leg extension', 'fam-quads', 2, 'load_reps', ['hyper-pro', 'leg-developer']),
    ex('ex-reverse-nordic', 'Reverse Nordic', 'fam-quads', 3, 'reps', ['hyper-pro'], { maxReps: 10 }),
    ex('ex-calf-raise', 'Calf raise', 'fam-calves', 1, 'load_reps', ['hyper-pro']),
    ex('ex-ghd-situp', 'GHD sit-up', 'fam-core', 5, 'reps', ['hyper-pro']),
    ex('ex-trap3', 'Trap 3 raise', 'fam-upperback', 4, 'load_reps', ['hyper-pro']),
  ];
  for (const e of exercises) if (GS_VIDEOS[e.id]) e.youtube = gsVideo(GS_VIDEOS[e.id]);
  // Garage Strength Movement Library, ranked after the starter exercises in each family.
  for (const row of GS_EXERCISES) {
    const rank = Math.max(0, ...exercises.filter(e => e.familyId === row[2]).map(e => e.rank)) + 1;
    exercises.push(gsExercise(row, rank));
  }

  const sc = (id, sets, reps, restSec, minutes, tiers) =>
    ({ id, name: `${sets}×${reps}`, sets, reps, restSec, minutes, tiers });

  const schemes = [
    sc('s-t1-3x5', 3, 5, 180, 9, ['T2']),
    sc('s-t1-5x3', 5, 3, 150, 11, ['T1']),
    sc('s-t1-10x2', 10, 2, 60, 12, ['T1']),
    sc('s-t1-6x2', 6, 2, 120, 9, ['T1']),
    sc('s-t1-8x2', 8, 2, 90, 12, ['T1']),
    sc('s-t1-6x3', 6, 3, 120, 13, ['T1']),
    sc('s-t1-5x5', 5, 5, 180, 15, ['T2']),
    sc('s-t1-10x1', 10, 1, 90, 12, ['T1']),
    sc('s-t1-4x3', 4, 3, 150, 10, ['T1']),
    sc('s-t1-8x3', 8, 3, 90, 14, ['T1']),
    sc('s-t2-3x8', 3, 8, 90, 8, ['T2']),
    sc('s-t2-4x6', 4, 6, 90, 10, ['T2']),
    sc('s-t2-6x4', 6, 4, 60, 10, ['T2']),
    sc('s-t2-3x10', 3, 10, 90, 10, ['T2']),
    sc('s-t3-2x25', 2, 25, 60, 5, ['T3']),
    sc('s-t3-3x15', 3, 15, 45, 6, ['T3']),
    sc('s-t3-4x12', 4, 12, 45, 7, ['T3']),
    sc('s-t3-5x10', 5, 10, 30, 7, ['T3']),
    sc('s-t2-4x3', 4, 3, 90, 7, ['T2']),
    sc('s-t2-5x3', 5, 3, 90, 8, ['T2']),
    sc('s-tq-4x2', 4, 2, 60, 6, ['TECH']),
    sc('s-tq-5x2', 5, 2, 60, 7, ['TECH']),
    sc('s-tq-4x3', 4, 3, 60, 7, ['TECH']),
    sc('s-tq-6x2', 6, 2, 60, 8, ['TECH']),
    // T3 for hard bodyweight moves capped at a few reps a set (Nordics, glute-ham raises).
    sc('s-t3-4x8', 4, 8, 60, 7, ['T3']),
    sc('s-t3-6x5', 6, 5, 60, 8, ['T3']),
    // T2 in sets of 2-3 on a minute's rest: power work (cleans, snatches) and tired days. Last, so ties keep the older picks.
    sc('s-t2-10x2', 10, 2, 60, 12, ['T2']),
    sc('s-t2-10x3', 10, 3, 60, 13, ['T2']),
    // Jumps, counted in contacts: short sets so every one is fast, on about a minute's rest.
    ...JUMP_SCHEMES,
    ...COND_SCHEMES,
    // Wave and build-up schemes (building doubles, triples, singles, 3-2-1 waves) for Olympic and heavy lifts.
    ...WAVE_SCHEMES,
  ];

  const slots = [
    { id: 'sl-t1-squat', familyId: 'fam-squat', tier: 'T1', quota: 1, priority: 3 },
    { id: 'sl-t1-vpull', familyId: 'fam-vpull', tier: 'T1', quota: 1, priority: 3 },
    { id: 'sl-t2-clean', familyId: 'fam-clean', tier: 'T2', quota: 1, priority: 2 },
    { id: 'sl-t2-incline', familyId: 'fam-incline', tier: 'T2', quota: 1, priority: 2 },
    { id: 'sl-t2-dip', familyId: 'fam-dip', tier: 'T2', quota: 1, priority: 2 },
    { id: 'sl-t3-upperback', familyId: 'fam-upperback', tier: 'T3', quota: 2, priority: 1 },
    { id: 'sl-t3-arms', familyId: 'fam-arms', tier: 'T3', quota: 2, priority: 1 },
    { id: 'sl-t3-core', familyId: 'fam-core', tier: 'T3', quota: 2, priority: 1 },
    // Jumps: their own category, counted in contacts. Only suggested on days you turn on Add jumps.
    { id: 'sl-t2-jumps', familyId: 'fam-jumps', tier: 'JUMP', quota: 2, priority: 2, repMin: 12, repMax: 20 },
    // Conditioning: an EMOM on the bike. Only suggested on days you turn on Add conditioning.
    { id: 'sl-cond-bike', familyId: 'fam-cond', tier: 'COND', quota: 1, priority: 2 },
    // Technique: the same explosive lifts practiced when tired or after heavy work. Credits only this goal.
    { id: 'sl-tq-clean', familyId: 'fam-clean', tier: 'TECH', quota: 2, priority: 1 },
    // Hamstrings: deficit RDLs as moderate (T2) loaded work. Names the exercise so Nordics don't stand in for it.
    { id: 'sl-t2-hams', familyId: 'fam-hams', exerciseId: 'ex-deficit-rdl', tier: 'T2', quota: 1, priority: 2 },
  ];

  const s = splitCategories({
    version: 40,
    savedAt: null, // when this data was last saved (store.js save()); compared with the IndexedDB copy
    settings: {
      weekStartDay: 1, // Monday
      bodyweight: null,
      unit: 'lb',
      increment: 5,
      kettlebells: [30, 40, 45, 53], // loads for kettlebell exercises snap to these
      recovery: { t1AfterT1: true, powerWhenTired: true }, // powerWhenTired off: a low-energy day makes power work technique
      hrMax: null, hrRest: null, hrMethod: 'max', hrAge: null, hrSex: null, hrStrapId: null, reminders: { morning: '', foot: '' }, trackUsage: true, // usage log (js/usage.js), kept on the phone // heart-rate zones (js/hr.js): your max, resting rate, and % of max or of reserve
      t3Areas: false, // T3 goals as areas with no weekly count (logic.js isArea): off for new installs
      week: { workouts: null, minutes: null }, // your usual week for the goal budget; null = from your recent check-ins
      onboarded: false, // a new install starts with the setup (js/onboard.js)
      learnTaste: false, // opt-in: off by default so picks stay predictable (explicit fav/never still apply)
      tasteSince: null,  // "Forget what it learned" sets this: older swaps and removals are ignored
      learnPace: true,   // time estimates follow how long you take (js/pace.js)
      paceSince: null,   // Reset sets this: older workouts don't count toward your pace
      changeover: 2, // minutes per exercise for moving, loading and setting up, on top of each scheme and its warm-up
      lastExportAt: null,
      timer: { autoStart: true, sound: true, loud: true, voice: false, vibrate: true, warn10: true, keepAwake: true, notify: false, prep: 5 },
      photos: { on: true, every: 10 }, // photos behind the running interval timer (js/photos.js; the photos stay on the phone)
    },
    locations: [
      { id: 'loc-office', name: 'Office', equipment: ['pullup-bar', 'rings', 'dip-belt', 'kettlebell', 'ab-wheel'] },
      { id: 'loc-basement', name: 'Basement', equipment: EQUIPMENT.filter(eq => !NOT_IN_BASEMENT.includes(eq)) }, // barbell setup; bodyweight gear is at the Office
    ],
    tiers: {
      // GZCL: T1 85-100% in sets of 1-3 for 10-15 reps, T2 65-85% in sets of 5-8 for 20-30 reps, T3 10+ reps a set for 30+ total.
      T1: { repMin: 10, repMax: 15, intMin: 0.85, intMax: 1.0 },
      T2: { repMin: 20, repMax: 30, intMin: 0.65, intMax: 0.85 },
      T3: { repMin: 30, repMax: 60, setMin: 3, intMin: null, intMax: null },
      // Technique: quality reps at a light-to-moderate load. The load range is a target, any load counts.
      TECH: { repMin: 8, repMax: 16, intMin: 0.5, intMax: 0.7 },
      // Jumps: contacts per session. No load, so no intensity.
      JUMP: JUMP_TIER,
      // Conditioning: calories per session.
      COND: COND_TIER,
    },
    equipment: [...ALL_EQUIPMENT], // grows as you add gear in the app
    families, exercises, schemes, slots,
    mobility: mobilitySeed(), // separate from strength: { exercises, routines, sessions }
    plans: [],
    mixPresets: [], // saved Mix shapes (mix counts, lean, minutes, pinned weekly goals)
    programs: {}, // fixed programs you're running (js/programs.js), e.g. aa2: { startedAt, week, day, finished, verticals }
    sessions: [],
    sets: [],
    timer: null, // running rest timer: { endsAt, total, blockId, setId, next, warned, alerted }
    intervals: { presets: DEFAULT_PRESETS.map(p => ({ ...p })), last: null }, // the Timer tab (js/interval.js): saved timers and the last one used
    hrTrack: null, // an activity being tracked on the Heart tab: { id, activity, startedAt, hr }
    intervalRun: null, // a running interval timer: { cfg, startedAt, pausedAt, pausedMs }
    morning: { parts: [], log: [] }, // the morning check (js/morning.js): tracked body parts, and energy and pain each day
    block: null, // the running program block (js/block.js)
    blocks: [], // finished program blocks with their reports, newest first
    reviews: [], // weekly reviews (js/review.js): { id, weekStart, summary, proposals: [{ id, kind, text, status }], status }, newest 26
    imports: {}, // history brought in from other apps, e.g. fitnotes: { at, cutoff, map: { fitnotesExerciseId: exerciseId } }
  });
  splitLunges(s); // lunges and single-leg work as their own category
  addFoot(s); // the foot strength routine (js/foot.js), with its morning-check part
  const arch = new Set([...ARCHIVED_V40, 'gs-bulgarian-single-legs']);
  for (const e of s.exercises) {
    if (arch.has(e.id)) e.archived = true;
    if (ROLE_V40[e.id]) e.role = ROLE_V40[e.id];
  }
  return s;
}
