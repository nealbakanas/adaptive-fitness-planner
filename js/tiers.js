// What each tier is, in one place: code asks these properties instead of naming tiers.
// Zero dependencies so pure modules (logic.js, pace.js, app.js) can all import it without cycles.
//   label          what screens call it
//   strength       heavy or moderate loaded work (T1, T2): the intensity floor, progression, recovery and lean apply to it
//   lifting        strength, accessory or technique lifting (used to mark HR calorie estimates as rough)
//   targetLoad     its loads are a target range, not a floor (technique)
//   takesTime      uses the workout's minutes (jumps don't: they're done in the warm-up)
//   request        only in a workout when this check-in switch is on (`ci[request]`), with `off` as the note when it isn't
//   unit           what its reps are called (doseUnit: on the dose line), and `sets` what its sets are called
//   orSets         the dose is also met by this many sets (tiers.X.setMin overrides it), with orSetsHint for Settings
//   core           one of the main tiers: always shown in the week budget
//   pairable       the app may pair it with a T3 in its rest
//   records        its sets can be personal records
//   last           done at the end of the workout
//   wholeWorkouts  its schemes are whole workouts (EMOMs): picked by size for the day, not by rep shape
//   explosiveRank  where explosive work of this tier goes: 0 first (power work), 1 after (technique), 2 in tier order
//   warmup         minutes of warm-up before its sets
//   cap            most blocks of it in a goal-led workout
//   intent         how much each check-in intent wants it
// TECH is technique work: explosive movements practiced when tired or after heavy work, with its own weekly goal.
// JUMP is jumps and plyometrics, counted in contacts. COND is conditioning (EMOMs on the Assault bike), in calories.
export const TIER = {
  T1: { label: 'Heavy', core: true, strength: true, lifting: true, doseUnit: 'qualifying reps', explosiveRank: 0, warmup: 5, cap: 1, intent: { heavy: 2, sweat: 0.5, easy: 0.2 } },
  T2: { label: 'Moderate', core: true, strength: true, lifting: true, doseUnit: 'qualifying reps', explosiveRank: 0, warmup: 2, cap: 2, intent: { sweat: 1.5, easy: 0.5 } },
  T3: { label: 'Accessory', core: true, lifting: true, orSets: 3, orSetsHint: 'For time or bodyweight work', explosiveRank: 2, warmup: 0, cap: 3, intent: { heavy: 0.6, sweat: 1.4, easy: 1.8 } },
  TECH: { label: 'Technique', lifting: true, doseUnit: 'technique reps', targetLoad: true, explosiveRank: 1, warmup: 1, cap: 2, intent: { heavy: 0.5, sweat: 0.8, easy: 1.5 } },
  JUMP: { label: 'Jumps', takesTime: false, request: 'jumps', off: 'jumps are off today (turn on Add jumps)', unit: 'contacts',
    pairable: false, records: false, explosiveRank: 0, warmup: 0, cap: 1 },
  COND: { label: 'Conditioning', request: 'cond', off: 'conditioning is off today (turn on Add conditioning)', unit: 'cal', sets: 'rounds',
    orSets: 8, orSetsHint: 'An EMOM of this many rounds counts, whatever the calories',
    pairable: false, records: false, last: true, wholeWorkouts: true, warmup: 2, cap: 1 }, // warm-up: an easy spin
};

export const TIERS = Object.keys(TIER);
export const tierOf = t => TIER[t] ?? {};
export const isStrength = t => !!tierOf(t).strength;
export const isLiftingTier = t => !!tierOf(t).lifting;
export const takesTime = t => tierOf(t).takesTime !== false;
export const requestOf = t => tierOf(t).request ?? null;
export const isPairable = t => tierOf(t).pairable !== false;
export const repUnit = t => tierOf(t).unit ?? 'reps';
export const setUnit = t => tierOf(t).sets ?? 'sets';
export const doseUnit = t => tierOf(t).doseUnit ?? repUnit(t);
export const WARMUP = Object.fromEntries(TIERS.map(t => [t, TIER[t].warmup]));
