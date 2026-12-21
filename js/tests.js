// Rules tests. Open /tests.html to run them. They exercise the pure logic with synthetic data and never touch your saved data.
import { seed } from './seed.js';
import * as L from './logic.js';
import { migrate, CURRENT_VERSION } from './store.js';
import * as FN from './fitnotes.js';
import * as G from './goals.js';
import * as M from './mobility.js';
import * as P from './programs.js';
import * as O from './onboard.js';
import * as V from './vault.js';
import * as Store from './store.js';
import * as Cloud from './cloud.js';
import * as Sync from './sync.js';
import { mergeStates, mergeById, mergeObject } from './merge.js';
import { installFake } from './fake-supabase.js';
import * as Mo from './morning.js';
import * as B from './block.js';
import * as PG from './progress.js';
import * as CH from './charts.js';
import * as CAT from './categories.js';
import * as HR from './hr.js';
import * as Ph from './photos.js';
import * as Ft from './foot.js';
import * as U from './usage.js';
import { installFakeBluetooth } from './fake-bluetooth.js';

const results = [];
const pass = name => results.push(['PASS', name]), fail = (name, e) => results.push(['FAIL', `${name} — ${e.message}`]);
const test = (name, fn) => {
  try { fn(); pass(name); } catch (e) { fail(name, e); }
};
// Tests that wait on IndexedDB or the fake server. They share one browser database and one fake network, so they run one
// at a time, in order, after the plain tests; the summary waits for the last.
let queue = Promise.resolve();
const atest = (name, fn) => { queue = queue.then(() => fn().then(() => pass(name), e => fail(name, e))); };
const eq = (a, b, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, msg = 'assertion failed') => { if (!c) throw new Error(msg); };

const DAY = 864e5;
const NOON = d => { const x = new Date(Date.now() - d * DAY); x.setHours(12, 0, 0, 0); return x.getTime(); };
const ci = (over = {}) => ({ locationId: 'loc-basement', minutes: 45, fatigue: 1, sleep: null, intent: 'auto', split: false, ...over });
// Logs n identical sets as one session that day.
const done = (state, exerciseId, tier, reps, n, daysAgo = 0, load = null, blockId = 'b1') => {
  for (let i = 0; i < n; i++) state.sets.push({ id: L.uid(), sessionId: `s${daysAgo}-${tier}`, blockId, exerciseId, tier, load, reps, done: true, loggedAt: NOON(daysAgo) + i, bw: 235, refMax: null });
};

// ---------- guesses ----------
test('region guesses', () => {
  eq(L.guessRegion('Seated Broad Jump'), 'lower');
  eq(L.guessRegion('Pull Up'), 'upper');
  eq(L.guessRegion('Hang Clean High Pull'), 'full');
  eq(L.guessRegion('Block Rdl'), 'lower');
  eq(L.guessRegion('Barbell Row'), 'upper');
  eq(L.guessRegion('Something odd'), 'full');
});
test('explosive guesses', () => {
  ok(L.guessExplosive('Hang Snatch') && L.guessExplosive('Seated Broad Jump') && L.guessExplosive('Clap Push Up'));
  ok(!L.guessExplosive('Barbell Row') && !L.guessExplosive('Pull Up'));
});
test('guesses for real exercise names that used to come out wrong', () => {
  const expect = {
    'Block Pull': 'lower', 'Back Extension': 'lower', '20 Nordic Curls': 'lower', 'Glute-Ham Raise': 'lower', 'Calf Raise': 'lower',
    'Good Morning': 'lower', 'Snatch Grip Deadlift': 'lower', 'Clean Grip Rdl': 'lower', 'Push Press': 'full', 'Block Clean Pull': 'full',
    'Kettlebell Swing': 'full', 'Hanging Leg Raise': 'full', 'Telle Extension': 'upper', 'Leg Extension': 'lower', 'Close Grip Barbell Bench Press': 'upper',
  };
  for (const [n, r] of Object.entries(expect)) eq(L.guessRegion(n), r, n);
  ok(!L.guessExplosive('Snatch Grip Deadlift') && !L.guessExplosive('Clean Grip Rdl') && !L.guessExplosive('Block Pull'), 'grip pulls are not explosive');
  ok(L.guessExplosive('Push Press') && L.guessExplosive('Snatch High Pull') && L.guessExplosive('Double Bounce Squat'));
});

// ---------- seed shape ----------
test('seed has technique tier, jumps family and technique goal', () => {
  const s = seed();
  ok(L.TIERS.includes('TECH') && s.tiers.TECH);
  ok(s.families.some(f => f.id === 'fam-jumps'));
  ok(s.slots.some(sl => sl.tier === 'TECH') && s.slots.some(sl => sl.id === 'sl-t2-jumps' && sl.repMin === 12));
  ok(L.schemeOptions(s, 'TECH').length >= 4, 'technique schemes');
  eq([s.tiers.T1.repMin, s.tiers.T1.repMax, s.tiers.T1.intMin], [10, 15, 0.85], 'GZCL T1');
});
test('seed exercises carry region and explosive', () => {
  const s = seed();
  const get = id => s.exercises.find(e => e.id === id);
  eq([get('ex-back-squat').region, get('ex-back-squat').explosive], ['lower', false]);
  eq([get('ex-power-clean').region, get('ex-power-clean').explosive], ['full', true]);
  eq([get('ex-broad-jump').region, get('ex-broad-jump').explosive], ['lower', true]);
  eq([get('ex-wpullup').region, get('ex-wpullup').explosive], ['upper', false]);
});

// ---------- exercise and dose rules ----------
test('jumps can be picked for a T2 goal, and a goal can set its own reps', () => {
  const s = seed();
  const loc = s.locations[1];
  eq(L.pickExercise(s, 'fam-jumps', loc, 'T2')?.id, 'ex-broad-jump');
  eq(L.pickExercise(s, 'fam-squat', loc, 'T2')?.metric, 'load_reps', 'non-explosive still needs a load');
  eq(L.slotDose(s, s.slots.find(x => x.id === 'sl-t2-jumps')).repMin, 12);
  eq(L.slotDose(s, null, 'T2').repMin, 20);
});
test('scheme for explosive jumps: short sets, no more contacts than the goal allows', () => {
  const s = seed();
  const ex = s.exercises.find(e => e.id === 'ex-broad-jump');
  const dose = L.slotDose(s, s.slots.find(x => x.id === 'sl-t2-jumps'));
  eq([dose.repMin, dose.repMax], [12, 20]);
  for (const fatigue of [1, 3, 5]) {
    const sc = L.pickScheme(s, 'JUMP', ex, 30, ci({ fatigue }), dose);
    ok(sc && sc.reps <= 3, `fatigue ${fatigue}: got ${sc?.name}`);
    ok(L.doseFit(s, 'JUMP', sc, dose), `fatigue ${fatigue}: ${sc.name} fits 12-20 jumps`);
  }
});
test('non-explosive lifts still get more volume on a high-energy day', () => {
  const s = seed();
  const ex = s.exercises.find(e => e.id === 'ex-incline-bench');
  ok(L.pickScheme(s, 'T2', ex, 30, ci({ fatigue: 1 })).reps >= 6);
});

// ---------- crediting ----------
test('jump reps fill the jumps goal at its own minimum', () => {
  const s = seed();
  done(s, 'ex-broad-jump', 'JUMP', 3, 3);            // 9 contacts: not enough
  eq(L.creditWeek(s).slots.get('sl-t2-jumps').filled, 0);
  done(s, 'ex-broad-jump', 'JUMP', 3, 1);            // 12 contacts
  eq(L.creditWeek(s).slots.get('sl-t2-jumps').filled, 1);
});
test('technique sets fill only the technique goal, any load', () => {
  const s = seed();
  done(s, 'ex-power-clean', 'TECH', 2, 4, 0, 95);    // light, 8 reps
  const c = L.creditWeek(s);
  eq(c.slots.get('sl-tq-clean').filled, 1);
  eq(c.slots.get('sl-t2-clean').filled, 0, 'power goal untouched');
});
test('technique and pump sessions never lower the estimated max, however many there are', () => {
  const s = seed();
  done(s, 'ex-power-clean', 'T1', 2, 6, 20, 225);
  const before = Math.round(L.estimatedMax(s, 'ex-power-clean'));
  eq(before, 240);
  for (const d of [12, 9, 6, 3, 1]) done(s, 'ex-power-clean', 'TECH', 2, 5, d, 155);
  done(s, 'ex-power-clean', 'T3', 5, 3, 2, 95);
  eq(Math.round(L.estimatedMax(s, 'ex-power-clean')), before);
  const load = L.targetLoad(s, s.exercises.find(e => e.id === 'ex-power-clean'), 'T1', s.schemes.find(x => x.id === 's-t1-6x2'));
  ok(load >= 205, `T1 load after technique weeks: ${load}`);
});

// ---------- readiness ----------
test('heavy lower work yesterday: jumps and cleans wait, pull-ups do not matter', () => {
  const s = seed();
  done(s, 'ex-back-squat', 'T1', 3, 5, 1, 315);
  const get = id => s.exercises.find(e => e.id === id);
  const c = ci();
  ok(!L.powerReadiness(s, c, get('ex-broad-jump')).fresh, 'lower jumps not fresh');
  ok(!L.powerReadiness(s, c, get('ex-power-clean')).fresh, 'whole-body clean not fresh');
  ok(L.powerReadiness(s, c, { region: 'upper' }).fresh, 'upper explosive is fine');
});
test('heavy upper work yesterday: jumps and cleans stay fresh', () => {
  const s = seed();
  done(s, 'ex-wpullup', 'T1', 2, 6, 1, 90);
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-broad-jump')).fresh, 'jumps fresh');
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-power-clean')).fresh, 'upper work does not prevent cleans');
});
test('explosive T1 work does not count as heavy: jumps and cleans stay fresh the day after T1 cleans', () => {
  const s = seed();
  done(s, 'ex-power-clean', 'T1', 2, 6, 1, 225);
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-broad-jump')).fresh, 'jumps fresh');
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-power-clean')).fresh, 'cleans fresh');
  ok(L.buildSuggestion(s, ci({ jumps: true })).blocks.some(b => b.exerciseId === 'ex-broad-jump' && b.tier === 'JUMP'), 'jumps still suggested when asked for');
});
test('heavy work two days ago does not count', () => {
  const s = seed();
  done(s, 'ex-back-squat', 'T1', 3, 5, 2, 315);
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-broad-jump')).fresh);
});
test('a block does not make itself not-fresh', () => {
  const s = seed();
  done(s, 'ex-power-clean', 'T1', 2, 3, 0, 225, 'mine');
  ok(L.powerReadiness(s, ci(), s.exercises.find(e => e.id === 'ex-power-clean'), Date.now() + 1000, 'mine').fresh);
});
test('tired makes everything explosive not fresh', () => {
  const s = seed();
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  ok(!L.powerReadiness(s, ci({ fatigue: 4 }), s.exercises.find(e => e.id === 'ex-broad-jump')).fresh);
  ok(!L.powerReadiness(s, ci({ fatigue: 3, sleep: 1 }), s.exercises.find(e => e.id === 'ex-broad-jump')).fresh);
});

// ---------- suggestions ----------
test('fresh day: power work first, no technique block', () => {
  const s = seed();
  const r = L.buildSuggestion(s, ci());
  ok(r.blocks.length > 0);
  const ex = id => s.exercises.find(e => e.id === id);
  ok(!r.blocks.some(b => b.tier === 'TECH'), 'no technique when fresh');
  const firstNon = r.blocks.findIndex(b => !ex(b.exerciseId).explosive);
  const lastExpl = r.blocks.map(b => ex(b.exerciseId).explosive).lastIndexOf(true);
  ok(firstNon === -1 || lastExpl < firstNon, 'explosive blocks come first');
  ok(r.ready.fresh);
});
test('tired day: no explosive power blocks, technique instead', () => {
  const s = seed();
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  const r = L.buildSuggestion(s, ci({ fatigue: 5 }));
  const ex = id => s.exercises.find(e => e.id === id);
  ok(r.blocks.some(b => b.tier === 'TECH'), 'technique block present');
  ok(!r.blocks.some(b => (b.tier === 'T1' || b.tier === 'T2') && ex(b.exerciseId).explosive), 'no explosive power block');
  ok(r.ready.tired);
});
test('after heavy squats: cleans become technique-only; jumps are your call (Add jumps)', () => {
  const s = seed();
  done(s, 'ex-back-squat', 'T1', 3, 5, 1, 315);
  const scored = L.scoreSlots(s, ci());
  ok(!scored.find(x => x.slot.id === 'sl-t2-jumps').waits, 'jumps are not power work that waits');
  ok(scored.find(x => x.slot.id === 'sl-t2-clean').waits, 'the clean goal waits');
  const tech = scored.find(x => x.slot.id === 'sl-tq-clean');
  ok(tech.why.some(w => w.includes('technique day')), 'technique goal boosted');
});
test('intent still works: sweat day skips T1', () => {
  const s = seed();
  const r = L.buildSuggestion(s, ci({ minutes: 20, intent: 'sweat', fatigue: 2 }));
  ok(!r.blocks.some(b => b.tier === 'T1'), 'no T1 on a sweat day');
});
test('block order keeps tier order within a rank', () => {
  const s = seed();
  const r = L.buildSuggestion(s, ci({ minutes: 90 }));
  const tiers = r.blocks.map(b => b.tier);
  ok(tiers.indexOf('T3') === -1 || tiers.indexOf('T3') > tiers.indexOf('T1') || tiers.indexOf('T1') === -1);
});

// ---------- migration ----------
test('v5 data upgrades to v6 without losing anything', () => {
  const s = seed();
  s.version = 5;
  delete s.tiers.TECH;
  s.families = s.families.filter(f => f.id !== 'fam-jumps');
  s.exercises = s.exercises.filter(e => e.familyId !== 'fam-jumps');
  s.schemes = s.schemes.filter(x => !/^s-(tq|t2-[45]x3)/.test(x.id));
  s.slots = s.slots.filter(x => !['sl-t2-jumps', 'sl-tq-clean'].includes(x.id));
  for (const e of s.exercises) { delete e.region; delete e.explosive; }
  s.exercises.push({ id: 'custom1', name: 'Seated Broad Jump', familyId: 'fam-squat', rank: 9, metric: 'reps', equipment: [] });
  s.slots.push({ id: 'mine', familyId: 'fam-squat', tier: 'T1', quota: 3, priority: 3 }); // user's own goal
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  ok(m.tiers.TECH && m.families.some(f => f.id === 'fam-jumps'));
  eq(m.exercises.find(e => e.id === 'ex-back-squat').region, 'lower');
  ok(m.exercises.find(e => e.id === 'ex-power-clean').explosive);
  eq([m.exercises.find(e => e.id === 'custom1').region, m.exercises.find(e => e.id === 'custom1').explosive], ['lower', true], 'custom exercise guessed');
  ok(m.slots.some(x => x.id === 'mine' && x.quota === 3), 'own goal untouched');
  ok(m.slots.some(x => x.id === 'sl-tq-clean') && m.slots.some(x => x.id === 'sl-t2-jumps'));
  ok(L.schemeOptions(m, 'TECH').length >= 4);
  const again = migrate(structuredClone(m));
  eq(again.slots.length, m.slots.length, 'idempotent goals');
  eq(again.exercises.length, m.exercises.length, 'idempotent exercises');
  eq(again.schemes.length, m.schemes.length, 'idempotent schemes');
});
test('a backup without a version number still gets every upgrade', () => {
  const s = seed();
  delete s.version;
  delete s.tiers.TECH;
  s.slots = s.slots.filter(x => x.id !== 'sl-t2-jumps');
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  ok(m.tiers.TECH, 'technique tier added');
});
test('v6 data gets the jumps cap without touching an edited goal', () => {
  const s = seed();
  s.version = 6;
  delete s.slots.find(x => x.id === 'sl-t2-jumps').repMax;
  eq(migrate(s).slots.find(x => x.id === 'sl-t2-jumps').repMax, 20);
  const t = seed();
  t.version = 6;
  t.slots.find(x => x.id === 'sl-t2-jumps').repMax = 30;
  eq(migrate(t).slots.find(x => x.id === 'sl-t2-jumps').repMax, 30);
});
test('user edited T1 dose is not overwritten by migration', () => {
  const s = seed();
  s.version = 4;
  s.tiers.T1 = { repMin: 12, repMax: 18, intMin: 0.8, intMax: 0.9 };
  eq(migrate(s).tiers.T1.repMin, 12);
});

// ---------- archive ----------
test('archived exercises are left out of suggestions and swaps', () => {
  const s = seed();
  const loc = s.locations[1];
  s.exercises.find(e => e.id === 'ex-back-squat').archived = true;
  eq(L.pickExercise(s, 'fam-squat', loc, 'T1')?.id, 'ex-front-squat', 'next by rank');
  ok(!L.alternatives(s, s.exercises.find(e => e.id === 'ex-front-squat'), loc).some(e => e.id === 'ex-back-squat'));
});

// ---------- FitNotes import ----------
const KG = lb => lb / 2.20462262;
const ago = d => L.dayKey(Date.now() - d * DAY);
const fnData = () => {
  const logs = [];
  let id = 1;
  const add = (ex, d, lb, reps, n = 1) => { for (let i = 0; i < n; i++) logs.push({ id: id++, ex, date: ago(d), kg: KG(lb), reps, distance: 0, secs: 0 }); };
  for (const d of [24, 17, 10, 3]) { add(1, d, 0, 10); add(1, d, 1, 8); add(1, d, 53, 3, 3); }    // Pull Up: bodyweight and +53
  for (const d of [16, 9, 2]) add(2, d, 225, 2, 6);                                               // Block Power Clean, heavy
  add(2, 1, 135, 3, 4);                                                                              // ...and a light day
  for (const d of [16, 9, 2]) { add(3, d, 1, 3, 4); add(3, d, 10, 3); }                            // Seated Broad Jump (one set holding 10 lb)
  for (const d of [19, 12, 5]) add(4, d, 30, 1, 6);                                                 // Sprints: distance typed as weight
  for (const d of [210, 200]) add(5, d, 315, 3, 5);                                                 // Barbell Squat, older
  for (const d of [17, 10, 3]) { add(6, d, 0, 10); add(6, d, 50, 10, 3); }                          // Dumbbell Row, one set with no weight
  add(7, 900, 120, 10, 3);                                                                           // Lat Pulldown, before the window
  for (const d of [11, 4]) { add(8, d, 25, 5, 3); add(8, d, 0, 5); }                               // Pistol Squat holding weight
  add(8, 30, 1, 5, 2);
  logs.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  return {
    exercises: [
      { id: 1, name: 'Pull Up', type: 0, category: 'Back' }, { id: 2, name: 'Block Power Clean', type: 0, category: 'Back' },
      { id: 3, name: 'Seated Broad Jump', type: 0, category: 'Legs' }, { id: 4, name: 'Sprints', type: 0, category: 'Legs' },
      { id: 5, name: 'Barbell Squat', type: 0, category: 'Legs' }, { id: 6, name: 'Dumbbell Row', type: 0, category: 'Back' },
      { id: 7, name: 'Lat Pulldown', type: 0, category: 'Back' }, { id: 8, name: 'Pistol Squat', type: 0, category: 'Legs' },
    ],
    logs,
  };
};
const fnPlan = (s, data) => FN.planImport(s, data, { cutoff: ago(730) });

test('FitNotes plan: matches by name and by how sets were logged', () => {
  const s = seed();
  const plan = fnPlan(s, fnData());
  const row = name => plan.rows.find(r => r.fnName === name);
  ok(!row('Lat Pulldown'), 'history before the window is left out');
  eq([row('Pull Up').target, row('Pull Up').mode, row('Pull Up').active], ['ex-wpullup', 'bw_load', true], 'Pull Up');
  eq([row('Barbell Squat').target, row('Barbell Squat').active], ['ex-back-squat', false], 'Barbell Squat');
  const clean = row('Block Power Clean');
  eq([clean.target, clean.mode, clean.family, clean.region, clean.explosive], ['new', 'load', 'Clean variations', 'full', true], 'clean');
  ok(clean.equipment.includes('barbell'), 'clean needs a barbell');
  const bj = row('Seated Broad Jump');
  eq([bj.target, bj.mode, bj.family, bj.region, bj.explosive, bj.equipment.length], ['new', 'reps', 'Jumps', 'lower', true, 0], 'broad jump');
  eq([row('Sprints').mode, row('Sprints').family], ['distance', 'Sprints']);
  eq([row('Dumbbell Row').mode, row('Dumbbell Row').equipment], ['load', ['dumbbells']]);
  eq([row('Pistol Squat').target, row('Pistol Squat').mode], ['ex-pistol', 'bw_load']);
  ok(FN.willAdopt(s, row('Pistol Squat')), 'unused starter exercise switches to weighted');
});
test('FitNotes import: converts sets, guesses tiers, and a second import adds nothing', () => {
  const s = seed();
  const data = fnData();
  const plan = fnPlan(s, data);
  const sum = FN.applyImport(s, data, plan, { bodyweight: 235 });
  const inWindow = data.logs.filter(r => r.ex !== 7);
  eq(sum.sets, inWindow.length, 'every set in the window');
  eq(sum.sessions, new Set(inWindow.map(r => r.date)).size, 'one session per day');
  eq([sum.created, sum.matched], [4, 3], 'created vs matched');
  eq(sum.adopted, ['Pistol squat']);
  const sets = id => s.sets.filter(x => x.exerciseId === id);
  const pu = sets('ex-wpullup');
  eq(pu.filter(x => x.load === 0).length, 8, 'bodyweight pull-ups (0 and 1 lb) have no added load');
  eq(pu.filter(x => x.load === 53).length, 12);
  ok(pu.every(x => x.bw === 235));
  const row = s.exercises.find(e => e.name === 'Dumbbell Row');
  eq(sets(row.id).filter(x => x.load === undefined).length, 3, 'loaded lift with no weight entered: weight unknown');
  const sprint = s.exercises.find(e => e.name === 'Sprints');
  ok(sets(sprint.id).every(x => x.distance === 30), 'sprint distances');
  const clean = s.exercises.find(e => e.name === 'Block Power Clean');
  eq([clean.metric, clean.explosive, clean.region, clean.maxReps, clean.archived], ['load_reps', true, 'full', 5, false]);
  eq(sets(clean.id).filter(x => x.load === 225).every(x => x.tier === 'T1'), true, 'heavy doubles are T1');
  eq(sets(clean.id).filter(x => x.load === 135).every(x => x.tier === 'T3'), true, 'the light day is T3');
  eq(Math.round(L.estimatedMax(s, clean.id)), 240, 'light day does not drag the max');
  ok(sets(s.exercises.find(e => e.name === 'Seated Broad Jump').id).every(x => x.tier === 'JUMP'), 'jumps are their own category');
  eq(s.exercises.find(e => e.id === 'ex-pistol').metric, 'load_reps');
  ok(s.sessions.filter(x => x.source === 'imported').every(x => x.status === 'done' && !x.firstSetAt), 'imported sessions stay out of check-in stats');
  const m = sum.maxes.find(x => x.name === 'Block Power Clean');
  ok(m && Math.round(m.max) === 240 && !m.stale, 'summary max');
  ok(Math.round(sum.maxes.find(x => x.name === 'Weighted pull-up').added) === 82, 'pull-up max shown as added weight');
  // Again, with the same backup: nothing new.
  const before = { sets: s.sets.length, exercises: s.exercises.length, sessions: s.sessions.length };
  const plan2 = fnPlan(s, data);
  ok(plan2.rows.every(r => r.target !== 'new' && r.again), 'second import reuses the first one\'s choices');
  const sum2 = FN.applyImport(s, data, plan2, { bodyweight: 235 });
  eq([sum2.sets, sum2.skipped, sum2.created], [0, inWindow.length, 0]);
  eq({ sets: s.sets.length, exercises: s.exercises.length, sessions: s.sessions.length }, before);
});
test('FitNotes import: each family\'s usual choice follows what you do most, unless you use the current one here', () => {
  const s = seed();
  const data = fnData();
  const sum = FN.applyImport(s, data, fnPlan(s, data), { bodyweight: 235 });
  const clean = s.exercises.find(e => e.name === 'Block Power Clean');
  eq(s.families.find(f => f.id === 'fam-clean').defaultExerciseId, clean.id, 'clean family');
  eq(s.families.find(f => f.id === 'fam-jumps').defaultExerciseId, s.exercises.find(e => e.name === 'Seated Broad Jump').id, 'jumps family');
  ok(sum.defaults.some(d => d.includes('Block Power Clean')));
  const t = seed();
  done(t, 'ex-power-clean', 'T1', 2, 3, 40, 185); // Power clean logged in this app
  FN.applyImport(t, data, fnPlan(t, data), { bodyweight: 235 });
  eq(t.families.find(f => f.id === 'fam-clean').defaultExerciseId, 'ex-power-clean', 'your in-app choice stays');
});
test('T1 schemes are sets of 1-3, as GZCL defines them', () => {
  const s = seed();
  ok(L.schemeOptions(s, 'T1').every(sc => sc.reps <= 3), L.schemeOptions(s, 'T1').map(x => x.name).join(','));
  const old = seed();
  old.version = 6;
  old.schemes.find(x => x.id === 's-t1-3x5').tiers = ['T1'];
  ok(L.schemeOptions(migrate(old), 'T1').every(sc => sc.reps <= 3), 'upgrade moves 3x5 to T2');
});
test('FitNotes import: an exercise you already log here keeps how you log it', () => {
  const s = seed();
  done(s, 'ex-pistol', 'T3', 8, 3, 1);
  ok(!FN.guessMatch(s, { name: 'Pistol Squat' }, 'bw_load'), 'no silent switch for an exercise in use');
});
test('FitNotes import: imported sets this week count toward goals', () => {
  const s = seed();
  const data = fnData();
  FN.applyImport(s, data, fnPlan(s, data), { bodyweight: 235 });
  const wk = L.weekBounds(s);
  const thisWeek = s.sets.filter(x => x.src === 'fitnotes' && x.loggedAt >= wk.start && x.loggedAt < wk.end);
  ok(thisWeek.every(x => ['T1', 'T2', 'T3', 'JUMP'].includes(x.tier)), 'every imported set has a tier');
});

// ---------- suggested goals ----------
// Twelve weeks, three workouts a week: cleans + jumps + squats on day one, pull-ups + dips (+ extras) on day two, cleans + curls on day three.
const history = (extras = []) => {
  const s = seed();
  s.settings.bodyweight = 235;
  for (let w = 0; w < 12; w++) {
    const [a, b, c] = [7 * w + 5, 7 * w + 3, 7 * w + 1];
    done(s, 'ex-power-clean', 'T1', 2, 6, a, 225, `pc${a}`);
    done(s, 'ex-broad-jump', 'JUMP', 3, 4, a, null, `bj${a}`);
    done(s, 'ex-back-squat', 'T1', 3, 5, a, 315, `sq${a}`);
    done(s, 'ex-wpullup', 'T2', 6, 4, b, 45, `pu${b}`);
    done(s, 'ex-wdip', 'T1', 3, 5, b, 90, `dp${b}`);
    for (const id of extras) done(s, id, 'T3', 12, 3, b, null, `${id}${b}`);
    done(s, 'ex-power-clean', 'T1', 2, 6, c, 225, `pc${c}`);
    done(s, 'ex-db-curl', 'T3', 12, 3, c, 30, `cu${c}`);
  }
  return s;
};
const fam = (s, r) => s.families.find(f => f.id === r.familyId).name;

test('suggested goals: explosive first, GZCL tiers, about one heavy lift per workout', () => {
  const s = history();
  const g = G.suggestGoals(s);
  eq([g.workouts, Math.round(g.perWeek), g.heavyCap, g.capacity], [36, 3, 3, 9]);
  const row = (name, tier) => g.rows.find(r => fam(s, r) === name && r.tier === tier);
  const clean = row('Clean variations', 'T1');
  eq([clean.kind, clean.quota, clean.priority], ['power-lift', 2, 3], 'cleans: heavy power, twice a week, high priority');
  eq(g.rows[0], clean, 'listed first');
  eq(row('Clean variations', 'TECH')?.quota, 1, 'a technique goal for tired days');
  const jumps = row('Jumps', 'JUMP');
  eq([jumps.kind, jumps.priority, jumps.repMin, jumps.repMax], ['power', 3, 12, 20], 'jumps');
  eq(row('Squat pattern', 'T1')?.kind, 'strength', 'squats keep T1 (lower body first)');
  const dip = row('Dip', 'T2');
  ok(dip && dip.kind === 'support' && /room for 3 heavy/.test(dip.reason), 'dips move to T2 support: only 3 heavy slots');
  eq(row('Vertical pull', 'T2')?.kind, 'strength', 'moderate pull-ups stay T2');
  eq(row('Biceps (pump)', 'T3')?.kind, 'accessory');
  const chest = g.rows.find(r => r.kind === 'press');
  ok(chest && chest.priority === 1 && /Chest/.test(chest.reason), 'chest kept in at low priority');
  const heavy = g.rows.filter(r => r.include && r.tier === 'T1').reduce((t, r) => t + r.quota, 0);
  eq(heavy, 3, 'heavy sessions a week');
  ok(g.rows.filter(r => r.include).reduce((t, r) => t + r.quota, 0) <= g.capacity, 'fits the week');
});
test('suggested goals: a crowded week drops accessories before anything else', () => {
  const s = history(['ex-hanging-knee', 'ex-ring-facepull', 'ex-ring-curl']);
  const g = G.suggestGoals(s);
  const on = g.rows.filter(r => r.include);
  ok(on.reduce((t, r) => t + r.quota, 0) <= g.capacity, 'fits');
  ok(g.rows.filter(r => !r.include).every(r => r.kind === 'accessory'), 'only accessories unticked');
  ok(on.some(r => r.kind === 'power-lift') && on.some(r => r.kind === 'press'), 'explosive and chest stay');
  ok(g.rows.filter(r => !r.include).every(r => /unticked/.test(r.reason)), 'says why');
});
test('suggested goals: not enough history gives no suggestions', () => {
  const s = seed();
  done(s, 'ex-back-squat', 'T1', 3, 5, 2, 315);
  eq(G.suggestGoals(s).rows.length, 0);
});
test('suggested goals: replace, add without duplicates, and undo', () => {
  const s = history();
  const g = G.suggestGoals(s);
  const original = s.slots.map(x => x.id);
  const before = G.applyGoals(s, g.rows, 'replace');
  eq(before.map(x => x.id), original, 'previous goals returned for undo');
  eq(s.slots.length, g.rows.filter(r => r.include).length);
  ok(s.slots.some(x => x.tier === 'TECH') && s.slots.find(x => x.familyId === 'fam-jumps').repMin === 12);
  const n = s.slots.length;
  G.applyGoals(s, g.rows, 'add');
  eq(s.slots.length, n, 'adding the same goals again adds nothing');
});
test('with suggested goals, a tired day does technique cleans instead of heavy ones', () => {
  const s = history();
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  G.applyGoals(s, G.suggestGoals(s).rows, 'replace');
  const nextWeek = Date.now() + 7 * DAY; // this week's goals are already done in this history
  const r = L.buildSuggestion(s, ci({ fatigue: 4 }), nextWeek);
  ok(r.blocks.some(b => b.tier === 'TECH' && b.exerciseId === 'ex-power-clean'), 'technique cleans');
  ok(!r.blocks.some(b => b.tier !== 'TECH' && s.exercises.find(e => e.id === b.exerciseId).explosive), 'no explosive power work');
  const fresh = L.buildSuggestion(s, ci(), nextWeek);
  eq(fresh.blocks[0].exerciseId, 'ex-power-clean', 'fresh: power cleans first');
});
test('a heavy (T1) goal only uses lifts you have loaded, so it waits rather than becoming goblet squats', () => {
  const s = seed();
  const office = s.locations.find(l => l.id === 'loc-office');
  const basement = s.locations.find(l => l.id === 'loc-basement');
  eq(L.pickExercise(s, 'fam-squat', office, 'T1')?.id, 'ex-goblet', 'no history yet: anything loaded will do');
  done(s, 'ex-back-squat', 'T1', 3, 5, 3, 315);
  eq(L.pickExercise(s, 'fam-squat', office, 'T1'), null, 'office: no heavy squat available');
  eq(L.pickExercise(s, 'fam-squat', basement, 'T1')?.id, 'ex-back-squat');
  eq(L.pickExercise(s, 'fam-squat', office, 'T2')?.id, 'ex-goblet', 'moderate work can still use the goblet squat');
});
test('timed and distance sets count toward a goal, one per set', () => {
  const s = seed();
  s.exercises.push({ id: 'sprint', name: 'Sprints', familyId: 'fam-jumps', rank: 9, metric: 'distance', equipment: [], explosive: true, region: 'lower' });
  s.slots.find(x => x.id === 'sl-t2-jumps').repMin = 6;
  for (let i = 0; i < 6; i++) s.sets.push({ id: `sp${i}`, sessionId: 'x', blockId: 'b', exerciseId: 'sprint', tier: 'JUMP', distance: 30, reps: null, done: true, loggedAt: NOON(0) + i });
  eq(L.creditWeek(s).slots.get('sl-t2-jumps').filled, 1);
});

// ---------- supersets, extra time, energy ----------
test('Hyper Pro and leg attachment movements are accessories at the Basement, not the Office', () => {
  const s = seed();
  const ids = ['ex-nordic', 'ex-ghr', 'ex-seated-legcurl', 'ex-lying-legcurl', 'ex-back-ext-90', 'ex-back-ext', 'ex-reverse-hyper', 'ex-hip-thrust',
    'ex-sorensen', 'ex-belt-squat', 'ex-leg-ext', 'ex-reverse-nordic', 'ex-calf-raise', 'ex-ghd-situp', 'ex-trap3'];
  const get = id => s.exercises.find(e => e.id === id);
  ok(ids.every(get), 'all in the library');
  const [office, basement] = s.locations;
  ok(ids.every(id => L.isAvailable(get(id), basement) && !L.isAvailable(get(id), office)), 'Basement only');
  ok(ids.every(id => !get(id).explosive), 'none explosive');
  const pat = id => L.movementPattern(s, get(id));
  eq(['ex-nordic', 'ex-seated-legcurl', 'ex-back-ext', 'ex-reverse-hyper', 'ex-sorensen', 'ex-leg-ext', 'ex-reverse-nordic', 'ex-belt-squat', 'ex-calf-raise', 'ex-ghd-situp', 'ex-trap3'].map(pat),
    ['hinge', 'hinge', 'hinge', 'hinge', 'hinge', 'knee', 'knee', 'knee', 'calf', 'core', 'pull']);
  ok(L.pairScore(s, get('ex-back-squat'), get('ex-seated-legcurl')) === 3 && L.pairScore(s, { name: 'Romanian deadlift', familyId: null }, get('ex-leg-ext')) === 3, 'squat with leg curls, RDL with leg extensions');
});
test('v7 data gets the Hyper Pro movements without doubling ones you already have', () => {
  const s = seed();
  s.version = 7;
  const hyperIds = new Set(s.exercises.filter(e => e.equipment.includes('hyper-pro')).map(e => e.id));
  s.exercises = s.exercises.filter(e => !hyperIds.has(e.id));
  s.families = s.families.filter(f => !['fam-hams', 'fam-hinge', 'fam-quads', 'fam-calves'].includes(f.id));
  s.equipment = s.equipment.filter(e => e !== 'hyper-pro' && e !== 'leg-developer');
  for (const l of s.locations) l.equipment = l.equipment.filter(e => e !== 'hyper-pro' && e !== 'leg-developer');
  s.families.push({ id: 'my-hams', name: 'Hamstrings', defaultExerciseId: 'my-nordic' });
  s.exercises.push({ id: 'my-nordic', name: '20 Nordic Curls', familyId: 'my-hams', rank: 1, metric: 'reps', equipment: [] });
  s.exercises.push({ id: 'my-ghr', name: 'Glute-Ham Raise', familyId: 'my-hams', rank: 2, metric: 'reps', equipment: [] });
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  ok(m.locations.find(l => l.id === 'loc-basement').equipment.includes('leg-developer'), 'gear at the Basement');
  eq(m.exercises.filter(e => /glute-?ham/i.test(e.name)).length, 1, 'no second GHR');
  eq(m.exercises.find(e => e.id === 'my-ghr').equipment, ['hyper-pro'], 'your GHR now needs the Hyper Pro');
  eq(m.families.filter(f => f.name === 'Hamstrings').length, 1, 'your Hamstrings family is reused');
  eq(m.exercises.find(e => e.name === 'Seated leg curl').familyId, 'my-hams');
  eq(m.families.find(f => f.id === 'my-hams').defaultExerciseId, 'my-nordic', 'your usual choice stays');
  ok(m.exercises.some(e => e.id === 'ex-leg-ext') && m.families.some(f => f.id === 'fam-quads'), 'new families where needed');
  const again = migrate(structuredClone(m));
  eq(again.exercises.length, m.exercises.length, 'idempotent');
});
test('movement patterns from names', () => {
  const s = seed();
  const pat = name => L.movementPattern(s, { name, familyId: null });
  const expect = { 'Back squat': 'knee', 'Nordic curl': 'hinge', 'Leg curl': 'hinge', 'Block Rdl': 'hinge', 'Calf raise': 'calf',
    'Hanging leg raise': 'core', 'Weighted pull-up': 'pull', 'Barbell row': 'pull', 'DB curl': 'pull', 'Ring face pull': 'pull',
    'Weighted ring dip': 'push', 'Telle extension': 'push', 'Push-up': 'push', 'Leg extension': 'knee', 'Back extension': 'hinge',
    'Power clean': 'full', 'Seated broad jump': 'knee', 'Lateral raise': 'push' };
  for (const [n, p] of Object.entries(expect)) eq(pat(n), p, n);
});
test('upper body pairs with its antagonist, lower body with its complement', () => {
  const s = seed();
  const e = (name, extra = {}) => ({ name, familyId: null, ...extra });
  const score = (m, p) => L.pairScore(s, e(m), e(p));
  ok(score('Weighted pull-up', 'Telle extension') === 3 && score('Weighted ring dip', 'DB curl') === 3, 'push with pull');
  eq(score('Weighted pull-up', 'Barbell row'), 0, 'not pull with pull');
  ok(score('Back squat', 'Nordic curl') === 3 && score('Block Rdl', 'Leg extension') === 3, 'squat with hamstrings, hinge with quads');
  eq(score('Back squat', 'Goblet squat'), 0, 'not squat with squat');
  ok(score('Back squat', 'Calf raise') === 2 && score('Back squat', 'Hanging leg raise') === 2, 'calves and core fit');
  ok(score('Back squat', 'Nordic curl') > score('Back squat', 'DB curl'), 'a complement beats a different region');
  eq(L.pairScore(s, e('Seated broad jump', { explosive: true }), e('Nordic curl')), 0, 'jumps keep the legs fresh');
  ok(L.pairScore(s, e('Power clean', { explosive: true }), e('Hanging leg raise')) === 3, 'core with cleans');
});
test('superset idea for heavy squats is core or leg work that balances the squat, no barbell', () => {
  const s = seed();
  const p = L.suggestPair(s, ci(), s.exercises.find(e => e.id === 'ex-back-squat'), { excludeFamilies: ['fam-squat'] });
  ok(p, 'an idea');
  ok(['core', 'hinge', 'calf'].includes(L.movementPattern(s, p.exercise)) && !p.exercise.equipment.includes('barbell'), p.exercise.name);
});
test('a goal\'s main lift is never a superset idea, but its easier variations can be', () => {
  const s = seed();
  const rdl = { name: 'Romanian deadlift', familyId: null, region: 'lower' };
  const p = L.suggestPair(s, ci(), rdl);
  ok(p && p.exercise.id !== 'ex-back-squat', p?.exercise.name);
  ok(['knee', 'core'].includes(L.movementPattern(s, p.exercise)), `quad work or core balances the hinge: ${p?.exercise.name}`);
  ok(L.pairScore(s, rdl, s.exercises.find(e => e.id === 'ex-pistol')) === 3, 'pistols are a top match for a hinge');
});
test('superset idea for pull-ups is pushing work or core', () => {
  const s = seed();
  const p = L.suggestPair(s, ci(), s.exercises.find(e => e.id === 'ex-wpullup'), { excludeFamilies: ['fam-vpull'] });
  ok(p && ['push', 'core'].includes(L.movementPattern(s, p.exercise)), p?.exercise.name);
});
test('superset idea for cleans is core or upper body', () => {
  const s = seed();
  const p = L.suggestPair(s, ci(), s.exercises.find(e => e.id === 'ex-power-clean'), { excludeFamilies: ['fam-clean'] });
  ok(p && (p.exercise.familyId === 'fam-core' || p.exercise.region === 'upper'), p?.exercise.name);
});
test('a T3 goal already met today is not the superset pick', () => {
  const s = seed();
  const sq = s.exercises.find(e => e.id === 'ex-back-squat');
  ok(/open T3 goal/.test(L.suggestPair(s, ci(), sq, { excludeFamilies: ['fam-squat'] }).why), 'open core goal mentioned');
  done(s, 'ex-hanging-knee', 'T3', 12, 3, 0);
  const p = L.suggestPair(s, ci(), sq, { excludeFamilies: ['fam-squat'] });
  ok(p && !/open T3 goal/.test(p.why), `${p?.exercise.name}: ${p?.why}`);
});
test('extra time adds goal work from families not already in the workout', () => {
  const s = seed();
  const famOfB = b => s.exercises.find(e => e.id === b.exerciseId).familyId;
  const fams = L.buildSuggestion(s, ci({ minutes: 20 })).blocks.map(famOfB);
  const more = L.buildSuggestion(s, ci({ minutes: 20 }), Date.now(), { excludeFamilies: fams });
  ok(more.blocks.length > 0, 'something added');
  ok(more.blocks.every(b => !fams.includes(famOfB(b))), 'no repeats');
});
test('tired reasons talk about energy (5 fresh), not fatigue', () => {
  const s = seed();
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  const r = L.powerReadiness(s, ci({ fatigue: 5 }), s.exercises.find(e => e.id === 'ex-broad-jump'));
  ok(r.reasons.some(x => /energy 1/.test(x)), r.reasons.join());
});

test('T3s superset with each other; main lifts stay free; an odd T3 makes a giant set', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  const blk = (id, tier, exerciseId) => ({ id, tier, exerciseId });
  const two = [blk('m', 'T1', 'ex-back-squat'), blk('p', 'T2', 'ex-wpullup'), blk('a', 'T3', 'ex-db-curl'), blk('c', 'T3', 'ex-hanging-knee')];
  L.pairT3s(s, two);
  eq(two.map(b => b.pairOf ?? null), [null, null, null, 'a'], 'T1 and T2 free, the two T3s together');
  const three = [blk('m', 'T1', 'ex-back-squat'), blk('a', 'T3', 'ex-db-curl'), blk('c', 'T3', 'ex-hanging-knee'), blk('f', 'T3', 'ex-ring-facepull')];
  L.pairT3s(s, three);
  eq(three.map(b => b.pairOf ?? null), [null, null, 'a', 'a'], 'three T3s: one giant set');
  const lone = [blk('m', 'T1', 'ex-back-squat'), blk('p', 'T2', 'ex-wpullup'), blk('u', 'T3', 'ex-air-squat')];
  L.pairT3s(s, lone);
  eq(lone[2].pairOf, 'p', 'a single T3 joins a main lift it does not compete with');
  const four = [blk('a', 'T3', 'ex-db-curl'), blk('f', 'T3', 'ex-ring-facepull'), blk('t', 'T3', 'ex-db-oh-tri'), blk('k', 'T3', 'ex-hanging-knee')];
  L.pairT3s(s, four);
  eq(four.map(b => b.pairOf ?? null), [null, null, 'a', 'f'], 'curls pair with triceps (antagonists), face pulls with core');
  const added = [...two, blk('d', 'T3', 'ex-dead-bug')];
  L.pairT3s(s, added);
  eq(added.at(-1).pairOf, 'a', 'a T3 added later joins the T3 superset as a giant set');
  const r = L.buildSuggestion(s, ci({ minutes: 90 }));
  ok(r.blocks.filter(b => b.tier === 'T3').every(b => b.pairOf || r.blocks.some(x => x.pairOf === b.id)), 'every suggested T3 is grouped');
  ok(L.restCompatible(s, ex('ex-power-clean'), ex('ex-ring-facepull')) && !L.restCompatible(s, ex('ex-power-clean'), ex('ex-air-squat')));
});

// ---------- mobility ----------
test('mobility starter library: your 4 routines, 16 exercises, 9 Garage Strength drills and the McGill Big 3, outside the strength library', () => {
  const s = seed();
  eq([s.mobility.routines.length, s.mobility.exercises.length], [7, 52]); // (with foot strength: 7 exercises, a routine; Mash & flow: 17, a routine)
  ok(s.mobility.routines.every(r => r.items.length === ({ 'mobr-mcgill-big3': 3, 'mobr-foot': 7, 'mobr-mash-flow': 17 }[r.id] ?? 4) && r.items.every(id => s.mobility.exercises.some(e => e.id === id))), 'routines resolve');
  ok(s.mobility.exercises.filter(e => e.id.startsWith('mob-mcgill-')).every(e => /^https:\/\/www\.youtube\.com\//.test(e.video)), 'Big 3 videos');
  ok(s.mobility.exercises.every(e => e.parts.length && e.parts.every(p => M.BODY_PARTS.includes(p))), 'body parts');
  ok(!s.exercises.some(e => e.id.startsWith('mob-')), 'not in the strength library');
  const ex = id => s.mobility.exercises.find(e => e.id === id);
  eq(M.doseText(ex('mob-elephant-walk')), '3 × 10/side');
  eq(M.doseText(ex('mob-couch-stretch')), '3 × 45s/side');
  eq(M.doseText(ex('mob-horse-stance')), '4 × 30–45s');
  eq(M.doseText(ex('mob-jefferson-curl')), '3 × 6 · 4s down / 2s hold');
  eq(M.doseText(ex('mob-psoas-lift')), '3 × 10–12/side · 1s pause at top');
  ok(M.videoSearch('kneesovertoesguy elephant walk').startsWith('https://www.youtube.com/results?search_query=kneesovertoesguy%20elephant%20walk'));
});
test('mobility by body part: least recently done first, one per part, no repeats', () => {
  const s = seed();
  const parts = ['Adductors', 'Hamstrings'];
  const first = M.suggestForParts(s, parts);
  eq(first.length, 2);
  const ex = id => s.mobility.exercises.find(e => e.id === id);
  ok(ex(first[0]).parts.includes('Adductors') && first.some(id => ex(id).parts.includes('Hamstrings')), first.join());
  // Log the first pick: next time something else comes first for adductors.
  const item = M.newItem(s, ex(first[0]));
  item.sets[0].done = true; item.sets[0].at = Date.now();
  s.mobility.sessions.push({ id: 'm1', day: L.dayKey(), startedAt: Date.now(), status: 'done', items: [item] });
  ok(M.suggestForParts(s, ['Adductors'])[0] !== first[0], 'rotates to a move not done lately');
  ok(!M.suggestForParts(s, ['Adductors'], [first[0]]).includes(first[0]), 'excluded stays out');
  const ranked = M.rankForParts(s, ['Adductors', 'Hamstrings']);
  ok(ranked[0].hits === 2, 'a move covering both parts ranks first');
});
test('mobility logs: last time, prefilled loads, week summary, workouts count too', () => {
  const s = seed();
  const jc = s.mobility.exercises.find(e => e.id === 'mob-jefferson-curl');
  const a = M.newItem(s, jc);
  eq(a.sets.map(x => x.reps), [6, 6, 6]);
  a.sets[0] = { ...a.sets[0], done: true, at: Date.now() - DAY, load: 88, extra: '35+25+25' };
  a.note = 'tight hamstrings';
  s.mobility.sessions.push({ id: 'm1', day: L.dayKey(Date.now() - DAY), startedAt: Date.now() - DAY, status: 'done', items: [a] });
  const b = M.newItem(s, jc);
  eq([b.sets[0].load, b.sets[0].extra], [88, '35+25+25'], 'prefilled from last time');
  const last = M.lastFor(s, jc.id, b.id);
  eq(M.itemText(jc, last.item, 'lb'), '88 lb × 6 · Deficit (cm) 35+25+25');
  eq(last.item.note, 'tight hamstrings');
  const hang = s.mobility.exercises.find(e => e.id === 'mob-bar-hang');
  const c = M.newItem(s, hang);
  c.sets[0] = { ...c.sets[0], done: true, at: Date.now() };
  s.sessions.push({ id: 'w1', day: L.dayKey(), status: 'done', blocks: [], mobility: [c] });
  const wk = L.weekBounds(s);
  const sum = M.weekSummary(s, wk.start, wk.end);
  ok(sum.parts.includes('Shoulders') && sum.parts.includes('Lats'), 'workout mobility counts');
  ok(L.creditWeek(s).slots.size === s.slots.length && !L.creditWeek(s).assign.size, 'mobility never touches strength goals');
});
test('v8 data gets the mobility suite and keeps everything else', () => {
  const s = seed();
  s.version = 8;
  delete s.mobility;
  s.plans.push({ id: 'p', name: 'mine', items: [] });
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  eq(m.mobility.routines.length, 8, 'the four routines, McGill Big 3, THP daily isos (v27), foot strength (v34) and Mash & flow (v37)');
  ok(m.plans.some(p => p.id === 'p'));
  const again = migrate(structuredClone(m));
  eq(again.mobility.exercises.length, 54, 'idempotent (16 plus the 9 Garage Strength drills, the Big 3, the 2 THP holds, the 7 foot exercises and the 17 of Mash & flow)');
});

test('v28: the McGill Big 3 joins existing mobility, reusing one you already have by name', () => {
  const s = seed();
  s.version = 27;
  s.mobility.exercises = s.mobility.exercises.filter(e => !e.id.startsWith('mob-mcgill-'));
  s.mobility.routines = s.mobility.routines.filter(r => r.id !== 'mobr-mcgill-big3');
  s.mobility.exercises.push({ ...s.mobility.exercises[0], id: 'mine', name: 'McGill Bird-Dog' });
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  eq(m.mobility.routines.find(r => r.id === 'mobr-mcgill-big3').items, ['mob-mcgill-curl-up', 'mob-mcgill-side-plank', 'mine']);
  eq(m.mobility.exercises.filter(e => /mcgill/i.test(e.name)).length, 3);
  const again = migrate(structuredClone(m));
  eq(again.mobility.exercises.length, m.mobility.exercises.length);
});

test('deficit RDL is a hamstring exercise with a weekly T2 goal', () => {
  const s = seed();
  const rdl = s.exercises.find(e => e.id === 'ex-deficit-rdl');
  eq([rdl.familyId, rdl.metric, rdl.region, rdl.explosive], ['fam-hams', 'load_reps', 'lower', false]);
  const goal = s.slots.find(x => x.exerciseId === 'ex-deficit-rdl');
  eq([goal.familyId, goal.tier, goal.quota], ['fam-hams', 'T2', 1]);
  eq(L.slotFor(s, rdl, 'T2')?.id, goal.id, 'its T2 sets count toward the goal');
  eq(L.slotFor(s, s.exercises.find(e => e.id === 'ex-nordic'), 'T2'), null, 'Nordics don\'t stand in for it');
  const loc = id => s.locations.find(l => l.id === id);
  eq(L.pickExercise(s, 'fam-hams', loc('loc-basement'), 'T2', 'ex-deficit-rdl')?.id, 'ex-deficit-rdl');
  eq(L.pickExercise(s, 'fam-hams', loc('loc-office'), 'T2', 'ex-deficit-rdl'), null, 'needs the barbell');
  const res = L.buildSuggestion(s, ci({ minutes: 90 }));
  ok(res.scored.some(c => c.slot.id === goal.id), 'scored for a basement session');
});
test('v9 data gets deficit RDLs and the T2 goal, reusing what you already have', () => {
  const s = seed();
  s.version = 9;
  s.exercises = s.exercises.filter(e => e.id !== 'ex-deficit-rdl');
  s.slots = s.slots.filter(x => x.id !== 'sl-t2-hams');
  const m = migrate(structuredClone(s));
  eq(m.version, CURRENT_VERSION);
  const rdl = m.exercises.find(e => e.id === 'ex-deficit-rdl');
  ok(rdl && rdl.familyId === 'fam-hams', 'added to Hamstrings');
  ok(m.slots.some(x => x.exerciseId === rdl.id && x.tier === 'T2'), 'goal added');
  const again = migrate(structuredClone(m));
  eq(again.exercises.filter(e => e.id === 'ex-deficit-rdl').length, 1, 'idempotent exercise');
  eq(again.slots.filter(x => x.exerciseId === 'ex-deficit-rdl').length, 1, 'idempotent goal');
  // Imported from FitNotes as "Deficit RDL" in its own family: that one gets the goal, no duplicate.
  const t = structuredClone(s);
  t.families.push({ id: 'f-imp', name: 'Romanian deadlift', defaultExerciseId: 'x-imp' });
  t.exercises.push({ ...rdl, id: 'x-imp', name: 'Deficit RDL', familyId: 'f-imp' });
  const n = migrate(t);
  ok(!n.exercises.some(e => e.id === 'ex-deficit-rdl'), 'no duplicate exercise');
  eq(n.slots.filter(x => x.exerciseId === 'x-imp').map(x => [x.familyId, x.tier]), [['f-imp', 'T2']]);
  // No Hamstrings family at all: it comes back with the RDL as its usual exercise.
  const u = structuredClone(s);
  u.families = u.families.filter(f => f.id !== 'fam-hams');
  u.exercises = u.exercises.filter(e => e.familyId !== 'fam-hams');
  const w = migrate(u);
  eq(w.families.find(f => f.id === 'fam-hams')?.defaultExerciseId, 'ex-deficit-rdl');
});

test('warm-up sets never count: max, goals, target load, heavy work', () => {
  const s = seed();
  const warm = (load, reps, tier = 'T1') => s.sets.push({ id: L.uid(), sessionId: 'w', blockId: 'b', exerciseId: 'ex-back-squat', tier, load, reps, done: true, warmup: true, loggedAt: NOON(0), bw: 235 });
  warm(135, 5); warm(225, 3); warm(275, 1);
  eq(L.estimatedMax(s, 'ex-back-squat'), null, 'no max from warm-ups');
  eq(L.lastLoad(s, 'ex-back-squat'), null, 'no target load from warm-ups');
  ok(![...L.creditWeek(s).slots.values()].some(r => r.days.size), 'no goal credit');
  eq(L.readinessSummary(s, ci()).heavy, [], 'warm-ups aren\'t heavy work');
  done(s, 'ex-back-squat', 'T1', 3, 5, 0, 300);
  ok(Math.round(L.estimatedMax(s, 'ex-back-squat')) === 330 && L.lastLoad(s, 'ex-back-squat') === 300, 'working sets still do');
});

test('focused workouts: upper and lower from the whole library, explosive first when fresh', () => {
  const s = seed();
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  const names = res => res.blocks.map(b => `${b.tier} ${s.exercises.find(e => e.id === b.exerciseId).name}`);
  const region = id => s.exercises.find(e => e.id === id).region;
  const pat = id => L.movementPattern(s, s.exercises.find(e => e.id === id));
  const lower = L.buildFocus(s, ci({ minutes: 60, jumps: true }), { region: 'lower', explosive: true });
  ok(lower.blocks.length >= 4, names(lower).join(', '));
  const first = s.exercises.find(e => e.id === lower.blocks[0].exerciseId);
  ok(first.explosive && first.region === 'lower' && lower.blocks[0].tier === 'JUMP', `jumps first when asked for: ${names(lower)}`);
  ok(lower.blocks.some(b => b.tier === 'T1'), 'a heavy main lift');
  ok(lower.blocks.every(b => ['lower', 'full'].includes(region(b.exerciseId)) || pat(b.exerciseId) === 'core'), `lower only: ${names(lower)}`);
  ok(lower.blocks.some(b => b.tier === 'T3') && lower.blocks.filter(b => b.tier === 'T3').every(b => b.pairOf || lower.blocks.some(x => x.pairOf === b.id)), 'T3s grouped');
  ok(lower.minutesUsed <= 60, 'fits the time');
  const upper = L.buildFocus(s, ci({ minutes: 60 }), { region: 'upper' });
  ok(upper.blocks.every(b => ['push', 'pull', 'core'].includes(pat(b.exerciseId))), `upper only: ${names(upper)}`);
  // Main lifts come from your T1/T2 goal families: at the Basement that's pressing (the pull-up goals need the Office bar),
  // so no chest-supported row stands in as a T2; at the Office it's push and pull.
  const goalFams = new Set(s.slots.filter(sl => sl.tier === 'T1' || sl.tier === 'T2').map(sl => sl.familyId));
  ok(upper.blocks.filter(b => b.tier === 'T1' || b.tier === 'T2').every(b => goalFams.has(s.exercises.find(e => e.id === b.exerciseId).familyId)), `main lifts from goal families: ${names(upper)}`);
  const office = L.buildFocus(s, ci({ minutes: 60, locationId: 'loc-office' }), { region: 'upper' });
  ok(new Set(office.blocks.filter(b => b.tier !== 'T3').map(b => pat(b.exerciseId))).size === 2, `push and pull main lifts at the Office: ${names(office)}`);
  ok(!upper.blocks.some(b => s.exercises.find(e => e.id === b.exerciseId).explosive), 'no explosive work unless asked');
  // Power work leads with a family you have goals for: cleans, not jerks, until you add a jerk goal.
  const upx = L.buildFocus(s, ci({ minutes: 60 }), { region: 'upper', explosive: true });
  eq(upx.blocks[0].exerciseId, 'ex-power-clean');
  const withJerks = structuredClone(s);
  withJerks.slots.push({ id: 'sl-jerk', familyId: 'fam-jerk', tier: 'T2', quota: 1, priority: 2 });
  eq(L.buildFocus(withJerks, ci({ minutes: 60 }), { region: 'upper', explosive: true }).blocks[0].exerciseId, 'gs-split-jerk', 'jerks lead upper days once they are a goal');
  // Tired: explosive work becomes technique and the main lift drops to T2.
  const tired = L.buildFocus(s, ci({ minutes: 60, fatigue: 5 }), { region: 'lower', explosive: true });
  eq(tired.blocks[0].tier, 'TECH');
  ok(!tired.blocks.some(b => b.tier === 'T1'), `no T1 when tired: ${names(tired)}`);
  // Accessories only (for + Time), nothing from families already in the workout.
  const more = L.buildFocus(s, ci({ minutes: 20 }), { region: 'lower', accessoriesOnly: true }, Date.now(), { excludeFamilies: ['fam-hams'] });
  ok(more.blocks.length && more.blocks.every(b => b.tier === 'T3' && s.exercises.find(e => e.id === b.exerciseId).familyId !== 'fam-hams'), names(more).join(', '));
});
test('T2 power work comes in sets of 2-3 on a minute\'s rest, not sets of 5', () => {
  const s = seed();
  const clean = s.exercises.find(e => e.id === 'ex-power-clean');
  const slot = s.slots.find(x => x.id === 'sl-t2-clean');
  for (const fatigue of [1, 3, 5]) {
    const sc = L.pickScheme(s, 'T2', clean, 60, ci({ fatigue }), L.slotDose(s, slot));
    ok(sc.reps <= 3 && sc.restSec === 60 && sc.sets * sc.reps >= 20, `energy ${6 - fatigue}: ${sc.name}`);
  }
  const squat = s.exercises.find(e => e.id === 'ex-front-squat');
  ok(L.pickScheme(s, 'T2', squat, 60, ci({ fatigue: 1 })).reps >= 5, 'fresh strength work still gets its volume');
  eq(L.pickScheme(s, 'T2', squat, 60, ci({ fatigue: 5 })).name, '10×2', 'tired: low reps, many sets');
  const old = seed(); old.version = 12; old.schemes = old.schemes.filter(x => !['s-t2-10x2', 's-t2-10x3'].includes(x.id));
  const m = migrate(old);
  ok(['s-t2-10x2', 's-t2-10x3'].every(id => m.schemes.some(x => x.id === id && x.tiers.join() === 'T2' && x.restSec === 60)), 'v13 adds them');
});
test('a tired day fills leftover minutes with sets, never more reps per set', () => {
  const s = seed();
  const rdl = s.exercises.find(e => e.id === 'ex-deficit-rdl');
  const six = s.schemes.find(x => x.id === 's-t2-6x4');
  const blocks = [{ id: 'a', tier: 'T2', exerciseId: rdl.id, schemeId: six.id, slotId: 'sl-t2-hams' }];
  L.stretchToFit(s, blocks, 30, ci({ fatigue: 5 }));
  const tired = s.schemes.find(x => x.id === blocks[0].schemeId);
  ok(tired.reps <= 4 && tired.minutes > six.minutes, `tired: ${tired.name}`);
  const fresh = [{ id: 'a', tier: 'T2', exerciseId: rdl.id, schemeId: six.id, slotId: 'sl-t2-hams' }];
  L.stretchToFit(s, fresh, 30, ci({ fatigue: 1 }));
  ok(s.schemes.find(x => x.id === fresh[0].schemeId).minutes > six.minutes, 'fresh: any bigger scheme');
});
test('the starter Basement is a barbell setup; the upgrade fixes an untouched one and leaves an edited one', () => {
  const s = seed();
  const base = s.locations.find(l => l.id === 'loc-basement');
  ok(['barbell', 'rack', 'bench', 'dumbbells', 'box', 'hyper-pro'].every(eq => base.equipment.includes(eq)), base.equipment.join());
  ok(!['kettlebell', 'dip-belt', 'pullup-bar', 'rings', 'dip-station'].some(eq => base.equipment.includes(eq)), base.equipment.join());
  const old = seed(); old.version = 16;
  old.locations.find(l => l.id === 'loc-basement').equipment = ['barbell', 'rack', 'bench', 'dumbbells', 'kettlebell', 'dip-belt', 'pullup-bar', 'rings', 'dip-station', 'bands', 'ab-wheel', 'box', 'hyper-pro', 'leg-developer', 'cable'];
  eq(migrate(old).locations.find(l => l.id === 'loc-basement').equipment, ['barbell', 'rack', 'bench', 'dumbbells', 'bands', 'ab-wheel', 'box', 'hyper-pro', 'leg-developer', 'cable', 'assault-bike'], 'and v23 adds the bike');
  const edited = seed(); edited.version = 16;
  edited.locations.find(l => l.id === 'loc-basement').equipment = ['barbell', 'rack', 'pullup-bar'];
  eq(migrate(edited).locations.find(l => l.id === 'loc-basement').equipment, ['barbell', 'rack', 'pullup-bar', 'assault-bike'], 'yours is kept (plus the bike)');
});
test('a heavy day adds one of your T1 lifts, trained heavy least recently and not right after heavy work there; jumps and cleans don\'t use up the two T2 lifts', () => {
  const s = seed();
  const wk = L.weekBounds(s);
  const fri = wk.start + 4 * DAY + 17 * 3600e3;
  // Monday to Thursday: every goal met; heavy squats Monday and heavy pull-ups Tuesday.
  s.slots.forEach((sl, d) => {
    const ex = (L.pickExercise(s, sl.familyId, s.locations[1], sl.tier, sl.exerciseId) ?? L.pickExercise(s, sl.familyId, s.locations[0], sl.tier, sl.exerciseId)); // pull-ups and dips are at the Office
    const day = sl.tier === 'T1' ? (sl.familyId === 'fam-squat' ? 0 : 1) : 2 + (d % 2);
    for (let q = 0; q < sl.quota; q++) for (let i = 0; i < 6; i++) {
      s.sets.push({ id: L.uid(), sessionId: `h${d}${q}`, blockId: `h${d}${q}`, exerciseId: ex.id, tier: sl.tier, load: 100, reps: sl.tier === 'T3' ? 12 : 5,
        done: true, loggedAt: wk.start + (day + q) * DAY + 9 * 3600e3 + i, bw: 200, countsManual: true, countsToward: sl.id });
    }
  });
  const ex = id => s.exercises.find(e => e.id === id);
  const r = L.buildSuggestion(s, ci({ minutes: 75, fatigue: 2, intent: 'heavy' }), fri);
  const names = r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
  const t1 = r.blocks.filter(b => b.tier === 'T1').map(b => ex(b.exerciseId));
  eq(t1.length, 1, names);
  eq(t1[0].id, 'ex-back-squat', `your T1 lift trained heavy least recently (squats Monday, pull-ups Tuesday): ${names}`);
  // Heavy lower-body work yesterday: the heavy lift is the pull-up instead.
  const sore = structuredClone(s);
  for (let i = 0; i < 5; i++) sore.sets.push({ id: L.uid(), sessionId: 'thu', blockId: 'thu', exerciseId: 'ex-front-squat', tier: 'T1', load: 225, reps: 3,
    done: true, loggedAt: fri - DAY + i, bw: 200 });
  const r2 = L.buildSuggestion(sore, ci({ minutes: 75, fatigue: 2, intent: 'heavy' }), fri);
  eq(r2.blocks.filter(b => b.tier === 'T1').map(b => b.exerciseId), [], 'after heavy squats yesterday: no pull-up bar in the Basement, so no heavy lift');
  const r3 = L.buildSuggestion(sore, ci({ locationId: 'loc-office', minutes: 75, fatigue: 2, intent: 'heavy' }), fri);
  eq(r3.blocks.filter(b => b.tier === 'T1').map(b => b.exerciseId), ['ex-wpullup'], 'at the Office it is the pull-up');
  // Two at the Basement: your T2-goal families there are hinge and push (squats took the T1; pull-ups and dips need the Office).
  eq(r.blocks.filter(b => b.tier === 'T2' && !ex(b.exerciseId).explosive).length, 2, `fresh 75 minutes: the T2 strength lifts your goals allow here: ${names}`);
  ok(r.minutesUsed >= 70, `uses the 75 minutes: ${r.minutesUsed}`);
  const tired = L.buildSuggestion(s, ci({ minutes: 75, fatigue: 4, intent: 'heavy' }), fri);
  ok(!tired.blocks.some(b => b.tier === 'T1'), 'tired: no heavy lift added');
});
test('review fixes: + Time sees the session, heavy fill needs a max, one strength lift per pattern, T3s grouped, never over time', () => {
  const s = seed();
  s.settings.bodyweight = 200;
  const wk = L.weekBounds(s);
  const log = (id, tier, scheme, load, day, h) => {
    const sc = s.schemes.find(x => x.id === scheme);
    for (let i = 0; i < sc.sets; i++) s.sets.push({ id: L.uid(), sessionId: `r${id}${day}`, blockId: `r${id}${day}`, exerciseId: id, tier, schemeId: scheme,
      load, reps: sc.reps, done: true, loggedAt: wk.start + day * DAY + h * 3600e3 + i * 120e3, bw: 200 });
  };
  log('ex-back-ext', 'T3', 's-t3-4x12', 25, -6, 18);
  log('ex-back-squat', 'T1', 's-t1-5x3', 315, 0, 18);
  log('ex-wpullup', 'T1', 's-t1-5x3', 45, 1, 18);
  const thu = wk.start + 3 * DAY + 17.5 * 3600e3;
  const ex = id => s.exercises.find(e => e.id === id);
  const strength = b => (b.tier === 'T1' || b.tier === 'T2') && !ex(b.exerciseId).explosive;
  for (const c of [{ locationId: 'loc-office', minutes: 45, lean: null }, { locationId: 'loc-basement', minutes: 60, lean: 'lower' }]) {
    const r = L.buildSuggestion(s, ci({ ...c, fatigue: 1, intent: 'heavy' }), thu);
    const names = r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
    ok(r.blocks.filter(b => b.tier === 'T1').every(b => L.estimatedMax(s, b.exerciseId) != null), `heavy fill only uses lifts with a max: ${names}`);
    const pats = r.blocks.filter(strength).map(b => L.movementPattern(s, ex(b.exerciseId)));
    eq(new Set(pats).size, pats.length, `one strength lift per pattern: ${names}`);
    ok(r.minutesUsed <= c.minutes, `${r.minutesUsed} of ${c.minutes} min`);
    // + Time three times: the session's heavy lift is seen, so no second T1.
    const fams = r.blocks.map(b => ex(b.exerciseId).familyId);
    for (let i = 0; i < 3; i++) {
      const more = L.buildSuggestion(s, ci({ ...c, minutes: 30, fatigue: 1, intent: 'heavy' }), thu, { excludeFamilies: fams, sessionBlocks: r.blocks });
      r.blocks.push(...more.blocks); fams.push(...more.blocks.map(b => ex(b.exerciseId).familyId));
    }
    ok(r.blocks.filter(b => b.tier === 'T1' && strength(b)).length <= 1, `+ Time adds no second heavy lift: ${r.blocks.filter(b => b.tier === 'T1').map(b => ex(b.exerciseId).name)}`);
  }
  // Ten sets of 2-3 stay out of a fresh day's strength work, even after 3×10 was just used.
  log('ex-front-squat', 'T2', 's-t2-3x10', 185, 2, 9);
  ok(L.pickScheme(s, 'T2', ex('ex-front-squat'), 60, ci({ fatigue: 1 })).reps >= 4, 'fresh T2 after 3×10 is not 10×3');
  const blocks = [{ id: 'x', tier: 'T2', exerciseId: 'ex-front-squat', schemeId: 's-t2-3x10' }];
  L.stretchToFit(s, blocks, 12, ci({ fatigue: 1 }));
  eq(blocks[0].schemeId, 's-t2-3x10', 'a fresh stretch never turns 3×10 into 10×2');
  // Office, short and tired: every T3 in a superset, within the time.
  const office = L.buildSuggestion(seed(), ci({ locationId: 'loc-office', minutes: 20, fatigue: 5, lean: 'lower' }));
  ok(office.blocks.filter(b => b.tier === 'T3').every(b => b.pairOf || office.blocks.some(x => x.pairOf === b.id)) && office.minutesUsed <= 20,
    office.blocks.map(b => `${b.tier} ${b.exerciseId}${b.pairOf ? '~' : ''}`).join(', '));
  // Focused workouts never run over, whatever the length.
  for (const minutes of [45, 60, 90]) for (const region of ['upper', 'lower']) for (const intent of ['auto', 'sweat']) {
    const f = L.buildFocus(s, ci({ minutes, intent, fatigue: 3 }), { region, explosive: true }, thu);
    ok(L.blocksMinutes(s, f.blocks) <= minutes + 1e-9, `${region} focus ${intent} ${minutes} min: ${L.blocksMinutes(s, f.blocks)}`);
  }
  // v13 keeps a T2 10×2 you already had instead of adding a duplicate.
  const old = seed(); old.version = 12; old.schemes = old.schemes.filter(x => !['s-t2-10x2', 's-t2-10x3'].includes(x.id));
  old.schemes.find(x => x.id === 's-t1-10x2').tiers.push('T2');
  eq(migrate(old).schemes.filter(x => x.tiers.includes('T2') && x.sets === 10 && x.reps === 2).length, 1, 'no duplicate 10×2');
});
test('extra heavy work sticks to your T1 goals\' lifts; support work tries your T2 goals\' lifts first', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  const t1Core = ['ex-back-squat', 'ex-wpullup'];
  const t2Chosen = s.slots.filter(sl => sl.tier === 'T2').map(sl => sl.exerciseId ?? s.families.find(f => f.id === sl.familyId).defaultExerciseId);
  const wk = L.weekBounds(s);
  // Every goal met Monday to Wednesday.
  s.slots.forEach((sl, d) => {
    const e = (L.pickExercise(s, sl.familyId, s.locations[1], sl.tier, sl.exerciseId) ?? L.pickExercise(s, sl.familyId, s.locations[0], sl.tier, sl.exerciseId)); // pull-ups and dips are at the Office
    for (let q = 0; q < sl.quota; q++) for (let i = 0; i < 6; i++) s.sets.push({ id: L.uid(), sessionId: `c${d}${q}`, blockId: `c${d}${q}`, exerciseId: e.id, tier: sl.tier,
      load: 100, reps: sl.tier === 'T3' ? 12 : 5, done: true, loggedAt: wk.start + ((d + q) % 3) * DAY + 9 * 3600e3 + i, bw: 200, countsManual: true, countsToward: sl.id });
  });
  const fri = wk.start + 4 * DAY + 17 * 3600e3;
  const heavy = L.buildSuggestion(s, ci({ minutes: 75, fatigue: 2, intent: 'heavy' }), fri);
  const names = r => r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
  const t1 = heavy.blocks.filter(b => b.tier === 'T1' && !ex(b.exerciseId).explosive);
  ok(t1.length === 1 && t1Core.includes(t1[0].exerciseId), `heavy day: one of your T1 lifts, ${names(heavy)}`);
  const t2 = heavy.blocks.filter(b => b.tier === 'T2' && !ex(b.exerciseId).explosive);
  ok(t2.some(b => t2Chosen.includes(b.exerciseId)), `support work includes a T2 goal's lift: ${names(heavy)}`);
  for (const region of ['upper', 'lower']) {
    const f = L.buildFocus(s, ci({ minutes: 60 }), { region }, fri);
    const ft1 = f.blocks.filter(b => b.tier === 'T1' && !ex(b.exerciseId).explosive);
    ok(ft1.every(b => t1Core.includes(b.exerciseId)), `${region} focus: heavy work is a T1 goal's lift, ${names(f)}`);
  }
  // No T1 lift for this half: the main lift is T2, not a new heavy lift.
  const upperOnly = structuredClone(s);
  upperOnly.slots = upperOnly.slots.filter(sl => !(sl.tier === 'T1' && sl.familyId === 'fam-squat'));
  const lower = L.buildFocus(upperOnly, ci({ minutes: 60 }), { region: 'lower' }, fri);
  ok(!lower.blocks.some(b => b.tier === 'T1' && !upperOnly.exercises.find(e => e.id === b.exerciseId).explosive)
    && lower.notes.some(n => /none of your T1 lifts/.test(n)), `lower focus with no lower T1 goal: ${lower.blocks.map(b => b.tier + ' ' + b.exerciseId).join(', ')}`);
  // No T1 goals at all: heavy work can still be any lift you've loaded.
  const noT1 = structuredClone(s);
  noT1.slots = noT1.slots.filter(sl => sl.tier !== 'T1');
  const any = L.buildSuggestion(noT1, ci({ minutes: 75, fatigue: 2, intent: 'heavy' }), fri);
  ok(any.blocks.filter(b => b.tier === 'T1').every(b => L.estimatedMax(noT1, b.exerciseId) != null), 'without T1 goals, a heavy lift needs a max');
});
test('long sessions fill their time, with a second exercise from a family already in when new ones run out', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  for (const minutes of [60, 90]) {
    for (const intent of ['easy', 'auto']) {
      const r = L.buildSuggestion(s, ci({ minutes, intent, fatigue: 3 }));
      ok(r.minutesUsed >= minutes - 8 && r.minutesUsed <= minutes, `${intent} ${minutes} min suggestion: ${r.minutesUsed}`);
      ok(new Set(r.blocks.map(b => b.exerciseId)).size === r.blocks.length, 'no exercise twice');
    }
    for (const region of ['upper', 'lower']) {
      const f = L.buildFocus(s, ci({ minutes, intent: 'easy', fatigue: 3 }), { region });
      ok(f.minutesUsed >= minutes - 8 && L.blocksMinutes(s, f.blocks) <= minutes, `easy ${region} focus ${minutes} min: ${f.minutesUsed}`);
    }
  }
  // + Time on a focused workout never repeats an exercise already in it.
  const f = L.buildFocus(s, ci({ minutes: 60 }), { region: 'upper' });
  const more = L.buildFocus(s, ci({ minutes: 30 }), { region: 'upper', accessoriesOnly: true }, Date.now(),
    { excludeFamilies: f.blocks.map(b => ex(b.exerciseId).familyId), sessionBlocks: f.blocks });
  ok(more.blocks.length && more.blocks.every(b => !f.blocks.some(x => x.exerciseId === b.exerciseId)), more.blocks.map(b => ex(b.exerciseId).name).join(', '));
});
test('automatic T1/T2 picks never use accessories (no T2 clamp curls); a goal you name still does', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  // Goals like an import's: heavy squats, pump work for pull-ups, upper back and arms; incline T2 yesterday.
  s.slots = [
    { id: 'g-sq', familyId: 'fam-squat', exerciseId: 'ex-back-squat', tier: 'T1', quota: 1, priority: 3 },
    { id: 'g-pu', familyId: 'fam-vpull', tier: 'T3', quota: 2, priority: 2 },
    { id: 'g-ub', familyId: 'fam-upperback', tier: 'T3', quota: 2, priority: 1 },
    { id: 'g-arms', familyId: 'fam-arms', tier: 'T3', quota: 2, priority: 1 },
  ];
  done(s, 'ex-back-squat', 'T1', 3, 5, 5, 315);
  done(s, 'ex-incline-bench', 'T2', 8, 3, 1, 155);
  const bad = [];
  for (const locationId of ['loc-basement', 'loc-office']) for (const intent of ['auto', 'heavy', 'sweat']) for (const lean of [null, 'upper', 'lower']) for (const fatigue of [1, 3]) {
    const c = ci({ locationId, minutes: 60, fatigue, intent, lean });
    const r = L.buildSuggestion(s, c);
    for (const b of r.blocks) if ((b.tier === 'T1' || b.tier === 'T2') && !['main', 'power'].includes(ex(b.exerciseId).role)) bad.push(`${JSON.stringify(c)}: ${b.tier} ${ex(b.exerciseId).name}`);
    for (const region of ['upper', 'lower']) for (const excl of [[], ['fam-vpull', 'fam-dip', 'fam-incline', 'fam-press', 'fam-ohp', 'fam-squat', 'fam-hinge', 'fam-hams']]) {
      const f = L.buildFocus(s, c, { region }, Date.now(), { excludeFamilies: excl });
      for (const b of f.blocks) if ((b.tier === 'T1' || b.tier === 'T2') && !['main', 'power'].includes(ex(b.exerciseId).role)) bad.push(`focus ${region} ${excl.length}: ${b.tier} ${ex(b.exerciseId).name}`);
    }
  }
  eq(bad, [], 'accessories at T1/T2');
  const r = L.buildSuggestion(s, ci({ minutes: 60, fatigue: 3 }));
  const pu = r.blocks.find(b => b.slotId === 'g-pu');
  ok(!pu || !ex(pu.exerciseId).equipment.includes('dip-belt'), `a T3 pull-up goal uses an unweighted move: ${pu && ex(pu.exerciseId).name}`);
  // Your own goal for an unarchived accessory at T2 still works.
  ex('gs-clamp-curls').archived = false;
  s.slots.push({ id: 'g-clamp', familyId: 'fam-grip', exerciseId: 'gs-clamp-curls', tier: 'T2', quota: 1, priority: 3 });
  ok(L.buildSuggestion(s, ci({ minutes: 60, fatigue: 1 })).blocks.some(b => b.exerciseId === 'gs-clamp-curls' && b.tier === 'T2'), 'named T2 goal honoured');
  // Roles: reviewed for the library, guessed for your own exercises, kept by the upgrade.
  eq([ex('gs-clamp-curls').role, ex('ex-back-squat').role, ex('gs-no-feet-snatch').role, ex('ex-box-jump').role], ['accessory', 'main', 'technique', 'power']);
  eq([L.guessRole('Cable lateral raise'), L.guessRole('Barbell row'), L.guessRole('Pogo hops', 'reps', true), L.guessRole('Hammer curl')], ['accessory', 'main', 'power', 'accessory']);
  eq(L.movementPattern(s, ex('gs-clamp-curls')), null, 'grip curls are not a pull');
  const old = seed(); old.version = 13;
  for (const e of old.exercises) { delete e.role; delete e.pattern; }
  old.exercises.find(e => e.id === 'ex-db-curl').role = 'main'; // a role you set yourself is kept
  old.exercises.push({ id: 'mine', name: 'Cable wrist curl', familyId: 'fam-arms', rank: 99, metric: 'load_reps', equipment: [] });
  const m = migrate(old);
  eq([m.exercises.find(e => e.id === 'gs-clamp-curls').role, m.exercises.find(e => e.id === 'ex-db-curl').role, m.exercises.find(e => e.id === 'mine').role, m.exercises.find(e => e.id === 'gs-clamp-curls').pattern],
    ['accessory', 'main', 'accessory', null]);
});
test('a tested 1RM sets T1/T2 loads for 16 weeks; stronger sets still win; an old or undated one only fills in', () => {
  const s = seed();
  const sq = s.exercises.find(e => e.id === 'ex-back-squat');
  eq(L.estimatedMax(s, sq.id), null, 'nothing yet');
  sq.testedMax = { load: 350, at: Date.now() - 7 * DAY };
  eq(L.estimatedMax(s, sq.id), 350);
  eq(L.maxSource(s, sq.id), 'tested');
  done(s, sq.id, 'T2', 8, 3, 2, 225); // lighter T2 work (e1RM ~285) doesn't drag it down
  eq(L.estimatedMax(s, sq.id), 350, 'tested max is a floor');
  done(s, sq.id, 'T1', 3, 5, 1, 345); // e1RM ~380: stronger sets win
  ok(L.estimatedMax(s, sq.id) > 370 && L.maxSource(s, sq.id) === 'sets', String(L.estimatedMax(s, sq.id)));
  const t1 = s.schemes.find(x => x.id === 's-t1-5x3');
  const old = seed(); const osq = old.exercises.find(e => e.id === 'ex-back-squat');
  osq.testedMax = { load: 400, at: Date.now() - 20 * 7 * DAY };
  eq(L.estimatedMax(old, osq.id), 400, 'old one fills in with no sets');
  done(old, osq.id, 'T1', 3, 5, 1, 300);
  ok(L.estimatedMax(old, osq.id) < 400, 'older than 16 weeks: your sets decide');
  ok(L.targetLoad(s, sq, 'T1', t1) > 300, 'T1 loads come from it');
  // Weighted bodyweight lifts: the max is added load, bodyweight on top.
  const wp = s.exercises.find(e => e.id === 'ex-wpullup');
  wp.testedMax = { load: 90, at: Date.now() };
  eq(L.estimatedMax(s, wp.id), null, 'needs your bodyweight');
  s.settings.bodyweight = 200;
  eq(L.estimatedMax(s, wp.id), 290);
  // v15 turns an old starting max into an undated tested one.
  const v14 = seed(); v14.version = 14;
  for (const e of v14.exercises) delete e.testedMax;
  v14.exercises.find(e => e.id === 'ex-front-squat').startMax = 275;
  const m = migrate(v14);
  eq([m.exercises.find(e => e.id === 'ex-front-squat').testedMax, m.exercises.find(e => e.id === 'ex-front-squat').startMax], [{ load: 275, at: null }, null]);
  eq(L.estimatedMax(m, 'ex-front-squat'), 275);
});
test('the week budget: minutes your goals take, room for more T2/T3, from your settings or check-ins', () => {
  const s = seed();
  const b = G.weekBudget(s);
  eq([b.workouts, b.minutes, b.total], [3, 45, 135], 'a starting guess with no history');
  eq(b.count, { T1: 2, T2: 4, T3: 8, TECH: 2, JUMP: 2, COND: 1 }, 'T3: upper back, biceps, triceps, core');
  ok(Math.abs(b.used - (2 * b.cost.T1 + 4 * b.cost.T2 + 8 * b.cost.T3 + 2 * b.cost.TECH + 2 * b.cost.JUMP + b.cost.COND)) < 1e-9);
  s.settings.week = { workouts: 5, minutes: 60 };
  const b2 = G.weekBudget(s);
  eq(b2.total, 300);
  ok(b2.addT2 === Math.floor(b2.room / b2.cost.T2) && b2.addT3 > b2.addT2 && b2.addT2 >= 8, JSON.stringify(b2));
  eq(b2.guide, { T1: [2, 5], T2: [5, 10], T3: [10, 20] });
  // From check-ins: 8 workouts in 4 weeks, 60 minutes each.
  const h = seed();
  for (let i = 0; i < 8; i++) h.sessions.push({ id: `w${i}`, checkinAt: Date.now() - (i * 3 + 1) * DAY, firstSetAt: Date.now() - (i * 3 + 1) * DAY + 60e3, minutes: 60, blocks: [] });
  const b3 = G.weekBudget(h);
  eq([b3.workouts, b3.minutes, b3.fromHistory.workouts], [2, 60, true]);
});
test('fresh days get a third (or fourth) T2 before more than 4-6 T3s; tired days stay at two', () => {
  const s = seed();
  s.slots = []; // what the fill step itself chooses, with no goals taking the time
  const ex = id => s.exercises.find(e => e.id === id);
  for (const [minutes, t2, t3cap] of [[45, 2, 4], [60, 3, 4], [90, 3, 6]]) {
    const r = L.buildSuggestion(s, ci({ minutes, fatigue: 1, intent: 'auto' }));
    const str = r.blocks.filter(b => b.tier === 'T2' && !ex(b.exerciseId).explosive).length;
    const t3 = r.blocks.filter(b => b.tier === 'T3').length;
    const names = r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
    ok(str >= Math.min(t2, 3) && t3 <= t3cap, `${minutes} min fresh: ${str} T2 strength, ${t3} T3: ${names}`);
    ok(r.minutesUsed >= minutes - 8, `${minutes} min filled: ${r.minutesUsed}`);
  }
  const tired = L.buildSuggestion(s, ci({ minutes: 60, fatigue: 4 }));
  ok(tired.blocks.filter(b => b.tier === 'T2' && !ex(b.exerciseId).explosive).length <= 2, 'tired: no more than two T2 strength lifts');
});
test('wrecked short day: at most one T2, the rest T3s; regenerate rotates the library picks', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  for (const lean of ['lower', 'upper', 'either']) {
    for (const fatigue of [5, 4]) {
      const r = L.buildSuggestion(s, ci({ minutes: 30, fatigue, lean }));
      const names = r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
      ok(r.blocks.filter(b => b.tier === 'T2').length <= 1, `${lean}, energy ${6 - fatigue}: one T2 at most: ${names}`);
      if (!r.blocks.some(b => b.tier === 'T1' || b.tier === 'TECH')) ok(r.blocks.filter(b => b.tier === 'T3').length >= 2, `${lean}, energy ${6 - fatigue}: a bunch of T3s: ${names}`); // an urgent heavy goal may still take the slot
      ok(r.minutesUsed <= 30 && r.minutesUsed >= 22, `fills the half hour: ${r.minutesUsed}`);
    }
  }
  const sig = r => r.blocks.map(b => b.exerciseId).join();
  const base = L.buildSuggestion(s, ci({ minutes: 75, fatigue: 3, lean: 'lower' }));
  const sigs = new Set([sig(base)]);
  for (let v = 1; v <= 4; v++) sigs.add(sig(L.buildSuggestion(s, { ...ci({ minutes: 75, fatigue: 3, lean: 'lower' }), variant: v })));
  ok(sigs.size >= 2, 'regenerating gives different workouts');
  const again = L.buildSuggestion(s, { ...ci({ minutes: 75, fatigue: 3, lean: 'lower' }), variant: 2 });
  eq(sig(again), sig(L.buildSuggestion(s, { ...ci({ minutes: 75, fatigue: 3, lean: 'lower' }), variant: 2 })), 'same variant, same workout');
  ok(again.minutesUsed >= 67 && again.minutesUsed <= 75, `regenerated workout still fills the time: ${again.minutesUsed}`);
});
test('chosen mix: the T2/T3 counts you ask for, for the half you lean toward, within the time', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  const c = { locationId: s.locations[1].id, minutes: 60, fatigue: 3, intent: 'auto', lean: 'lower' };
  const r = L.buildMix(s, c, { T1: 0, T2: 1, T3: 6 });
  const n = t => r.blocks.filter(b => b.tier === t).length;
  eq([n('T1'), n('T2'), n('T3')], [0, 1, 6]);
  ok(r.blocks.every(b => L.bodyRegion(s, ex(b.exerciseId)) !== 'upper'), 'lower lean: no upper-body blocks');
  ok(r.minutesUsed <= 60, `within the time: ${r.minutesUsed}`);
  const tight = L.buildMix(s, { ...c, minutes: 20 }, { T1: 0, T2: 1, T3: 10 });
  ok(tight.minutesUsed <= 20 && tight.notes.some(x => /^Only/.test(x)), 'what does not fit is dropped and said so');
});
test('mix regenerate swaps exercises and allows two knee-dominant lifts (e.g. lunges + squats)', () => {
  const s = seed();
  const c = { locationId: s.locations[1].id, minutes: 60, fatigue: 2, intent: 'auto', lean: 'lower' };
  const first = L.buildMix(s, c, { T1: 0, T2: 2, T3: 4 });
  const ids = r => r.blocks.map(b => b.exerciseId);
  eq(first.blocks.filter(b => b.tier === 'T2').length, 2, '2 T2s');
  eq(first.blocks.filter(b => b.tier === 'T3').length, 4, '4 T3s');
  const fams = [...new Set(first.blocks.map(b => s.exercises.find(e => e.id === b.exerciseId)?.familyId).filter(Boolean))];
  const next = L.buildMix(s, { ...c, variant: 1 }, { T1: 0, T2: 2, T3: 4 }, Date.now(), { avoidExercises: ids(first), avoidFamilies: fams });
  const overlap = ids(next).filter(id => ids(first).includes(id));
  ok(overlap.length < ids(first).length && ids(next).join() !== ids(first).join(), `regenerate swaps picks: ${ids(next)}`);
  // Two knee-dominant lifts (e.g., squat variation + lunge) can coexist in a lower mix when hinge/cleans are avoided.
  const avoidFams = s.families.filter(f => /hinge|hamstring|clean/i.test(f.name)).map(f => f.id);
  const twoKnee = L.buildMix(s, c, { T1: 0, T2: 2, T3: 2 }, Date.now(), { avoidFamilies: avoidFams });
  const kneeT2s = twoKnee.blocks.filter(b => b.tier === 'T2' && L.movementPattern(s, s.exercises.find(e => e.id === b.exerciseId)) === 'knee');
  eq(kneeT2s.length, 2, `two knee T2s allowed: ${twoKnee.blocks.filter(b => b.tier === 'T2').map(b => b.exerciseId)}`);
});
test('rerollBlock swaps one block cleanly without repeating session exercises or tried IDs', () => {
  const s = seed();
  const c = ci({ minutes: 60, fatigue: 2, lean: 'lower' });
  const built = L.buildMix(s, c, { T1: 0, T2: 2, T3: 4 });
  const sess = { ...c, blocks: built.blocks };
  const target = sess.blocks.find(b => b.tier === 'T2');
  const first = L.rerollBlock(s, sess, target, [target.exerciseId]);
  ok(first && first.exercise.id !== target.exerciseId, 'reroll picks a different exercise');
  ok(!sess.blocks.some(b => b.exerciseId === first.exercise.id), 'does not duplicate an exercise already in session');
  const second = L.rerollBlock(s, sess, target, [target.exerciseId, first.exercise.id]);
  ok(second && second.exercise.id !== first.exercise.id && second.exercise.id !== target.exerciseId, 'second reroll avoids tried IDs');
  // rerollOptions returns a bounded, familiar-first list of choices.
  done(s, 'ex-bss', 'T2', 3, 8, 5, 95);
  const opts = L.rerollOptions(s, sess, target, { limit: 6 });
  ok(opts.length >= 2 && opts.length <= 6 && opts.every(o => o.exercise.id !== target.exerciseId && !sess.blocks.some(b => b.exerciseId === o.exercise.id)), 'bounded unique list');
  ok(opts.some(o => o.exercise.id === 'ex-bss' && o.lastAt != null), 'familiar logged exercise surfaces with lastAt');
});
test('buildMix with pinnedSlots: pinned goals go in locked, count toward mix totals, and untapped goals stay eligible', () => {
  const s = seed();
  const c = { locationId: s.locations[1].id, minutes: 60, fatigue: 2, intent: 'auto', lean: 'lower' };
  const res = L.buildMix(s, c, { T1: 0, T2: 2, T3: 4 }, Date.now(), { pinnedSlots: ['sl-t2-jumps', 'sl-t2-clean'] });
  const j = res.blocks.filter(b => b.tier === 'JUMP');
  const t2 = res.blocks.filter(b => b.tier === 'T2');
  const t3 = res.blocks.filter(b => b.tier === 'T3');
  eq(j.length, 1, 'pinned JUMP goal included even without Add jumps');
  ok(j[0].locked, 'pinned JUMP block is locked');
  eq(t2.length, 2, `pinned T2 counts toward the 2 T2 total: ${t2.map(b => b.exerciseId)}`);
  ok(t2.some(b => b.slotId === 'sl-t2-clean' && b.locked), 'pinned clean is included and locked');
  ok(t2.some(b => b.slotId !== 'sl-t2-clean' && !b.locked), 'second T2 auto-filled unlocked');
  eq(t3.length, 4, '4 T3s filled');
});
test('jumps are their own category: only with Add jumps, one block, never a T2, toward the jumps goal', () => {
  const s = seed();
  const ex = b => s.exercises.find(e => e.id === b.exerciseId);
  for (const [minutes, fatigue, lean, intent] of [[30, 1, 'lower', 'auto'], [45, 3, 'either', 'easy'], [60, 5, 'upper', 'auto'], [90, 2, 'lower', 'heavy']]) {
    const c = ci({ minutes, fatigue, lean, intent });
    const label = `${minutes} min, energy ${6 - fatigue}, ${lean}, ${intent}`;
    for (const r of [L.buildSuggestion(s, c), L.buildFocus(s, c, { region: 'lower', explosive: true }), L.buildMix(s, c, { T1: 0, T2: 1, T3: 4 })]) {
      ok(!r.blocks.some(b => L.isJump(ex(b))), `${label}: no jumps unless asked: ${r.blocks.map(b => ex(b).name)}`);
    }
    for (const r of [L.buildSuggestion(s, { ...c, jumps: true }), L.buildFocus(s, { ...c, jumps: true }, { region: 'upper' }), L.buildMix(s, { ...c, jumps: true }, { T1: 0, T2: 1, T3: 4 })]) {
      const j = r.blocks.filter(b => L.isJump(ex(b)));
      ok(j.length === 1 && j[0].tier === 'JUMP' && j[0].slotId === 'sl-t2-jumps', `${label}: one JUMP block toward the goal: ${r.blocks.map(b => `${b.tier} ${ex(b).name}`)}`);
      ok(r.minutesUsed <= minutes, `${label}: within the time`);
      ok(s.schemes.find(x => x.id === j[0].schemeId).tiers.includes('JUMP'), 'a jump scheme');
    }
  }
  // Goal met this week: jumps still come in when you ask for them.
  for (let d = 0; d < 2; d++) s.sets.push(...Array.from({ length: 4 }, (_, i) => ({ id: `j${d}${i}`, sessionId: `j${d}`, blockId: `j${d}`, exerciseId: 'ex-broad-jump', tier: 'JUMP', reps: 4, done: true, loggedAt: L.weekBounds(s).start + d * DAY + i })));
  eq(L.creditWeek(s).slots.get('sl-t2-jumps').filled, 2);
  ok(L.buildSuggestion(s, ci({ minutes: 45, jumps: true })).blocks.some(b => b.tier === 'JUMP'), 'jumps when asked, goal or not');
});
test('review fixes: jumps off never set the bar for other goals; a regenerated mix counts what you started', () => {
  const s = seed();
  s.slots = s.slots.filter(x => ['sl-t2-jumps', 'sl-t3-arms'].includes(x.id));
  const r = L.buildSuggestion(s, ci({ minutes: 30, lean: 'lower' }), Date.now(), { fill: false });
  ok(r.blocks.some(b => b.slotId === 'sl-t3-arms'), `the upper T3 goal isn't dropped against the (off) jumps goal: ${JSON.stringify(r.scored.map(c => [c.slot.id, c.note]))}`);
  const t = seed();
  const c = ci({ minutes: 45, lean: 'lower' });
  const first = L.buildMix(t, c, { T1: 0, T2: 1, T3: 6 });
  const kept = first.blocks.filter(b => b.tier === 'T2').concat(first.blocks.filter(b => b.tier === 'T3').slice(0, 2));
  const again = L.buildMix(t, { ...c, minutes: 25, variant: 1 }, { T1: 0, T2: 1, T3: 6 }, Date.now(), { sessionBlocks: kept, excludeFamilies: kept.map(b => t.exercises.find(e => e.id === b.exerciseId).familyId) });
  eq(again.blocks.filter(b => b.tier === 'T2').length, 0, 'the T2 you started counts');
  ok(again.blocks.filter(b => b.tier === 'T3').length <= 4, 'four more T3s at most');
});
test('a 30-minute upper + explosive Basement day never makes pump work (chest-supported rows) a T2; jumps take no time', () => {
  const s = seed();
  const ex = b => s.exercises.find(e => e.id === b.exerciseId);
  // Pressing was heavy yesterday, so the main lift is T2, and the pull-up goals need the Office bar.
  s.slots.push({ id: 'sl-t1-ohp', familyId: 'fam-ohp', exerciseId: 'gs-z-press', tier: 'T1', quota: 1, priority: 3 });
  done(s, 'gs-z-press', 'T1', 3, 5, 1, 135);
  for (const lean of [null, 'upper']) for (const fatigue of [1, 2, 3]) {
    const r = L.buildFocus(s, ci({ minutes: 30, fatigue, lean }), { region: 'upper', explosive: true });
    const names = r.blocks.map(b => `${b.tier} ${ex(b).name}`).join(', ');
    ok(!r.blocks.some(b => (b.tier === 'T1' || b.tier === 'T2') && ex(b).familyId === 'fam-upperback'), `no upper-back T2: ${names}`);
    const withJumps = L.buildFocus(s, ci({ minutes: 30, fatigue, lean, jumps: true }), { region: 'upper', explosive: true });
    eq(withJumps.minutesUsed, r.minutesUsed, `jumps don't use the time: ${withJumps.blocks.map(b => `${b.tier} ${ex(b).name}`)}`);
    ok(withJumps.blocks.some(b => b.tier === 'JUMP'), 'jumps still there');
  }
  eq(L.blocksMinutes(s, [{ tier: 'JUMP', schemeId: 's-j-5x3' }]), 0);
  eq(G.tierCost(s, 'JUMP'), 0, 'the week budget leaves jumps out');
});
test('setup: a new user starts with nothing picked; setting up again starts from your goals', () => {
  const s = seed();
  const d = O.startDraft(s);
  eq([d.t1, d.t2, d.power, d.pump], [{}, {}, {}, {}]);
  eq(O.buildSlots(s, d), []);
  s.settings.onboarded = true;
  ok(Object.keys(O.startDraft(s).t1).length === 2, 'your own (here the starter) goals when you set up again');
});
test('setup: a starter pick your gear hides (weighted dips, no dip station) is never saved as a goal', () => {
  const s = seed();
  s.settings.onboarded = true; // set up again, starting from the starter goals
  const d = O.startDraft(s);
  ok('ex-wdip' in d.t2, 'the starter has a weighted-dip T2');
  const shown = O.strengthChoices(s, d).flatMap(([, l]) => l.map(e => e.id));
  ok(!shown.includes('ex-wdip'), 'not offered: no location has a dip station');
  ok(!('ex-wdip' in O.picks(s, d, 't2')), 'left out of the picks you see');
  ok(!O.buildSlots(s, d).some(sl => sl.exerciseId === 'ex-wdip'), 'and of the saved goals');
  d.locations[0].equipment.push('dip-station');
  ok(O.buildSlots(s, d).some(sl => sl.exerciseId === 'ex-wdip' && sl.tier === 'T2'), 'back once a location has the gear');
});
test('workout time counts warm-ups and the changeover to each exercise (Settings → You), not jumps', () => {
  const s = seed();
  const sc = id => s.schemes.find(x => x.id === id).minutes;
  eq(L.blockMinutes(s, { tier: 'T1', schemeId: 's-t1-5x3' }), sc('s-t1-5x3') + 5 + 2, 'heavy: ramp-up and changeover');
  eq(L.blockMinutes(s, { tier: 'T2', schemeId: 's-t2-3x8' }), sc('s-t2-3x8') + 2 + 2);
  // A superset partner's sets go in the other's rest: half a minute a set, half the changeover.
  eq(L.blockMinutes(s, { tier: 'T3', schemeId: 's-t3-3x15', pairOf: 'x' }), 3 * L.SUPERSET_SET + 2 / 2, 'a superset partner');
  eq(L.blockMinutes(s, { tier: 'JUMP', schemeId: 's-j-4x3' }), 0);
  // 45 minutes, lower, energy 4, jumps: the jumps plus three or four exercises, not six.
  const r = L.buildSuggestion(s, ci({ minutes: 45, fatigue: 2, lean: 'lower', jumps: true }));
  const names = r.blocks.map(b => `${b.tier} ${s.exercises.find(e => e.id === b.exerciseId).name}`).join(', ');
  ok(r.blocks.some(b => b.tier === 'JUMP') && r.blocks.filter(b => b.tier !== 'JUMP').length <= 4 && r.minutesUsed <= 45, `${r.minutesUsed} min: ${names}`);
  s.settings.changeover = 0;
  ok(Math.abs(L.blocksMinutes(s, r.blocks) - (r.minutesUsed - 2 * r.blocks.filter(b => b.tier !== 'JUMP').reduce((n, b) => n + (b.pairOf ? 0.5 : 1), 0))) < 1, 'the setting is the changeover per exercise');
});
test('progression: every prescribed rep at a load last time means +increment next time; short means the same load', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  const sc = id => s.schemes.find(x => x.id === id);
  const log = (exerciseId, tier, schemeId, load, reps, daysAgo, sessionId) => reps.forEach((r, i) => s.sets.push({ id: L.uid(), sessionId, blockId: sessionId,
    exerciseId, tier, schemeId, load, reps: r, done: true, loggedAt: NOON(daysAgo) + i, bw: 200 }));
  log('ex-back-squat', 'T1', 's-t1-5x3', 300, [3, 3, 3, 3, 3], 7, 'a');
  const squat = ex('ex-back-squat');
  eq(L.targetLoad(s, squat, 'T1', sc('s-t1-5x3')), 305, 'every rep at 300: 305');
  const p = L.progression(s, squat, 'T1', sc('s-t1-5x3'));
  ok(p.up && p.last.load === 300 && p.last.complete);
  eq(L.progression(s, squat, 'T1', sc('s-t1-6x2')), null, 'another rep scheme: from your max instead');
  eq(L.progression(s, squat, 'T1', sc('s-t1-5x3'), NOON(-70)), null, 'ten weeks later: from your max again');
  log('ex-back-squat', 'T1', 's-t1-5x3', 305, [3, 3, 3, 2, 2], 3, 'b');
  eq(L.targetLoad(s, squat, 'T1', sc('s-t1-5x3')), 305, 'two reps short at 305: 305 again');
  eq(L.lastOutcome(s, 'ex-back-squat', 'T1').short, 2);
  // The reps count in total, however they're split: 8 doubles and a set of 4 is a full 10×2.
  log('ex-power-clean', 'T2', 's-t2-10x2', 190, [2, 2, 2, 2, 2, 2, 2, 2, 4], 2, 'pc');
  const pc = L.lastOutcome(s, 'ex-power-clean', 'T2');
  eq([pc.complete, pc.short], [true, 0], '20 reps of 20');
  eq(L.targetLoad(s, ex('ex-power-clean'), 'T2', sc('s-t2-10x2')), 195, 'so up, not 190 again');
  // A big AMRAP that only makes up for missed sets is one step, not two.
  const s2 = seed();
  [2, 2, 2, 2, 7].forEach((r, i) => s2.sets.push({ id: L.uid(), sessionId: 'am', blockId: 'am', exerciseId: 'ex-back-squat', tier: 'T1', schemeId: 's-t1-5x3',
    load: 300, reps: r, done: true, loggedAt: NOON(3) + i, bw: 200, ...(i === 4 ? { amrap: true } : {}) }));
  eq(L.progression(s2, s2.exercises.find(e => e.id === 'ex-back-squat'), 'T1', s2.schemes.find(x => x.id === 's-t1-5x3')).steps, 1, 'made-up reps: +5, not +10');
  // Today's own sets don't count as last time while you're doing it.
  log('ex-back-squat', 'T1', 's-t1-5x3', 305, [3, 3, 3, 3, 3], 0, 'today');
  eq(L.targetLoad(s, squat, 'T1', sc('s-t1-5x3'), NOON(0) - 1), 305, 'during today: still 305');
  eq(L.targetLoad(s, squat, 'T1', sc('s-t1-5x3')), 310, 'next time: 310');
  // T2 is tracked on its own: +5 from its own last time, not a jump to what the heavy squats imply.
  log('ex-back-squat', 'T2', 's-t2-3x8', 225, [8, 8, 8], 2, 'c');
  eq(L.targetLoad(s, squat, 'T2', sc('s-t2-3x8')), 230);
  // The suggestion keeps last time's scheme for a T1/T2 lift so it can progress (no variety swap to 6×2).
  eq(L.pickScheme(s, 'T1', squat, 60, ci({ fatigue: 2 }))?.id, 's-t1-5x3', 'same scheme as last time');
  // AMRAP last set: prescribed to double the reps is +5, more than double is +10, short of prescribed is the same load.
  const amrap = (last, daysAgo, id) => { log('ex-front-squat', 'T1', 's-t1-6x3', 200, [3, 3, 3, 3, 3, last], daysAgo, id); s.sets.filter(x => x.sessionId === id).at(-1).amrap = true; };
  const front = ex('ex-front-squat');
  amrap(6, 9, 'f1');
  eq([L.targetLoad(s, front, 'T1', sc('s-t1-6x3')), L.progression(s, front, 'T1', sc('s-t1-6x3')).steps], [205, 1], '6 on the AMRAP set of 3 (double): +5');
  amrap(7, 8, 'f2');
  eq(L.targetLoad(s, front, 'T1', sc('s-t1-6x3')), 210, '7 (more than double): +10');
  amrap(2, 7, 'f3');
  eq(L.targetLoad(s, front, 'T1', sc('s-t1-6x3')), 200, '2 on the AMRAP set: short, same load');
  // Kettlebell moves go to the next bell you own.
  s.exercises.push({ id: 'kb', name: 'KB press', familyId: 'fam-ohp', rank: 9, metric: 'load_reps', equipment: ['kettlebell'], role: 'main' });
  log('kb', 'T2', 's-t2-3x8', 40, [8, 8, 8], 2, 'd');
  eq(L.targetLoad(s, ex('kb'), 'T2', sc('s-t2-3x8')), 45);
});
test('v18: jumps move out of T2 into their own tier; goals keep their reps and this week keeps its credit', () => {
  const s = seed();
  s.version = 17;
  delete s.tiers.JUMP;
  s.schemes = s.schemes.filter(x => !x.tiers.includes('JUMP'));
  const goal = s.slots.find(x => x.id === 'sl-t2-jumps');
  goal.tier = 'T2';
  done(s, 'ex-broad-jump', 'T2', 4, 3);
  done(s, 'ex-power-clean', 'T2', 5, 3, 0, 155);
  s.sessions.push({ id: 'open1', status: 'open', blocks: [{ id: 'bj', tier: 'T2', exerciseId: 'ex-box-jump', schemeId: 's-t2-4x3' }, { id: 'pc', tier: 'T2', exerciseId: 'ex-power-clean', schemeId: 's-t2-5x3' }] });
  s.plans.push({ id: 'p', items: [{ tier: 'T2', exerciseId: 'ex-jump-squat', schemeId: 's-t2-4x3' }] });
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  ok(m.tiers.JUMP && L.schemeOptions(m, 'JUMP').length >= 5, 'tier and schemes');
  eq([goal.tier, goal.repMin, goal.repMax], ['JUMP', 12, 20]);
  ok(m.sets.filter(x => x.exerciseId === 'ex-broad-jump').every(x => x.tier === 'JUMP') && m.sets.filter(x => x.exerciseId === 'ex-power-clean').every(x => x.tier === 'T2'), 'jump sets move, cleans stay');
  eq(L.creditWeek(m).slots.get('sl-t2-jumps').filled, 1, 'this week still counts');
  const [bj, pc] = m.sessions.find(x => x.id === 'open1').blocks;
  eq([bj.tier, pc.tier, bj.schemeId], ['JUMP', 'T2', 's-t2-4x3'], 'open block moves, keeping the scheme its sets were made from');
  eq(m.plans[0].items[0].tier, 'JUMP');
  // Your own all-jumps family with a family-wide T2 goal moves too; a mixed family's goal stays.
  const t = seed();
  t.version = 17;
  t.families.push({ id: 'plyo', name: 'Plyometrics' }, { id: 'mixed', name: 'Mixed' });
  t.exercises.push({ id: 'p1', name: 'Hurdle hops', familyId: 'plyo', rank: 1, metric: 'reps', equipment: [], explosive: true, region: 'lower' },
    { id: 'p2', name: 'Pogo jumps', familyId: 'mixed', rank: 1, metric: 'reps', equipment: [], explosive: true, region: 'lower' },
    { id: 'p3', name: 'Med ball throw', familyId: 'mixed', rank: 2, metric: 'reps', equipment: [], explosive: true, region: 'upper' });
  t.slots.push({ id: 'g1', familyId: 'plyo', tier: 'T2', quota: 1 }, { id: 'g2', familyId: 'mixed', tier: 'T2', quota: 1 });
  const mt = migrate(t);
  eq([mt.slots.find(x => x.id === 'g1').tier, mt.slots.find(x => x.id === 'g2').tier], ['JUMP', 'T2']);
  const again = migrate(structuredClone(m));
  eq(again.schemes.length, m.schemes.length, 'idempotent');
});
test('Friday, every goal done: the hour still gets two complementary T2 lifts and T3 supersets', () => {
  const s = seed();
  const wk = L.weekBounds(s);
  const fri = wk.start + 4 * DAY + 10 * 3600e3;
  // Monday to Thursday: every goal met with its usual exercise.
  s.slots.forEach((sl, d) => {
    const ex = (L.pickExercise(s, sl.familyId, s.locations[1], sl.tier, sl.exerciseId) ?? L.pickExercise(s, sl.familyId, s.locations[0], sl.tier, sl.exerciseId)); // pull-ups and dips are at the Office
    for (let q = 0; q < sl.quota; q++) for (let i = 0; i < 6; i++) {
      s.sets.push({ id: L.uid(), sessionId: `f${d}${q}`, blockId: `f${d}${q}`, exerciseId: ex.id, tier: sl.tier, load: 100, reps: sl.tier === 'T3' ? 12 : sl.tier === 'COND' ? 20 : 5,
        done: true, loggedAt: wk.start + ((d + q) % 4) * DAY + 9 * 3600e3 + i, bw: 200, countsManual: true, countsToward: sl.id });
    }
  });
  ok([...L.creditWeek(s, fri).slots.values()].every(r => r.filled >= r.slot.quota), 'all goals met');
  const r = L.buildSuggestion(s, ci({ minutes: 60, fatigue: 1 }), fri);
  const ex = id => s.exercises.find(e => e.id === id);
  const t2 = r.blocks.filter(b => b.tier === 'T2').map(b => ex(b.exerciseId));
  const names = r.blocks.map(b => `${b.tier} ${ex(b.exerciseId).name}`).join(', ');
  eq(t2.length, 3, `fresh hour: three T2 lifts: ${names}`);
  ok(r.blocks.filter(b => b.tier === 'T3').length <= 4, `at most 4 T3s in an hour: ${names}`);
  ok(new Set(t2.map(e => L.movementPattern(s, e))).size === t2.length, `each in a different pattern: ${names}`);
  const t1Lifts = s.slots.filter(sl => sl.tier === 'T1').map(sl => sl.exerciseId ?? s.families.find(f => f.id === sl.familyId).defaultExerciseId);
  ok(t2.every(e => !t1Lifts.includes(e.id) && e.familyId !== 'fam-arms'), `support lifts, not a T1 goal's lift or curls: ${names}`);
  const t3 = r.blocks.filter(b => b.tier === 'T3');
  ok(t3.length >= 2 && t3.every(b => b.pairOf || r.blocks.some(x => x.pairOf === b.id)), `T3 supersets: ${names}`);
  ok(t3.every(b => !ex(b.exerciseId).equipment.includes('dip-belt')), `no weighted pull-ups or dips as pump work: ${names}`);
  ok(r.minutesUsed >= 50 && r.minutesUsed <= 60, `uses the hour: ${r.minutesUsed}`);
});
test('goals nearly done: suggestion is thin but a focused workout still fills the time', () => {
  const s = seed();
  // Fill every goal except incline press this week.
  const credit = () => L.creditWeek(s);
  for (const sl of s.slots.filter(x => x.familyId !== 'fam-incline')) {
    const ex = L.pickExercise(s, sl.familyId, s.locations[1], sl.tier, sl.exerciseId) ?? s.exercises.find(e => e.familyId === sl.familyId);
    for (let q = 0; q < sl.quota; q++) {
      for (let i = 0; i < 6; i++) s.sets.push({ id: L.uid(), sessionId: `x${q}`, blockId: `b${sl.id}${q}`, exerciseId: ex.id, tier: sl.tier, load: 100, reps: sl.tier === 'COND' ? 20 : 5, done: true,
        loggedAt: L.weekBounds(s).start + q * DAY + i, bw: 235, countsManual: true, countsToward: sl.id });
    }
  }
  const open = [...credit().slots.values()].filter(r => r.filled < r.slot.quota).map(r => r.slot.familyId);
  eq(open, ['fam-incline']);
  const thin = L.buildSuggestion(s, ci({ minutes: 60 }), Date.now(), { fill: false });
  ok(thin.blocks.length === 1, 'only incline from goals');
  const f = L.buildFocus(s, ci({ minutes: 60 }), { region: 'upper' });
  ok(f.blocks.length >= 4 && f.minutesUsed >= 40, `${f.blocks.length} blocks, ${f.minutesUsed} min`);
  // By default the suggestion fills the rest of the hour from the library, with T2 and T3 work.
  const name = id => s.exercises.find(e => e.id === id).name;
  const sug = L.buildSuggestion(s, ci({ minutes: 60 }));
  eq(sug.blocks.filter(b => b.slotId === 'sl-t2-incline').length, 1, 'the open goal is still in it');
  ok(sug.goalMinutes <= 15 && sug.minutesUsed >= 54 && sug.minutesUsed <= 60, `goals ${sug.goalMinutes} min, used ${sug.minutesUsed}: ${sug.blocks.map(b => name(b.exerciseId))}`);
  ok(sug.blocks.some(b => b.tier === 'T2' && b.slotId !== 'sl-t2-incline') && sug.blocks.filter(b => b.tier === 'T3').length >= 2, 'T2 and T3 fill');
  ok(/library/.test(sug.notes[0]), 'explained');
  // Leaning lower: the extra T2 lift is lower body and lower-body accessories come first.
  const low = L.buildSuggestion(s, ci({ minutes: 60, lean: 'lower' }));
  const extra = low.blocks.filter(b => b.slotId !== 'sl-t2-incline');
  ok(extra.filter(b => b.tier === 'T2').every(b => L.bodyRegion(s, s.exercises.find(e => e.id === b.exerciseId)) === 'lower'), `T2: ${extra.map(b => name(b.exerciseId))}`);
  const firstT3s = low.notes.filter(n => /^T3/.test(n)).slice(0, 3).join(' | ');
  ok(!/pull|push|dip|curl|press/i.test(firstT3s), `lower accessories first: ${firstT3s}`);
  // Easy day: still 1-2 T2s, in shorter, lighter schemes, and the time is filled. With Add jumps: jumps and one T2.
  const easy = L.buildSuggestion(s, ci({ minutes: 45, intent: 'easy', fatigue: 2, lean: 'lower', jumps: true }));
  const t2 = easy.blocks.filter(b => b.tier === 'T2');
  ok(t2.length === 1 && easy.blocks.some(b => b.tier === 'JUMP'), `easy lower day: jumps and a T2: ${easy.blocks.map(b => b.tier + ' ' + name(b.exerciseId))}`);
  const easyNoJumps = L.buildSuggestion(s, ci({ minutes: 45, intent: 'easy', fatigue: 2, lean: 'lower' })).blocks;
  ok(!easyNoJumps.some(b => L.isJump(s.exercises.find(e => e.id === b.exerciseId))) && easyNoJumps.filter(b => b.tier === 'T2').length === 2, `no jumps unless asked: ${easyNoJumps.map(b => b.tier + ' ' + name(b.exerciseId))}`);
  ok(t2.every(b => { const sc = s.schemes.find(x => x.id === b.schemeId); return sc.minutes <= 10; }), 'lighter schemes');
  ok(easy.minutesUsed >= 40, `fills the time: ${easy.minutesUsed}`);
  const easyUp = L.buildSuggestion(s, ci({ minutes: 45, intent: 'easy', fatigue: 2, lean: 'upper' }));
  ok(!easyUp.blocks.some(b => s.exercises.find(e => e.id === b.exerciseId).region === 'lower' && s.exercises.find(e => e.id === b.exerciseId).explosive), 'no jumps when leaning upper');
  ok(L.buildSuggestion(s, ci({ minutes: 60 }), Date.now(), { excludeFamilies: ['fam-incline'] }).minutesUsed >= 50, '+ Time fills from the library too');
});
test('lean: goals for the half you lean toward come first', () => {
  const s = seed();
  s.locations[1].equipment = [...s.equipment]; // lean scoring, not gear: a basement with everything
  const score = (lean, fam) => L.scoreSlots(s, ci({ lean })).find(c => c.slot.familyId === fam)?.score;
  ok(score('lower', 'fam-squat') > score('either', 'fam-squat') && score('upper', 'fam-squat') < score('either', 'fam-squat'), 'squat');
  ok(score('upper', 'fam-vpull') > score('either', 'fam-vpull') && score('lower', 'fam-vpull') < score('either', 'fam-vpull'), 'pull-ups');
  eq(score('lower', 'fam-core'), score('either', 'fam-core'), 'core is neither half');
  eq(score('lower', 'fam-clean'), score('either', 'fam-clean'), 'cleans are whole body');
  const t1 = lean => L.buildSuggestion(s, ci({ minutes: 45, lean }), Date.now(), { fill: false }).blocks.find(b => b.tier === 'T1')?.exerciseId;
  eq(t1('lower'), 'ex-back-squat');
  eq(t1('upper'), 'ex-wpullup');
});
test('explosive lower: jumps (when asked for), one or two cleans, then lower back, leg and core accessories, filling the hour', () => {
  const s = seed();
  const ex = b => s.exercises.find(e => e.id === b.exerciseId);
  const r = L.buildFocus(s, ci({ minutes: 60, jumps: true }), { region: 'lower', explosive: true });
  const names = r.blocks.map(b => `${b.tier} ${ex(b).name}`).join(', ');
  eq([ex(r.blocks[0]).familyId, r.blocks[0].tier], ['fam-jumps', 'JUMP'], names);
  const off = L.buildFocus(s, ci({ minutes: 60 }), { region: 'lower', explosive: true });
  ok(!off.blocks.some(b => L.isJump(ex(b))) && ex(off.blocks[0]).familyId === 'fam-clean', 'no jumps unless asked: cleans lead');
  const cleans = r.blocks.filter(b => ex(b).familyId === 'fam-clean');
  ok(cleans.length >= 1 && cleans.length <= 2 && r.blocks.indexOf(cleans[0]) === 1, `cleans after the jumps: ${names}`);
  ok(cleans.every(b => s.schemes.find(x => x.id === b.schemeId).reps <= 3), 'cleans in sets of 1-3');
  const t3 = r.blocks.filter(b => b.tier === 'T3').map(ex);
  ok(t3.length >= 2, names);
  ok(t3.some(e => /back extension|reverse hyper|sorensen/i.test(e.name)) && t3.some(e => L.movementPattern(s, e) === 'core'), `lower back and core: ${names}`);
  ok(r.blocks.every(b => L.bodyRegion(s, ex(b)) !== 'upper'), `nothing upper: ${names}`);
  ok(r.minutesUsed >= 55 && r.minutesUsed <= 60, `${r.minutesUsed} min: ${names}`);
  // 30 minutes: one clean, a couple of accessories.
  const short = L.buildFocus(s, ci({ minutes: 30 }), { region: 'lower', explosive: true });
  ok(short.blocks.filter(b => ex(b).familyId === 'fam-clean').length === 1 && short.minutesUsed <= 30, short.blocks.map(b => ex(b).name).join(', '));
});
test('focused workouts use the whole time block', () => {
  const s = seed();
  for (const region of ['upper', 'lower']) {
    for (const explosive of [false, true]) {
      for (const minutes of [30, 45, 60]) {
        const r = L.buildFocus(s, ci({ minutes }), { region, explosive });
        ok(r.minutesUsed <= minutes && r.minutesUsed >= minutes * 0.8, `${region}${explosive ? ' + explosive' : ''} ${minutes}: ${r.minutesUsed} min`);
      }
    }
  }
  // Goal lifts aren't accessory filler.
  const r = L.buildSuggestion(s, ci({ minutes: 90 }));
  ok(!r.blocks.some(b => b.tier === 'T3' && ['ex-wpullup', 'ex-wdip', 'ex-back-squat'].includes(b.exerciseId)), 'no goal lifts as T3');
});

test('T3 schemes: sets of 8-15, not 2×25, and hard bodyweight moves stay under their cap', () => {
  const s = seed();
  const ex = id => s.exercises.find(e => e.id === id);
  for (const fatigue of [1, 2, 3, 4, 5]) {
    for (const id of ['ex-ring-facepull', 'ex-db-curl', 'ex-calf-raise', 'ex-hanging-knee']) {
      const sc = L.pickScheme(s, 'T3', ex(id), 30, ci({ fatigue }));
      ok(sc.reps >= 8 && sc.reps <= 15, `${id} fatigue ${fatigue}: ${sc.name}`);
    }
  }
  eq(L.pickScheme(s, 'T3', ex('ex-ring-facepull'), 5, ci()).name, '2×25', 'only when 5 minutes is all there is');
  eq(L.pickScheme(s, 'T3', ex('ex-nordic'), 30, ci()).name, '6×5');
  ok(L.pickScheme(s, 'T3', ex('ex-ghr'), 30, ci()).reps <= 8, 'GHR under its cap');
  const f = L.buildFocus(s, ci({ minutes: 60 }), { region: 'lower' });
  ok(f.blocks.filter(b => b.tier === 'T3').every(b => s.schemes.find(x => x.id === b.schemeId).reps <= 15), 'focused workout accessories');
});
test('v10 data gets the new T3 schemes and rep caps, keeping caps you set', () => {
  const s = seed();
  s.version = 10;
  s.schemes = s.schemes.filter(x => !['s-t3-4x8', 's-t3-6x5'].includes(x.id));
  for (const e of s.exercises) if (['ex-nordic', 'ex-ghr', 'ex-reverse-nordic'].includes(e.id)) e.maxReps = null;
  s.exercises.find(e => e.id === 'ex-ghr').maxReps = 6;
  const m = migrate(s);
  eq(m.version, CURRENT_VERSION);
  ok(m.schemes.some(x => x.id === 's-t3-6x5') && m.schemes.some(x => x.id === 's-t3-4x8'));
  eq(['ex-nordic', 'ex-ghr', 'ex-reverse-nordic'].map(id => m.exercises.find(e => e.id === id).maxReps), [5, 6, 10], 'your own GHR cap of 6 kept');
  eq(migrate(structuredClone(m)).schemes.filter(x => x.id === 's-t3-6x5').length, 1, 'idempotent');
});

test('Air Alert 2: the chart, each week\'s dose, and moving through 12 weeks of 5 days', () => {
  const d = P.programDef('aa2');
  eq([P.weeksOf(d), d.days, d.exercises.length], [12, 5, 5]);
  ok(d.chart.every(w => w.length === 5), 'five exercises every week');
  eq(P.dayPlan(d, 1).map(e => `${e.name} ${e.sets}x${e.reps}`), ['Leap ups 2x25', 'Calf raises 2x10', 'Step ups 2x10', 'Thrust ups 2x15', 'Burnouts 1x100']);
  eq(P.dayPlan(d, 7).map(e => [e.sets, e.reps]), [[1, 125], [2, 45], [2, 25], [2, 50], [1, 700]]);
  eq(P.dayPlan(d, 12).map(e => [e.sets, e.reps]), [[2, 200], [2, 70], [2, 40], [2, 100], [1, 1200]]);
  eq(M.doseText(P.dayPlan(d, 1)[1]), '2 × 10/side', 'calf raises are each leg');
  const s = seed();
  eq(P.progress(s, 'aa2'), null, 'optional: not running until started');
  P.startProgram(s, 'aa2');
  for (let i = 0; i < 5; i++) P.advance(s, 'aa2');
  eq([P.progress(s, 'aa2').week, P.progress(s, 'aa2').day], [2, 1], 'five days make a week');
  for (let i = 0; i < 55; i++) P.advance(s, 'aa2');
  ok(P.progress(s, 'aa2').finished, 'done after 60 days');
  P.setWeek(s, 'aa2', 4);
  eq([P.progress(s, 'aa2').week, P.progress(s, 'aa2').day, P.progress(s, 'aa2').finished], [4, 1, false]);
  s.programs.aa2 = { stopped: true, verticals: [{ week: 1, value: 24 }] };
  eq(P.progress(s, 'aa2'), null, 'stopped');
  P.startProgram(s, 'aa2');
  eq(P.progress(s, 'aa2').verticals.length, 1, 'restarting keeps your verticals');
  // Program sessions aren't mobility: the week summary leaves them out.
  const item = { ...M.newItem(s, P.dayPlan(d, 1)[0]), def: P.dayPlan(d, 1)[0] };
  eq(item.sets.map(x => x.reps), [25, 25], 'rows prefilled with the week\'s reps');
  item.sets[0] = { ...item.sets[0], done: true, at: Date.now() };
  s.mobility.sessions.push({ id: 'p1', day: L.dayKey(), startedAt: Date.now(), status: 'done', items: [item], program: { id: 'aa2', week: 1, day: 1 } });
  const wk = L.weekBounds(s);
  eq(M.weekSummary(s, wk.start, wk.end).sessions, 0);
  eq(P.daysDoneByWeek(s, 'aa2'), { 1: 1 });
  ok(P.doneToday(s, 'aa2', L.dayKey()));
});

// ---------- data safety (js/vault.js) ----------
test('snapshots: the newest 14 daily and 10 of every other kind are kept', () => {
  const rows = [];
  for (let i = 0; i < 20; i++) rows.push({ at: 1000 + i, reason: 'daily' });
  for (let i = 0; i < 14; i++) rows.push({ at: 5000 + i, reason: i % 2 ? 'before-import' : 'before-erase' });
  const gone = new Set(V.pruneKeys(rows));
  eq(gone.size, 6 + 4);
  ok([...gone].filter(at => at < 5000).every(at => at < 1006), 'the oldest dailies go');
  ok([...gone].filter(at => at >= 5000).every(at => at < 5004), 'the oldest action snapshots go');
  eq(V.pruneKeys(rows.slice(0, 5)), [], 'few snapshots: nothing goes');
});
test('daily snapshot: one a day, only on a day with logged sets', () => {
  const s = seed();
  const now = new Date(); now.setHours(15, 0, 0, 0);
  eq(V.needsDaily([], s, now.getTime()), false, 'nothing logged today');
  s.sets.push({ id: 'a', done: true, loggedAt: now.getTime() - 3600e3, exerciseId: 'ex-back-squat' });
  eq(V.needsDaily([], s, now.getTime()), true, 'a set today, no snapshot yet');
  eq(V.needsDaily([{ at: now.getTime() - 7200e3, reason: 'daily' }], s, now.getTime()), false, 'already taken today');
  eq(V.needsDaily([{ at: now.getTime() - 7200e3, reason: 'before-import' }], s, now.getTime()), true, 'a before-action snapshot is not the daily one');
  eq(V.needsDaily([{ at: now.getTime() - 86400e3, reason: 'daily' }], s, now.getTime()), true, 'yesterday\'s does not count');
  s.sets[0].warmup = true;
  eq(V.needsDaily([], s, now.getTime()), false, 'warm-ups do not count');
});
test('backup reminder: 3 finished workouts or 7 days with one, since your last backup; Not now waits 3 days', () => {
  const s = seed();
  const now = Date.now();
  const done = d => ({ id: L.uid(), status: 'done', firstSetAt: now - d * DAY, blocks: [] });
  eq(V.backupNudge(s, now), false, 'no workouts');
  s.sessions.push(done(2), done(1));
  eq(V.backupNudge(s, now), false, 'two recent workouts');
  s.sessions.push(done(0));
  eq(V.backupNudge(s, now), true, 'three workouts, never backed up');
  s.settings.lastExportAt = now - 3600e3;
  eq(V.backupNudge(s, now), false, 'just backed up');
  s.settings.lastExportAt = now - 1.5 * DAY;
  eq(V.backupNudge(s, now), false, 'two workouts since a backup 1.5 days ago');
  s.settings.lastExportAt = now - 2.5 * DAY;
  eq(V.backupNudge(s, now), true, 'three workouts since a backup 2.5 days ago');
  const t = seed();
  t.sessions.push(done(8));
  eq(V.backupNudge(t, now), true, 'one workout 8 days ago, never backed up');
  t.settings.lastExportAt = now - 2 * DAY;
  eq(V.backupNudge(t, now), false, 'that workout is older than the backup');
  t.sessions.push(done(1));
  t.settings.lastExportAt = now - 9 * DAY;
  eq(V.backupNudge(t, now), true, 'a workout since a week-old backup');
  t.settings.backupSnoozeUntil = now + 2 * DAY;
  eq(V.backupNudge(t, now), false, 'Not now');
  eq(V.backupNudge(t, now + 3 * DAY), true, 'and it comes back');
});
test('v19: data saved before it opens with savedAt unset, and the summary counts workouts and working sets', () => {
  const s = seed();
  s.version = 18;
  delete s.savedAt;
  const m = migrate(s);
  eq([m.version, m.savedAt], [CURRENT_VERSION, null]);
  s.sessions.push({ id: 'x', firstSetAt: 1 }, { id: 'y', firstSetAt: null });
  s.sets.push({ done: true, warmup: false }, { done: true, warmup: true }, { done: false });
  eq(V.summaryOf(s), { version: CURRENT_VERSION, workouts: 1, sets: 1 });
});
atest('the vault: a second copy, snapshots that list newest first, and pruning', async () => {
  if (!V.available()) return; // no IndexedDB here (the rules also run outside a browser)
  await V.wipe();
  ok(await V.usable(), 'opens');
  eq(await V.get(), null, 'empty at first');
  ok(await V.put('{"a":1}'));
  eq((await V.get()).json, '{"a":1}');
  ok(await V.put('{"a":2}'));
  eq((await V.get()).json, '{"a":2}', 'one copy, replaced');
  for (let i = 0; i < 16; i++) await V.snapshot(`{"n":${i}}`, 'daily', { workouts: i, sets: i * 5, version: 19 });
  for (let i = 0; i < 12; i++) await V.snapshot(`{"m":${i}}`, i % 2 ? 'before-import' : 'before-paste', { workouts: 1, sets: 1, version: 19 });
  const rows = await V.list();
  eq([rows.filter(r => r.reason === 'daily').length, rows.filter(r => r.reason !== 'daily').length], [14, 10], 'pruned to 14 and 10');
  ok(rows.every((r, i) => !i || rows[i - 1].at > r.at), 'newest first, each at unique');
  ok(!('json' in rows[0]), 'the list carries no data');
  const newestDaily = rows.find(r => r.reason === 'daily');
  eq([JSON.parse((await V.read(newestDaily.at)).json).n, newestDaily.workouts], [15, 15], 'the newest daily is the last one taken');
  eq(await V.read(1), null, 'unknown time');
  await V.wipe();
  eq(await V.list(), [], 'wiped');
});

// ---------- taste (js/taste.js) ----------
import * as T from './taste.js';
// A state with swap and removal events on a past session: [{ type, from, to, reason, tier, daysAgo }].
const tasteState = (events = [], extra = {}) => {
  const s = seed();
  s.settings.learnTaste = true;
  s.sessions.push({ id: 'ts', status: 'done', source: 'swapped', checkinAt: Date.now() - 3 * DAY, firstSetAt: Date.now() - 3 * DAY, blocks: events.map((ev, i) => ({
    id: `tb${i}`, tier: ev.tier ?? 'T3', exerciseId: ev.to ?? ev.from, schemeId: 's-t3-3x15', swaps: [{ type: ev.type ?? 'exercise', from: ev.from, to: ev.to, reason: ev.reason, at: Date.now() - (ev.daysAgo ?? 3) * DAY }] })), ...extra });
  return s;
};
test('taste: automatic swap learning is off by default (only explicit fav/never apply)', () => {
  const s = seed();
  s.sessions.push({ id: 'ts', status: 'done', source: 'swapped', checkinAt: Date.now() - DAY, firstSetAt: Date.now() - DAY,
    blocks: [{ id: 'b1', tier: 'T3', exerciseId: 'ex-leg-ext', schemeId: 's-t3-3x15', swaps: [{ type: 'exercise', from: 'ex-calf-raise', to: 'ex-leg-ext', at: Date.now() - DAY }] }] });
  eq(T.taste(s).score.size, 0, 'no learned swap scores by default');
  s.exercises.find(e => e.id === 'ex-calf-raise').pref = 'fav';
  s.exercises.find(e => e.id === 'ex-leg-ext').pref = 'never';
  const tr = T.taste(s);
  ok(T.tasteOf(tr, 'ex-calf-raise') === 2 && T.isExcluded(tr, 'ex-leg-ext'), 'explicit fav and never still work');
});
test('taste: each signal is a gentle nudge, and fades with a 6-week half-life', () => {
  const sc = (events, id) => T.tasteOf(T.taste(tasteState(events)), id);
  const near = (a, b) => Math.abs(a - b) < 0.08;
  ok(near(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }], 'ex-leg-ext'), 0.75), 'swapped to');
  ok(near(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }], 'ex-calf-raise'), -0.5), 'swapped away');
  ok(near(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0, reason: 'Preference' }], 'ex-calf-raise'), -0.5), 'Preference counts');
  ok(near(sc([{ type: 'add', to: 'ex-leg-ext', daysAgo: 0 }], 'ex-leg-ext'), 0.5), 'added by hand');
  eq(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', reason: 'Equipment busy' }], 'ex-calf-raise'), 0, 'equipment busy is not taste');
  eq(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', reason: 'Time' }], 'ex-leg-ext'), 0, 'neither is time');
  ok(near(sc([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 42 }], 'ex-leg-ext'), 0.375), 'half after six weeks');
  eq(sc(Array(6).fill({ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }), 'ex-leg-ext'), 2, 'clamped to +2');
  eq(sc(Array(6).fill({ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }), 'ex-calf-raise'), -2, 'and -2');
  // Removed after being suggested: -0.5; one you added yourself says nothing; kept and fully logged: +0.25.
  const r = tasteState([], { removed: [{ exerciseId: 'ex-db-curl', tier: 'T3', at: Date.now(), wasSuggested: true }, { exerciseId: 'ex-leg-ext', tier: 'T3', at: Date.now(), wasSuggested: false }] });
  ok(near(T.tasteOf(T.taste(r), 'ex-db-curl'), -0.5) && T.tasteOf(T.taste(r), 'ex-leg-ext') === 0, 'removed');
  const k = tasteState([], { source: 'suggested', blocks: [{ id: 'kb', tier: 'T3', exerciseId: 'ex-db-curl', swaps: [] }, { id: 'kb2', tier: 'T3', exerciseId: 'ex-leg-ext', swaps: [] }] });
  k.sets.push({ id: 'k1', sessionId: 'ts', blockId: 'kb', exerciseId: 'ex-db-curl', done: true }, { id: 'k2', sessionId: 'ts', blockId: 'kb2', exerciseId: 'ex-leg-ext', done: true }, { id: 'k3', sessionId: 'ts', blockId: 'kb2', exerciseId: 'ex-leg-ext', done: false });
  ok(T.tasteOf(T.taste(k), 'ex-db-curl') > 0.2 && T.tasteOf(T.taste(k), 'ex-leg-ext') === 0, 'suggested and kept needs every set logged');
});
test('taste: favorites, Never suggest, Forget, and the switch (casual swaps never silently ban)', () => {
  const s = tasteState([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }, { from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 0 }]);
  let tr = T.taste(s);
  ok(!T.isExcluded(tr, 'ex-calf-raise') && !T.isExcluded(tr, 'ex-leg-ext'), 'casual swaps never exclude');
  s.exercises.find(e => e.id === 'ex-leg-ext').pref = 'never';
  s.exercises.find(e => e.id === 'ex-calf-raise').pref = 'fav';
  tr = T.taste(s);
  ok(T.isExcluded(tr, 'ex-leg-ext') && !T.isExcluded(tr, 'ex-calf-raise') && T.tasteOf(tr, 'ex-calf-raise') >= 0.5, 'Never suggest excludes; favorite boosts');
  const f = tasteState([{ from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 5 }, { from: 'ex-calf-raise', to: 'ex-leg-ext', daysAgo: 5 }]);
  f.settings.tasteSince = Date.now() - DAY;
  eq(T.taste(f).score.size, 0, 'Forget: earlier events are ignored, history stays');
  f.settings.tasteSince = null; f.settings.learnTaste = false;
  eq(T.taste(f).score.size, 0, 'the switch off: nothing learned');
  f.exercises.find(e => e.id === 'ex-leg-ext').pref = 'never';
  ok(T.isExcluded(T.taste(f), 'ex-leg-ext'), 'but what you said outright still counts');
});
test('taste: your usual replacement needs two swaps at the same tier, not equipment busy or time', () => {
  const swap = (reason, tier = 'T2', n = 2) => Array.from({ length: n }, () => ({ from: 'ex-power-clean', to: 'ex-hang-clean', reason, tier }));
  const usual = (events, tier = 'T2') => T.usualReplacement(T.taste(tasteState(events)), 'ex-power-clean', tier, ['ex-hang-clean', 'ex-box-jump']);
  eq(usual(swap(undefined)), { id: 'ex-hang-clean', count: 2 });
  eq(usual(swap(undefined, 'T2', 1)), null, 'once is not a habit');
  eq(usual(swap('Equipment busy')), null);
  eq(usual(swap(undefined, 'T1')), null, 'another tier');
  eq(T.replacements(T.taste(tasteState(swap(undefined))), 'ex-power-clean', 'T2'), [{ id: 'ex-hang-clean', count: 2 }]);
});
test('taste in the builders: your usual replacement is picked and explained; Never suggest never shows; named goals hold; Learn off changes nothing', () => {
  const swaps = Array.from({ length: 2 }, () => ({ from: 'ex-power-clean', to: 'ex-hang-clean', tier: 'T2' }));
  const s = tasteState(swaps);
  const name = id => s.exercises.find(e => e.id === id).name;
  const c = ci({ minutes: 60, fatigue: 1, lean: 'lower' });
  const r = L.buildSuggestion(s, c);
  ok(r.blocks.some(b => b.exerciseId === 'ex-hang-clean') && !r.blocks.some(b => b.exerciseId === 'ex-power-clean'), `Hang clean instead: ${r.blocks.map(b => name(b.exerciseId))}`);
  ok(r.scored.some(x => x.why.some(w => /you usually swap Power clean for Hang clean/.test(w))), 'and it says why');
  // Never suggest: nowhere in any automatic pick, over many builds.
  const never = tasteState();
  for (const id of ['ex-back-ext', 'ex-belt-squat', 'ex-ab-wheel', 'ex-power-clean', 'ex-hang-clean']) never.exercises.find(e => e.id === id).pref = 'never';
  const bad = [];
  for (const minutes of [30, 45, 60, 90]) for (const lean of [null, 'lower', 'upper']) for (const variant of [0, 1, 2, 3]) {
    const cc = ci({ minutes, lean, variant, fatigue: 1 });
    for (const [kind, res] of [['suggest', L.buildSuggestion(never, cc)], ['focus', L.buildFocus(never, cc, { region: 'lower', explosive: true })], ['mix', L.buildMix(never, cc, { T1: 0, T2: 1, T3: 5 })]]) {
      for (const b of res.blocks) if (['ex-back-ext', 'ex-belt-squat', 'ex-ab-wheel', 'ex-power-clean', 'ex-hang-clean'].includes(b.exerciseId)) bad.push(`${kind} ${minutes} ${lean} ${variant}: ${name(b.exerciseId)}`);
    }
  }
  eq(bad.slice(0, 3), [], 'Never suggest exercises came up');
  // A goal that names an exercise is never changed by taste.
  const named = tasteState([{ from: 'ex-deficit-rdl', to: 'ex-nordic', daysAgo: 0 }, { from: 'ex-deficit-rdl', to: 'ex-nordic', daysAgo: 0 }]);
  named.exercises.find(e => e.id === 'ex-deficit-rdl').pref = 'never';
  ok(L.buildSuggestion(named, ci({ minutes: 60, fatigue: 1, lean: 'lower' })).blocks.some(b => b.exerciseId === 'ex-deficit-rdl'), 'the named Deficit RDL goal still gets its lift');
  // With Learn off, a history of swaps changes nothing.
  const off = tasteState([...swaps, { from: 'ex-calf-raise', to: 'ex-leg-ext' }, { from: 'ex-calf-raise', to: 'ex-leg-ext' }]);
  off.settings.learnTaste = false;
  const plain = seed();
  for (const cc of [ci({ minutes: 45, lean: 'lower' }), ci({ minutes: 90, fatigue: 3 }), ci({ minutes: 30, fatigue: 5, intent: 'easy' }), ci({ minutes: 60, variant: 2 })]) {
    eq(L.buildSuggestion(off, cc).blocks.map(b => b.exerciseId), L.buildSuggestion(plain, cc).blocks.map(b => b.exerciseId), 'Learn off: the same suggestion');
    eq(L.buildFocus(off, cc, { region: 'lower' }).blocks.map(b => b.exerciseId), L.buildFocus(plain, cc, { region: 'lower' }).blocks.map(b => b.exerciseId));
  }
});
test('taste: a favorite breaks a tie, and a build with taste stays fast', () => {
  const s = seed();
  const c = ci({ minutes: 90, fatigue: 1, lean: 'lower' });
  const base = L.buildFocus(s, c, { region: 'lower' }).blocks.map(b => b.exerciseId);
  const calf = base.find(id => L.movementPattern(s, s.exercises.find(e => e.id === id)) === 'calf');
  ok(!!calf, 'a 90-minute lower day reaches the calves');
  const other = s.exercises.find(e => e.id !== calf && e.role === 'accessory' && L.movementPattern(s, e) === 'calf' && L.isAvailable(e, s.locations[1]) && e.familyId === s.exercises.find(x => x.id === calf).familyId);
  ok(!!other, 'another calf exercise');
  other.pref = 'fav';
  const after = L.buildFocus(s, c, { region: 'lower' }).blocks.map(b => b.exerciseId);
  ok(base.indexOf(calf) < base.indexOf(other.id) && after.indexOf(other.id) < after.indexOf(calf), `${other.name} comes before ${s.exercises.find(e => e.id === calf).name} once it is a favorite`);
  // Speed, with a real history of swaps.
  const busy = tasteState(Array.from({ length: 60 }, (_, i) => ({ from: i % 2 ? 'ex-calf-raise' : 'ex-leg-ext', to: 'ex-ab-wheel', daysAgo: i })));
  const t0 = performance.now();
  for (let i = 0; i < 40; i++) L.buildSuggestion(busy, ci({ minutes: 45 + (i % 4) * 15, lean: i % 2 ? 'lower' : 'upper', variant: i % 3 }));
  const per = (performance.now() - t0) / 40;
  ok(per < 40, `a suggestion takes ${per.toFixed(1)} ms`);
});

// ---------- cloud sync (js/merge.js, js/cloud.js, js/sync.js, against js/fake-supabase.js) ----------
const rec = (id, extra = {}) => ({ id, ...extra });
test('merge: records on either side are kept; one-sided edits win; real conflicts go to the newer side', () => {
  const base = [rec('a', { n: 1 }), rec('b', { n: 1 })];
  const local = [rec('a', { n: 2 }), rec('b', { n: 1 }), rec('c', { n: 1 })];
  const remote = [rec('a', { n: 1 }), rec('b', { n: 9 }), rec('d', { n: 1 })];
  eq(mergeById(base, local, remote, 'local').map(x => `${x.id}${x.n}`), ['a2', 'b9', 'c1', 'd1'], 'each side\'s own edit and addition');
  eq(mergeById(base, [rec('a', { n: 2 })], [rec('a', { n: 3 })], 'local')[0].n, 2, 'conflict: local newer');
  eq(mergeById(base, [rec('a', { n: 2 })], [rec('a', { n: 3 })], 'remote')[0].n, 3, 'conflict: remote newer');
  eq(mergeById(null, [rec('a', { n: 1 })], [rec('a', { n: 2 }), rec('z')], 'remote').map(x => `${x.id}${x.n ?? ''}`), ['a2', 'z'], 'no base: union, newer wins');
});
test('merge: a deletion on one side sticks unless the other side edited the record', () => {
  const base = [rec('x', { n: 1 }), rec('y', { n: 1 }), rec('w', { n: 1 })];
  eq(mergeById(base, [rec('y', { n: 1 }), rec('w', { n: 1 })], base, 'local').map(x => x.id), ['y', 'w'], 'deleted here, untouched there: gone');
  eq(mergeById(base, base, [rec('y', { n: 1 }), rec('w', { n: 1 })], 'local').map(x => x.id), ['x', 'y', 'w'].slice(1), 'deleted there, untouched here: gone');
  eq(mergeById(base, [rec('y', { n: 1 })], [rec('x', { n: 5 }), rec('y', { n: 1 })], 'local').map(x => x.id), ['y', 'x'], 'deleted here but edited there: kept');
  eq(mergeById(base, [rec('x', { n: 7 }), rec('y', { n: 1 })], [rec('y', { n: 1 })], 'remote').map(x => `${x.id}${x.n}`), ['x7', 'y1'], 'edited here but deleted there: kept');
});
test('merge: settings merge key by key; whole states keep both devices\' work and this device\'s timer', () => {
  eq(mergeObject({ a: 1, b: 1, c: { d: 1, e: 1 } }, { a: 2, b: 1, c: { d: 2, e: 1 } }, { a: 1, b: 3, c: { d: 1, e: 5 } }, 'local'), { a: 2, b: 3, c: { d: 2, e: 5 } });
  const base = seed(), local = structuredClone(base), remote = structuredClone(base);
  local.settings.bodyweight = 210; local.savedAt = 2000; local.timer = { endsAt: 1 };
  remote.settings.unit = 'kg'; remote.savedAt = 1000; remote.equipment.push('sled');
  local.sessions.push({ id: 'ls', blocks: [] }); remote.sessions.push({ id: 'rs', blocks: [] });
  remote.exercises = remote.exercises.filter(e => e.id !== 'ex-nordic');
  const m = mergeStates(base, local, remote);
  eq([m.settings.bodyweight, m.settings.unit], [210, 'kg']);
  eq(m.sessions.map(x => x.id), ['ls', 'rs']);
  ok(!m.exercises.some(e => e.id === 'ex-nordic'), 'the remote deletion carried over');
  ok(m.equipment.includes('sled') && m.savedAt === 2000 && m.timer.endsAt === 1);
  eq(migrate(m).version, CURRENT_VERSION);
});
test('merge: intervals.presets, programs.verticals, string sets, and device-local live state', () => {
  const base = seed();
  base.morning.parts = ['Knee', 'Hip'];
  base.programs.aa2 = { startedAt: 1, week: 2, day: 1, finished: false, verticals: [{ week: 1, value: 28, at: 10 }] };
  const local = structuredClone(base), remote = structuredClone(base);
  local.savedAt = 2000; remote.savedAt = 1000;
  // Concurrent preset additions & remote deletion of a base preset
  local.intervals.presets.push({ id: 'iv-local', name: 'Local', work: 30, rest: 15, rounds: 6 });
  remote.intervals.presets.push({ id: 'iv-remote', name: 'Remote', work: 40, rest: 20, rounds: 5 });
  // Concurrent vertical jump logs
  local.programs.aa2.verticals.push({ week: 2, value: 29, at: 20 });
  remote.programs.aa2.verticals.push({ week: 3, value: 30, at: 30 });
  // Three-way string sets: local removes Hip, remote adds Ankle; local removes box, remote adds sled
  local.morning.parts = ['Knee'];
  remote.morning.parts = ['Knee', 'Hip', 'Ankle'];
  local.equipment = local.equipment.filter(x => x !== 'box');
  remote.equipment.push('sled');
  // Live ephemeral state stays local
  local.intervalRun = { cfg: { name: 'Tabata' }, startedAt: 100 };
  local.hrTrack = { id: 'ht-1', activity: 'Run', startedAt: 100, hr: { t0: 100, step: 5, v: [140], max: 140 } };
  remote.intervalRun = { cfg: { name: 'Other' }, startedAt: 200 };
  remote.hrTrack = null;
  const m = mergeStates(base, local, remote);
  ok(m.intervals.presets.some(p => p.id === 'iv-local') && m.intervals.presets.some(p => p.id === 'iv-remote'), 'both new presets kept');
  eq(m.programs.aa2.verticals.map(v => v.week).sort((a, b) => a - b), [1, 2, 3], 'all weekly verticals kept');
  eq(m.morning.parts, ['Knee', 'Ankle'], 'morning.parts respects additions and deletions');
  ok(!m.equipment.includes('box') && m.equipment.includes('sled'), 'equipment respects additions and deletions');
  eq(m.intervalRun?.cfg.name, 'Tabata', 'local intervalRun kept');
  eq(m.hrTrack?.id, 'ht-1', 'local hrTrack kept');
});
test('sync plan: what to do for each situation', () => {
  const P = o => Sync.planSync({ hasBase: true, baseRev: 3, remote: { rev: 3 }, localChanged: false, localEmpty: false, baseHadData: true, remoteEmpty: false, ...o }).action;
  eq(P({ remote: null }), 'upload');
  eq(P({ hasBase: false, baseRev: null }), 'ask');
  eq(P({ hasBase: false, baseRev: null, remoteEmpty: true }), 'push');
  eq(Sync.planSync({ hasBase: false, remote: { rev: 2 }, localEmpty: true, remoteEmpty: false }).choice, 'account');
  eq(Sync.planSync({ hasBase: false, remote: { rev: 2 }, localEmpty: false, remoteEmpty: false }).choice, 'merge');
  eq(P({}), 'none');
  eq(P({ localChanged: true }), 'push');
  eq(P({ remote: { rev: 4 } }), 'pull');
  eq(P({ remote: { rev: 4 }, localChanged: true }), 'merge');
  eq(P({ remote: { rev: 2 }, localChanged: true }), 'push');
  eq(P({ localEmpty: true, localChanged: true }), 'ask', 'a device that looks erased never pushes over the account');
  eq(P({ remote: { rev: 4 }, localEmpty: true, localChanged: true }), 'ask');
  eq(P({ localEmpty: true, baseHadData: false, localChanged: true }), 'push', 'a device that never had data is not "erased"');
});
const loggedData = (n, tag) => {
  const s = seed();
  s.settings.onboarded = true;
  for (let i = 0; i < n; i++) s.sets.push({ id: `${tag}${i}`, sessionId: `${tag}s`, blockId: `${tag}b`, exerciseId: 'ex-back-squat', tier: 'T1', load: 200, reps: 3, done: true, loggedAt: Date.now() - i * 1000 });
  s.sessions.push({ id: `${tag}s`, status: 'done', firstSetAt: Date.now() - 9e4, checkinAt: Date.now() - 1e5, blocks: [] });
  s.savedAt = Date.now();
  return s;
};
const EMAIL = 'me@example.com';
// A signed-in device holding `data`, against a fresh fake project.
async function signedInDevice(data = loggedData(4, 'a')) {
  const fake = installFake();
  Cloud.reset();
  await V.wipe();
  Store.replaceState(structuredClone(data));
  await Cloud.sendCode(EMAIL);
  await Cloud.verifyCode(EMAIL, '123456');
  return fake;
}
const withFake = async fn => { try { await fn(globalThis.__fake); } finally { globalThis.__fake?.restore(); globalThis.__fake = null; } };
atest('cloud: a code signs you in, a bad code does not, and the link\'s address is the app\'s own', async () => {
  const fake = installFake();
  try {
    Cloud.reset();
    await Cloud.sendCode(EMAIL);
    eq(fake.sent[0].email, EMAIL);
    ok(fake.sent[0].redirect.startsWith(location.origin), 'the link comes back to this app');
    let bad = null;
    try { await Cloud.verifyCode(EMAIL, '000000'); } catch (e) { bad = e; }
    ok(bad && /code didn.t work/.test(bad.message) && !Cloud.signedIn(), 'a wrong code');
    await Cloud.verifyCode(EMAIL, '123456');
    ok(Cloud.signedIn() && Cloud.email() === EMAIL && Cloud.record().session.user.id === fake.users.get(EMAIL));
    eq(await Cloud.getRemote(), null, 'the account starts empty');
    eq(await Cloud.insertRemote({ saved_at: new Date().toISOString(), workouts: 0, sets: 0, data: { a: 1 } }), true);
    eq(await Cloud.insertRemote({ saved_at: new Date().toISOString(), workouts: 0, sets: 0, data: { a: 2 } }), 'conflict', 'a second first-upload');
    eq(await Cloud.updateRemote(1, { data: { a: 3 } }), true);
    eq(await Cloud.updateRemote(1, { data: { a: 4 } }), 'conflict', 'a stale rev');
    eq([(await Cloud.getRemote({ withData: true })).rev, (await Cloud.getRemote({ withData: true })).data.a], [2, 3]);
    ok(!('data' in await Cloud.getRemote()), 'the cheap look has no data');
  } finally { fake.restore(); }
});
atest('cloud: a password account can be created, signed into, and a wrong password or an existing email says so', async () => {
  const fake = installFake();
  try {
    Cloud.reset();
    let e1 = null; try { await Cloud.signInWithPassword(EMAIL, 'secret12'); } catch (e) { e1 = e; }
    ok(e1 && /don.t match/.test(e1.message) && !Cloud.signedIn(), 'no account yet');
    let weak = null; try { await Cloud.signUp(EMAIL, 'abc'); } catch (e) { weak = e; }
    ok(weak && /at least 6/.test(weak.message), 'the server\'s message for a weak password');
    ok(await Cloud.signUp(EMAIL, 'secret12') && Cloud.signedIn() && Cloud.email() === EMAIL, 'create account signs you in');
    Cloud.reset();
    let dup = null; try { await Cloud.signUp(EMAIL, 'secret12'); } catch (e) { dup = e; }
    ok(dup && /already has an account/.test(dup.message), 'creating it twice');
    let bad = null; try { await Cloud.signInWithPassword(EMAIL, 'nope-nope'); } catch (e) { bad = e; }
    ok(bad && /don.t match/.test(bad.message) && !Cloud.signedIn());
    ok(await Cloud.signInWithPassword(EMAIL, 'secret12') && Cloud.signedIn());
    eq(await Cloud.getRemote(), null, 'and the account\'s row is reachable');
    // With "Confirm email" left on in Supabase, sign-up returns no session: say what to do.
    Cloud.reset(); fake.passwords.clear(); fake.confirmEmail = true;
    let conf = null; try { await Cloud.signUp('new@example.com', 'secret12'); } catch (e) { conf = e; }
    ok(conf && /confirm/i.test(conf.message) && /Confirm email/.test(conf.message) && !Cloud.signedIn());
  } finally { fake.restore(); }
});
atest('cloud: an expired token is refreshed, a stale one retried, offline is told apart, a dead session signs you out', async () => {
  const fake = installFake();
  try {
    Cloud.reset();
    await Cloud.sendCode(EMAIL); await Cloud.verifyCode(EMAIL, '123456');
    Cloud.update({ session: { ...Cloud.record().session, expires_at: 1 } });
    await Cloud.getRemote();
    ok(fake.log.some(l => l.startsWith('POST /auth/v1/token')) && Cloud.record().session.expires_at > Date.now() / 1000, 'refreshed before the call');
    fake.expireTokens = true;
    eq(await Cloud.getRemote(), null, 'a 401 is retried after a refresh');
    fake.offline = true;
    let off = null; try { await Cloud.getRemote(); } catch (e) { off = e; }
    ok(off?.offline, 'offline');
    fake.offline = false;
    Cloud.update({ session: { ...Cloud.record().session, expires_at: 1, refresh_token: 'garbage' } });
    let dead = null; try { await Cloud.getRemote(); } catch (e) { dead = e; }
    ok(dead?.auth && !Cloud.signedIn(), 'a refresh the server refuses signs you out');
  } finally { fake.restore(); }
});
test('cloud: coming back from the emailed link takes the session from the address', () => {
  Cloud.reset();
  const b64 = o => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const token = `${b64({ alg: 'none' })}.${b64({ sub: 'u-1', email: 'x@y.z' })}.sig`;
  const before = location.hash;
  location.hash = `#access_token=${token}&expires_in=3600&refresh_token=r1&token_type=bearer&type=magiclink`;
  eq(Cloud.takeSessionFromUrl(), 'signedIn');
  ok(Cloud.signedIn() && Cloud.email() === 'x@y.z' && location.hash === '', 'signed in, address cleared');
  location.hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  eq(Cloud.takeSessionFromUrl(), 'Email link is invalid or has expired');
  eq(Cloud.takeSessionFromUrl(), null, 'nothing in the address');
  Cloud.reset();
  location.hash = before;
});
test('saved data stays small: finished workouts drop the builder\'s working, old ones the whole explanation', () => {
  const s = seed(), now = Date.now();
  const why = () => [{ slotId: 'sl-t1-squat', label: 'T1 Squat', score: 1.2, why: ['priority 2 × 1 left ÷ 3d'], picked: false, note: 'T1 cap reached', hold: 'others' }];
  s.sessions.push({ id: 'new', status: 'done', firstSetAt: now - 7 * DAY, blocks: [{ id: 'b' }], why: why(), focusNotes: ['x'], ready: { fresh: true } },
    { id: 'old', status: 'done', firstSetAt: now - 70 * DAY, blocks: [{ id: 'c' }], why: why(), focusNotes: ['x'], ready: { fresh: true }, goalMinutes: 40 },
    { id: 'open', status: 'open', checkinAt: now - 70 * DAY, blocks: [], why: why() });
  ok(Store.slimHistory(s, now), 'something to trim');
  const get = id => s.sessions.find(x => x.id === id);
  eq(get('new').why, [{ slotId: 'sl-t1-squat', label: 'T1 Squat', picked: false, note: 'T1 cap reached', hold: 'others' }], 'recent: what the review reads stays');
  eq([get('new').focusNotes, get('old').why, get('old').focusNotes, get('old').ready, get('old').goalMinutes], [['x'], undefined, undefined, undefined, undefined]);
  eq([get('old').blocks.length, get('open').why[0].score], [1, 1.2], 'blocks kept; an open workout is left alone');
  ok(!Store.slimHistory(s, now), 'nothing more the second time');
});
// ---------- heart rate (js/hr.js) ----------

test('heart rate: reads 8- and 16-bit measurements, and nothing that isn\'t one', () => {
  const v = bytes => new DataView(new Uint8Array(bytes).buffer);
  eq(HR.parseMeasurement(v([0x00, 72])), 72, '8-bit');
  eq(HR.parseMeasurement(v([0x16, 142, 0x20, 0x03])), 142, '8-bit with contact and RR intervals after it');
  eq(HR.parseMeasurement(v([0x01, 0x2c, 0x01])), 300 > 254 ? null : 300, 'a 16-bit value outside what a heart does');
  eq(HR.parseMeasurement(v([0x01, 0xb4, 0x00])), 180, '16-bit');
  eq([HR.parseMeasurement(v([0x00, 0])), HR.parseMeasurement(v([0x01, 5])), HR.parseMeasurement(null)], [null, null, null], 'no contact, too short, nothing');
});
test('heart rate: a recording averages each 5 seconds, keeps gaps, and is 15 seconds a sample once finished', () => {
  const t0 = 1_000_000;
  let r = null;
  for (const [s, bpm] of [[0, 100], [1, 110], [4, 120], [5, 130], [20, 150]]) r = HR.addSample(r, t0 + s * 1000, bpm);
  eq([r.step, r.v], [5, [110, 130, 0, 0, 150]], '0-5 s average 110, a gap, then 150');
  eq(HR.summary(r), { avg: 130, max: 150, minutes: 0 });
  r = HR.addSample(r, t0 + 21000, 170);
  eq([r.v.at(-1), HR.summary(r).max], [160, 170], 'the peak is the highest beat, not the highest 5-second average');
  r.v[4] = 150; r.n[4] = 1; r.max = 150;
  eq(HR.summary(r, t0 + 5000, t0 + 10000), { avg: 130, max: 130, minutes: 0 }, 'over a window');
  eq(HR.summary(HR.addSample(null, t0, 90), t0 + 1e6), null, 'nothing in the window');
  const k = HR.resample(r);
  eq([k.step, k.v, 'n' in k, k.max], [15, [120, 150], false, 150], 'finished: 15 s, the working counts gone, the peak kept');
  eq(HR.points(r).map(p => p.v), [110, 130, 150], 'chart points skip the gaps');
  eq(HR.addSample(r, t0 + 10 * 3600e3, 99).v.length, 5, 'a reading hours later is not this workout');
});
test('heart rate: finished workouts keep a 15-second recording (slimHistory); open ones are left alone', () => {
  const s = seed(), now = Date.now();
  let rec = null;
  for (let i = 0; i < 60; i++) rec = HR.addSample(rec, now - 3600e3 + i * 1000, 120 + (i % 10));
  s.sessions.push({ id: 'hr-done', status: 'done', firstSetAt: now - 3600e3, blocks: [], hr: structuredClone(rec) }, { id: 'hr-open', status: 'open', checkinAt: now, blocks: [], hr: structuredClone(rec) });
  Store.slimHistory(s, now);
  const done = s.sessions.find(x => x.id === 'hr-done').hr, open = s.sessions.find(x => x.id === 'hr-open').hr;
  eq([done.step, done.v.length, 'n' in done, open.step, open.v.length], [15, 4, false, 5, 12]);
});
test('heart-rate zones: % of max, or of reserve with a resting rate; time in each zone; intervals round by round', () => {
  eq(HR.basis({ hrMax: null }), null, 'no max, no zones');
  const b = HR.basis({ hrMax: 190, hrMethod: 'max' });
  eq([HR.bpmAt(b, 60), HR.bpmAt(b, 70), HR.bpmAt(b, 80)], [114, 133, 152]);
  eq([HR.zoneOf(b, 90), HR.zoneOf(b, 120), HR.zoneOf(b, 152), HR.zoneOf(b, 185)], [0, 2, 4, 5]);
  const r = HR.basis({ hrMax: 190, hrRest: 50, hrMethod: 'reserve' });
  eq([r.reserve, HR.bpmAt(r, 60), HR.bpmAt(r, 70)], [true, 134, 148], 'Karvonen: 50 + 60% of 140');
  eq(HR.basis({ hrMax: 190, hrMethod: 'reserve' }).reserve, false, 'reserve without a resting rate falls back to % of max');
  eq(HR.targetBpm(b, { lo: 80 }), { lo: 152, hi: null });
  eq([HR.targetText({ lo: 80 }), HR.targetText({ lo: 60, hi: 70 })], ['80%+', '60-70%']);
  // Two 4-minute rounds at 80%+ with a minute's rest, every 5 s: the first minute of each climbing to it.
  const t0 = 5_000_000;
  let rec = null;
  const put = (from, secs, f) => { for (let s = 0; s < secs; s += 5) rec = HR.addSample(rec, t0 + (from + s) * 1000, f(s)); };
  put(0, 240, s => (s < 60 ? 130 + s / 3 : 158));
  put(240, 60, s => 158 - Math.round(s / 2));
  put(300, 240, s => (s < 30 ? 140 : 162));
  const zt = HR.zoneTimes(rec, b);
  eq(zt.reduce((x, y) => x + y, 0), 540, 'every 5 s counted once');
  ok(zt[4] >= 390, `most of it at 80-90%: ${zt}`);
  eq(HR.secondsIn(rec, 152, null, t0, t0 + 240e3), 180, 'round 1: 3 minutes at 80%+');
  const marks = [{ kind: 'work', set: 1, round: 1, at: t0 }, { kind: 'rest', set: 1, round: 1, at: t0 + 240e3 }, { kind: 'work', set: 1, round: 2, at: t0 + 300e3 }];
  const st = HR.intervalStats(rec, marks, { lo: 152, hi: null }, t0 + 540e3);
  eq(st.map(x => [x.round, x.secs, x.atTarget]), [[1, 240, 180], [2, 240, 210]]);
  eq([st[0].drop, st[1].drop], [158 - 130, null], 'the drop over the rest; none after the last round');
});
test('interval timer: a steady stretch runs for its length or until you stop, and counts once a minute is done', () => {
  const open = IV.clean({ mode: 'steady', work: 0, rest: 30, rounds: 5, sets: 3, prep: 10, exercises: ['a', 'b'], hr: { lo: 60, hi: 70, hold: true, goal: 30 } });
  eq([open.mode, open.work, open.rest, open.rounds, open.sets, open.exercises, open.hr], ['steady', 0, 0, 1, 1, ['a'], { lo: 60, hi: 70, hold: false, alert: false, goal: 30 }],
    'one stretch, one exercise, no waiting for the heart rate (nothing to wait for)');
  const ph = IV.phases(open);
  eq(ph.map(p => [p.kind, p.secs, !!p.open]), [['prep', 10, false], ['work', IV.OPEN_SECS, true]]);
  eq(IV.roundsDone(ph, 10e3 + 59e3), [], 'under a minute: nothing to log');
  eq(IV.roundsDone(ph, 10e3 + 25 * 60e3)[0].rounds, [{ round: 1, endMs: 10e3 + 25 * 60e3 }], 'stopped at 25 minutes: logged');
  eq(IV.describe(open), 'Until you stop at 60-70% of max, aiming for 30 min there');
  const fixed = IV.clean({ mode: 'steady', work: 2700, hr: { lo: 60, hi: 70 } });
  eq([fixed.work, IV.describe(fixed), IV.phases(fixed).at(-1).open], [2700, '45 min at 60-70% of max', undefined]);
  eq(IV.clean({ mode: 'steady', work: 10 }).work, 60, 'at least a minute');
  eq(IV.clean({ work: 30 }).mode, 'intervals');
  // v33: the zone 2 timer becomes steady (unless changed), and "until I stop" goes in before it.
  const v32 = seed();
  v32.version = 32;
  v32.intervals.presets = [{ id: 'iv-tabata', name: 'Tabata', work: 20, rest: 10, rounds: 8, sets: 1, setRest: 60, prep: 10 },
    { id: 'iv-z2-45', name: 'Zone 2 · 45 min', work: 2700, rest: 0, rounds: 1, sets: 1, setRest: 0, prep: 10, hr: { lo: 60, hi: 70, alert: true } }];
  const m = migrate(v32);
  eq(m.intervals.presets.map(p => [p.id, p.mode]), [['iv-tabata', undefined], ['iv-z2-open', 'steady'], ['iv-z2-45', 'steady'], ['iv-ronnestad', undefined], ['iv-maxhr', 'test']]);
});
test('max heart-rate test: fixed steps, peaking in an all-out minute, logged as one stretch', () => {
  const c = IV.clean({ mode: 'test', work: 99, rounds: 7, hr: { lo: 80 }, exercises: ['ex-assault-bike', 'ex-ski'] });
  eq([c.mode, c.hr, c.exercises, c.rounds], ['test', null, ['ex-assault-bike'], 1]);
  const list = IV.phases(c);
  eq(list.map(p => p.label ?? p.kind), ['prep', 'Warm up', 'Hard', 'Easy', 'Build', 'All out', 'Cool down']);
  eq(IV.totalSecs(c), 10 + 24 * 60);
  eq(list.filter(p => p.peak).map(p => p.label), ['All out']);
  eq(IV.describe(c), 'Warm up 10 min · Hard 3 min · Easy 3 min · Build 2 min · All out 1 min · Cool down 5 min · 24:10');
  // One round once a minute is in (not counting get-ready); nothing before.
  eq(IV.roundsDone(list, 50e3), []);
  eq(IV.roundsDone(list, 15 * 60e3), [{ set: 1, exerciseId: 'ex-assault-bike', rounds: [{ round: 1, endMs: 15 * 60e3 }] }]);
  eq(IV.roundsDone(list, 99 * 60e3)[0].rounds[0].endMs, IV.totalSecs(c) * 1000);
  ok(IV.oneGo(c) && IV.oneGo({ mode: 'steady' }) && !IV.oneGo({ mode: 'intervals' }));
  // v36: the test goes in after the built-in heart-rate timers, before your own; not twice.
  const old = seed();
  old.version = 35;
  old.intervals.presets = old.intervals.presets.filter(p => p.id !== 'iv-maxhr').concat({ id: 'ivu-mine', name: 'Mine', work: 30, rest: 30, rounds: 5, sets: 1, setRest: 0, prep: 10 });
  const m = migrate(old);
  eq(m.intervals.presets.map(p => p.id).slice(-3), ['iv-ronnestad', 'iv-maxhr', 'ivu-mine']);
  eq(migrate({ ...structuredClone(m), version: 35 }).intervals.presets.filter(p => p.id === 'iv-maxhr').length, 1);
});
test('v37: Mash & flow (17 timed holds, each with a video) and the Rønnestad 30/15 timer', () => {
  const r = M.FLOW_ROUTINE, ex = M.flowExercises();
  eq([r.items.length, ex.length], [17, 17]);
  ok(ex.every(e => e.sets === 1 && e.hold >= 30 && e.track.hold && e.parts.every(p => M.BODY_PARTS.includes(p)) && /youtube\.com\/results/.test(M.videoSearch(e.video))));
  eq(['mob-flow-lunge-twist', 'mob-flow-scorpion', 'mob-mash-calf'].map(id => M.doseText(ex.find(e => e.id === id))), ['1 × 30s/side', '1 × 30–45s', '1 × 45–60s/side']);
  const old = seed();
  old.version = 36;
  old.mobility.exercises = old.mobility.exercises.filter(e => !e.id.startsWith('mob-flow-') && !e.id.startsWith('mob-mash-'));
  old.mobility.routines = old.mobility.routines.filter(x => x.id !== r.id);
  old.intervals.presets = old.intervals.presets.filter(p => p.id !== 'iv-ronnestad');
  const m = migrate(old);
  ok(m.mobility.routines.find(x => x.id === r.id)?.items.every(id => m.mobility.exercises.some(e => e.id === id)));
  eq(m.intervals.presets.map(p => p.id).slice(-2), ['iv-ronnestad', 'iv-maxhr']);
  const ro = IV.clean(m.intervals.presets.find(p => p.id === 'iv-ronnestad'));
  eq([IV.phases(ro).filter(p => p.kind === 'work').length, IV.totalSecs(ro), ro.hr.lo], [39, 2080, 90]);
});
test('photos: kept at screen size, played in a shuffled order', () => {
  eq([Ph.fitSize(4000, 3000), Ph.fitSize(1080, 2400), Ph.fitSize(800, 600)], [{ w: 1600, h: 1200 }, { w: 720, h: 1600 }, { w: 800, h: 600 }]);
  let k = 0;
  const r = () => [0.9, 0.1, 0.5, 0.3][k++ % 4];
  const sh = Ph.shuffle([1, 2, 3, 4, 5], r);
  eq([sh.length, [...sh].sort().join()], [5, '1,2,3,4,5'], 'every photo once');
});
atest('photos: added from picked files, shrunk, listed, read back and removed', async () => {
  await Ph.clear();
  const c = document.createElement('canvas'); c.width = 3200; c.height = 2400;
  c.getContext('2d').fillRect(0, 0, 3200, 2400);
  const big = await new Promise(res => c.toBlob(res, 'image/png'));
  const r = await Ph.add([new File([big], 'a.png', { type: 'image/png' }), new File(['not a photo'], 'b.heic', { type: 'image/heic' })]);
  eq([r.added, r.failed], [1, 1], 'the unreadable one is counted, not kept');
  const [id] = await Ph.ids();
  const blob = await Ph.get(id);
  const bmp = await createImageBitmap(blob);
  eq([blob.type, bmp.width, bmp.height], ['image/jpeg', 1600, 1200]);
  ok(await Ph.clear());
  eq(await Ph.count(), 0);
});
// ---------- lunges and single-leg work as their own category (categories.js splitLunges, v35) ----------
test('lunges, split squats, step-ups and single-leg squats get their own category; squats stay', () => {
  const s = seed(), fam = id => s.exercises.find(e => e.id === id)?.familyId;
  const lunge = s.families.find(f => f.id === 'fam-lunge');
  eq([lunge?.name, lunge?.defaultExerciseId], ['Lunges & single-leg', 'ex-bss']);
  eq(['ex-bss', 'gs-walking-lunges', 'gs-split-squat', 'gs-plate-side-step-ups', 'gs-skater-squat', 'ex-pistol'].map(fam), Array(6).fill('fam-lunge'));
  eq(['Back squat', 'Front squat', 'Goblet squat'].map(n => s.exercises.find(e => e.name === n)?.familyId), Array(3).fill('fam-squat'));
  eq(['ex-jump-lunge', 'gs-jump-step-up'].map(fam), ['fam-jumps', 'fam-jumps'], 'jumps stay jumps');
  ok(CAT.splitLunges(s) && s.families.filter(f => f.id === 'fam-lunge').length === 1, 'once only');
});
test('v35: a goal naming a lunge moves with it; a squat goal used for lunges lately goes too; one used for squats stays', () => {
  const old = seed();
  old.version = 34;
  // As it was before: everything in Squat pattern.
  for (const e of old.exercises) if (e.familyId === 'fam-lunge') e.familyId = 'fam-squat';
  old.families = old.families.filter(f => f.id !== 'fam-lunge');
  old.slots.push({ id: 'sl-t2-sq', familyId: 'fam-squat', tier: 'T2', quota: 1, priority: 2 }, { id: 'sl-t3-bss', familyId: 'fam-squat', exerciseId: 'ex-bss', tier: 'T3', quota: 1, priority: 1 });
  const blocks = (slotId, ex) => ex.map((exerciseId, i) => ({ id: `b${slotId}${i}`, slotId, exerciseId, tier: 'T2', schemeId: 's-t2-3x8', swaps: [] }));
  old.sessions.push({ id: 'o1', status: 'done', blocks: [...blocks('sl-t2-sq', ['ex-bss', 'gs-split-squat', 'ex-bss']), ...blocks('sl-t1-squat', ['ex-back-squat', 'ex-front-squat'])] });
  const m = migrate(old), slot = id => m.slots.find(x => x.id === id);
  eq([slot('sl-t2-sq').familyId, slot('sl-t3-bss').familyId, slot('sl-t1-squat').familyId], ['fam-lunge', 'fam-lunge', 'fam-squat']);
  eq(m.version, CURRENT_VERSION);
});
test('a squat goal and a lunge goal can both come up in one workout', () => {
  const s = seed();
  s.settings.bodyweight = 200;
  s.slots.push({ id: 'sl-t2-lunge', familyId: 'fam-lunge', tier: 'T2', quota: 2, priority: 3 });
  for (const sl of s.slots) if (sl.id !== 'sl-t1-squat' && sl.id !== 'sl-t2-lunge') sl.quota = 0;
  s.exercises.find(e => e.id === 'ex-back-squat').testedMax = { load: 315, at: Date.now() };
  const r = L.buildSuggestion(s, ci({ minutes: 60, fatigue: 1, lean: 'lower' }));
  const fams = r.blocks.filter(b => L.isStrength(b.tier)).map(b => s.exercises.find(e => e.id === b.exerciseId).familyId);
  ok(fams.includes('fam-squat') && fams.includes('fam-lunge'), r.blocks.map(b => `${b.tier} ${b.exerciseId}`).join());
});

// ---------- usage (js/usage.js) ----------
test('usage: a daily roll-up of screens, taps, sheets backed out of and errors; summed over a range; old days dropped', () => {
  const log = U.empty(), now = Date.now(), DAY = 864e5;
  U.addScreen(log, 'today:workout', 0, true, now); U.addScreen(log, 'today:workout', 20 * 60e3, false, now);
  U.addScreen(log, 'heart', 5 * 60e3, true, now - DAY); U.addScreen(log, 'today:workout', 99 * 60e3, true, now - DAY);
  U.addAction(log, 'check', now); U.addAction(log, 'check', now); U.addAction(log, 'regen', now - DAY);
  U.addSheet(log, 'swapEx', true, now); U.addSheet(log, 'swapEx', false, now); U.addSheet(log, 'addEx', false, now);
  U.addError(log, 'x is not   defined', now); U.addError(log, 'x is not defined', now);
  U.addAction(log, 'old', now - 200 * DAY);
  const sum = U.summarize(log, 30, { screens: ['today:workout', 'heart', 'timer:run'], actions: ['check', 'regen', 'footStart'] }, now);
  eq(sum.days, 2);
  eq(sum.screens.map(x => [x.name, x.views, Math.round(x.ms / 60e3)]), [['today:workout', 2, 50], ['heart', 1, 5]], 'a screen left open over 30 min counts 30');
  eq(sum.actions, [{ name: 'check', n: 2 }, { name: 'regen', n: 1 }]);
  eq(sum.backedOut, [{ name: 'swapEx', opened: 2, out: 1 }], 'addEx was used each time: not listed');
  eq([sum.unusedScreens, sum.unusedActions], [['timer:run'], ['footStart']]);
  eq(sum.errors, [{ msg: 'x is not defined', n: 2 }]);
  eq(U.summarize(log, 1, undefined, now).days, 1, 'one day: today only');
  U.prune(log, now);
  ok(!Object.keys(log.days).some(k => k < L.dayKey(now - 181 * DAY)), 'over 180 days old: gone');
  const text = U.summaryText(sum, 30);
  ok(/used on 2 days, 55 min/.test(text) && /today:workout: 50 min, 2/.test(text) && /swapEx 1\/2/.test(text) && /Actions never used \(1\): footStart/.test(text), text);
});

// ---------- foot strength (js/foot.js) ----------
// A logged foot item: `sets` as [side, reps, hold] (done at `t`).
const footItem = (exerciseId, t, sets, extra = {}) => ({ id: L.uid(), exerciseId, note: '', ...extra,
  sets: sets.map(([side, reps, hold]) => ({ id: L.uid(), done: true, at: t, side, reps, hold })) });
const footSession = (s, t, items) => s.mobility.sessions.push({ id: L.uid(), day: L.dayKey(t), startedAt: t, status: 'done', routineId: Ft.ROUTINE_ID, items });
test('foot strength: seven exercises in order, every one with a video; v34 adds them, the routine and the toe', () => {
  const s = seed();
  const r = s.mobility.routines.find(x => x.id === Ft.ROUTINE_ID);
  eq(r.items.map(id => s.mobility.exercises.find(e => e.id === id).name), ['Big toe mobility', 'Toe yoga', 'Big toe abduction', 'Short foot (arch doming)', 'Big toe isometric press', 'Single-leg balance', 'Single-leg calf raise (3s down)']);
  ok(r.items.every(id => M.videoSearch(s.mobility.exercises.find(e => e.id === id).video)?.startsWith('https://www.youtube.com/')), 'videos');
  eq([r.weekly, s.morning.parts], [5, ['Left big toe']]);
  const old = seed(); old.version = 33; old.mobility.routines = old.mobility.routines.filter(x => x.id !== Ft.ROUTINE_ID);
  old.mobility.exercises = old.mobility.exercises.filter(e => !e.id.startsWith('foot-')); old.morning.parts = ['Knee'];
  const m = migrate(old);
  eq([m.mobility.routines.some(x => x.id === Ft.ROUTINE_ID), m.mobility.exercises.filter(e => e.id.startsWith('foot-')).length, m.morning.parts], [true, 7, ['Knee', 'Left big toe']]);
  eq(M.doseText(s.mobility.exercises.find(e => e.id === 'foot-balance')), '2 × 30–45s · per foot');
});
test('foot strength: left and right logged apart, each row labelled, an optional extra left set, last level kept', () => {
  const s = seed();
  const ex = id => s.mobility.exercises.find(e => e.id === id);
  const it = M.newItem(s, ex('foot-toe-mobility'));
  eq(it.sets.map(x => [x.side, x.label, x.hold, !!x.optional]), [['L', 'Circles ↻', 30, false], ['R', 'Circles ↻', 30, false], ['L', 'Circles ↺', 30, false], ['R', 'Circles ↺', 30, false],
    ['L', 'Traction × 3', 10, false], ['R', 'Traction × 3', 10, false], ['L', 'Extra', 10, true]]);
  eq(M.setText(ex('foot-short-foot'), { side: 'L', reps: 10, hold: 8 }), 'L 10 8s');
  footSession(s, Date.now() - 864e5, [footItem('foot-toe-yoga', Date.now() - 864e5, [['L', 10], ['R', 10]], { level: 1, control: 4 })]);
  eq(M.newItem(s, ex('foot-toe-yoga')).level, 1, 'starts at last time\'s level');
  const calf = M.newItem(s, ex('foot-calf-raise'));
  eq(calf.sets.map(x => [x.side, x.reps]), [['L', 20], ['R', 20], ['L', 20]]);
});
test('foot strength: the next level after 3 sessions of control 4+, or 45 s on both feet; calf load and a lagging left', () => {
  const s = seed(), ex = id => s.mobility.exercises.find(e => e.id === id), day = n => Date.now() - n * 864e5;
  for (const [n, c] of [[3, 4], [2, 5]]) footSession(s, day(n), [footItem('foot-toe-yoga', day(n), [['L', 10], ['R', 10]], { level: 0, control: c })]);
  eq(Ft.readyForNext(s, ex('foot-toe-yoga')), null, 'two good sessions: not yet');
  footSession(s, day(1), [footItem('foot-toe-yoga', day(1), [['L', 10], ['R', 10]], { level: 0, control: 4 })]);
  eq(Ft.readyForNext(s, ex('foot-toe-yoga'))?.next, 1, 'three: unassisted next');
  eq(Ft.readyForNext(s, ex('foot-toe-yoga'), 2), null, 'standing is the last level');
  footSession(s, day(1), [footItem('foot-balance', day(1), [['L', null, 45], ['R', null, 40], ['L', null, 45], ['R', null, 45]], { level: 0 })]);
  eq(Ft.readyForNext(s, ex('foot-balance')), null, '40 s on the right once: not yet');
  footSession(s, day(0), [footItem('foot-balance', day(0), [['L', null, 45], ['R', null, 46], ['L', null, 50], ['R', null, 45]], { level: 0 })]);
  eq(Ft.readyForNext(s, ex('foot-balance'))?.next, 1, '45 s everywhere: eyes closed next');
  footSession(s, day(0), [footItem('foot-calf-raise', day(0), [['L', 15], ['R', 20]])]);
  eq([Ft.calfReport(s).addLoad, Ft.calfReport(s).lagging], [false, 5], 'left 15, right 20: lagging by 5');
  footSession(s, day(0) + 1, [footItem('foot-calf-raise', day(0) + 1, [['L', 20], ['R', 22]])]);
  eq([Ft.calfReport(s).addLoad, Ft.calfReport(s).lagging], [true, 0], '20 on the left: add load; 2 behind is fine');
});
test('foot strength: a day counts when every exercise is done, in chunks or several times; the calf raise can be skipped', () => {
  const s = seed(), r = s.mobility.routines.find(x => x.id === Ft.ROUTINE_ID);
  const { start, end } = L.weekBounds(s, Date.now());
  const t = L.startOfDay(Date.now()) + 9 * 3600e3;
  eq(Ft.remainingToday(s, t), r.items, 'nothing yet: all of it');
  footSession(s, t, ['foot-toe-yoga', 'foot-toe-abduction', 'foot-short-foot', 'foot-toe-press'].map(id => footItem(id, t, [['L', 10], ['R', 10]])));
  eq(Ft.remainingToday(s, t + 1), ['foot-toe-mobility', 'foot-balance', 'foot-calf-raise'], 'after the desk part: the rest');
  eq(Ft.remainingToday(s, t + 1, true), ['foot-toe-mobility', 'foot-balance'], 'calf work today: no calf raise');
  eq(Ft.week(s, start, end, t + 1).doneToday, false);
  footSession(s, t + 3600e3, ['foot-toe-mobility', 'foot-balance'].map(id => footItem(id, t + 3600e3, [['L', null, 30], ['R', null, 30]])));
  const w = Ft.week(s, start, end, t + 3600e3 + 1);
  eq([w.days, w.doneToday, w.target], [1, true, 5], 'done in two chunks, calf raise skipped');
  footSession(s, t + 7200e3, r.items.map(id => footItem(id, t + 7200e3, [['L', 10], ['R', 10]])));
  eq(Ft.week(s, start, end, t + 7200e3 + 1).days, 1, 'a second round the same day is still one day');
  eq(Ft.remainingToday(s, t + 7200e3 + 1), r.items, 'and a new round offers all of it');
});
test('foot strength: the toe over 3/10 two mornings running is flagged, and stops jumps like any sore part', () => {
  const s = seed(), now = Date.now(), d = n => L.dayKey(now - n * 864e5);
  s.morning.log = [{ day: d(0), pain: { 'Left big toe': 5 } }, { day: d(1), pain: { 'Left big toe': 3 } }];
  eq(Ft.toeWarning(s, now), null, '3 yesterday is not over the limit');
  s.morning.log[1].pain['Left big toe'] = 4;
  eq(Ft.toeWarning(s, now), [5, 4]);
  s.morning.log = [{ day: d(1), pain: { 'Left big toe': 6 } }, { day: d(2), pain: { 'Left big toe': 5 } }];
  eq(Ft.toeWarning(s, now), [6, 5], 'yesterday and the day before still warn before today\'s check');
  s.morning.log = [{ day: d(0), pain: { 'Left big toe': 6 } }, { day: d(2), pain: { 'Left big toe': 5 } }];
  eq(Ft.toeWarning(s, now), null, 'not running');
  s.morning.log = [{ id: 'x', day: d(0), at: now, energy: null, pain: { 'Left big toe': 5 } }];
  eq(Mo.jumpPain(s, now).map(x => [x.part, x.relief.holds]), [['Left big toe', ['foot-toe-press']]]);
});
test('heart analytics: training load, calories from heart rate, drift over a steady effort', () => {
  const b = HR.basis({ hrMax: 190 }), t0 = 1_000_000;
  let rec = null;
  for (let s = 0; s < 3600; s += 5) rec = HR.addSample(rec, t0 + s * 1000, s < 1800 ? 125 : 130); // an hour of zone 2
  eq(HR.load(rec, b), 120, 'an hour in zone 2: 60 min × 2');
  let hard = null;
  for (let s = 0; s < 600; s += 5) hard = HR.addSample(hard, t0 + s * 1000, 160);
  eq(HR.load(hard, b), 40, '10 minutes in zone 4: 10 × 4');
  eq(HR.calories(rec, { kg: 90, age: 40 }), null, 'calories need sex too');
  const kcal = HR.calories(rec, { kg: 90, age: 40, sex: 'm' });
  ok(kcal > 600 && kcal < 800, `an hour at ~127 bpm, 90 kg, 40, male: ${kcal} kcal (Keytel)`);
  ok(HR.calories(rec, { kg: 65, age: 40, sex: 'f' }) < kcal, 'less for a lighter woman at the same heart rate');
  eq(HR.calories(HR.addSample(null, t0, 70), { kg: 90, age: 40, sex: 'm' }), 0, 'resting rates add nothing');
  eq(HR.drift(rec), { first: 125, second: 130, pct: 4 });
  eq(HR.drift(hard), null, 'under 20 minutes: no drift');
  eq([HR.maxFromAge(40), HR.maxFromAge(5)], [180, null]);
});
test('interval timer: a heart-rate target is kept clean, described, and comes with the new timers', () => {
  eq(IV.cleanHr({ lo: 80, hi: null, hold: 1 }), { lo: 80, hi: null, hold: true, alert: false });
  eq(IV.cleanHr({ lo: 60, hi: 70, goal: 0 }).goal, undefined, 'no goal unless one is set');
  eq([IV.cleanHr({ lo: 70, hi: 60 }).hi, IV.cleanHr({ lo: 20 }), IV.cleanHr(null)], [null, null, null]);
  const x4 = IV.DEFAULT_PRESETS.find(p => p.id === 'iv-4x4-80');
  ok(/4:00 on \/ 1:00 off × 4 at 80%\+ of max \(clock runs at target\)/.test(IV.describe(x4)), IV.describe(x4));
  eq(IV.describe(IV.DEFAULT_PRESETS.find(p => p.id === 'iv-z2-45')), '45 min at 60-70% of max');
  eq(IV.clean({ work: 60, hr: { lo: 85, hi: 95 } }).hr, { lo: 85, hi: 95, hold: false, alert: false });
  // Upgrading: the heart-rate timers go in after yours; settings get their defaults.
  const old = seed();
  old.version = 31;
  old.intervals.presets = [{ id: 'ivu-mine', name: 'Mine', work: 30, rest: 30, rounds: 5, sets: 1, setRest: 0, prep: 10 }];
  delete old.settings.hrMax; delete old.settings.hrMethod;
  const m = migrate(old);
  eq(m.intervals.presets.map(p => p.id), ['ivu-mine', 'iv-z2-open', 'iv-z2-45', 'iv-4x4-80', 'iv-4x4-nor', 'iv-ronnestad', 'iv-maxhr']);
  eq([m.settings.hrMax, m.settings.hrMethod, m.version], [null, 'max', CURRENT_VERSION]);
});
atest('heart rate: connects to the strap, follows its readings, reconnects after a drop, disconnects', async () => {
  const strap = installFakeBluetooth();
  const seen = [];
  const off = HR.onChange(l => seen.push(l.status));
  eq(HR.supported(), true);
  eq(await HR.connect(), 'Powr Labs HR');
  eq(strap.lastFilters, [{ services: ['heart_rate'] }], 'asks only for heart-rate straps');
  eq([HR.live.status, strap.notifying], ['live', true]);
  strap.beat(138);
  eq([HR.live.bpm, HR.fresh()], [138, true]);
  strap.beat(301);
  eq(HR.live.bpm, 138, 'a garbled reading is ignored');
  strap.drop();
  eq([HR.live.status, HR.live.bpm, HR.fresh()], ['lost', null, false], 'dropped: reconnecting');
  await new Promise(r => setTimeout(r, 1200));
  eq([HR.live.status, strap.connects], ['live', 2], 'back after a second');
  HR.disconnect();
  eq(HR.live.status, 'off');
  strap.drop();
  await new Promise(r => setTimeout(r, 1200));
  eq([HR.live.status, strap.connects], ['off', 2], 'no reconnecting after you disconnect');
  ok(await HR.reconnect('Powr Labs HR'), 'the strap picked before comes back without the list');
  HR.disconnect();
  strap.cancel = true;
  let msg = '';
  try { await HR.connect(); } catch (e) { msg = e.message; }
  ok(/No strap picked/.test(msg), msg);
  off();
  ok(seen.includes('connecting') && seen.includes('lost'));
});

atest('sync: the first upload, then nothing to do, then a change is pushed', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    eq((await Sync.sync()).kind, 'uploaded');
    const row = fake.row(EMAIL);
    eq([row.rev, row.sets, row.workouts, row.data.sets.length, row.data.timer], [1, 4, 1, 4, null]);
    eq(Cloud.record().baseRev, 1);
    fake.log.length = 0;
    eq((await Sync.sync()).kind, 'none');
    ok(!fake.log.some(l => l.startsWith('PATCH') || l.startsWith('POST /rest')), 'nothing sent when nothing changed');
    Store.state.settings.bodyweight = 222; Store.save();
    eq((await Sync.sync()).kind, 'pushed');
    eq([fake.row(EMAIL).rev, fake.row(EMAIL).data.settings.bodyweight], [2, 222]);
  });
});
atest('sync: the other device saved and this one changed nothing: it is pulled, after a snapshot', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    const theirs = structuredClone(fake.row(EMAIL).data);
    theirs.sessions.push({ id: 'phone-s', status: 'done', firstSetAt: Date.now(), blocks: [] }); theirs.settings.bodyweight = 180; theirs.savedAt = Date.now() + 5;
    fake.putRow(EMAIL, theirs);
    const r = await Sync.sync();
    eq([r.kind, r.device], ['pulled', 'Other phone']);
    ok(Store.state.sessions.some(x => x.id === 'phone-s') && Store.state.settings.bodyweight === 180);
    eq(Cloud.record().baseRev, 2);
    ok((await V.list()).some(x => x.reason === 'before-sync'), 'what was here is kept');
    eq((await Sync.sync()).kind, 'none');
  });
});
atest('sync: live intervalRun and hrTrack stay local (never dirty sync or get wiped by pull)', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    // Starting an interval timer or HR track shouldn't trigger an upload or leak into the cloud row.
    Store.state.intervalRun = { cfg: { name: 'EMOM' }, startedAt: Date.now() };
    Store.state.hrTrack = { id: 'ht-live', activity: 'Ride', startedAt: Date.now(), hr: { t0: Date.now(), step: 5, v: [135], max: 135 } };
    Store.save();
    eq((await Sync.sync()).kind, 'none', 'live intervalRun/hrTrack do not dirty fingerprint');
    // A pull from another device must not wipe the live intervalRun or hrTrack on this device.
    const theirs = structuredClone(fake.row(EMAIL).data);
    theirs.settings.bodyweight = 185; theirs.savedAt = Date.now() + 5;
    fake.putRow(EMAIL, theirs);
    const r = await Sync.sync();
    eq(r.kind, 'pulled');
    eq(Store.state.settings.bodyweight, 185);
    eq(Store.state.intervalRun?.cfg.name, 'EMOM', 'live intervalRun survived pull');
    eq(Store.state.hrTrack?.id, 'ht-live', 'live hrTrack survived pull');
    eq([fake.row(EMAIL).data.intervalRun, fake.row(EMAIL).data.hrTrack], [null, null], 'cloud row never stores live state');
  });
});
atest('sync: a set logged while the account\'s copy downloads is kept (merged, not overwritten)', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    const theirs = structuredClone(fake.row(EMAIL).data);
    theirs.sessions.push({ id: 'phone-s', status: 'done', firstSetAt: Date.now(), blocks: [] }); theirs.savedAt = Date.now() + 5;
    fake.putRow(EMAIL, theirs);
    // This device has changed nothing when the sync starts (a pull), then a set is ticked mid-download.
    fake.beforeData = () => { Store.state.sets.push({ id: 'mid-pull', sessionId: 'as', exerciseId: 'ex-back-squat', tier: 'T1', load: 200, reps: 3, done: true, loggedAt: Date.now() }); Store.save(); };
    const r = await Sync.sync();
    eq(r.kind, 'merged');
    ok(Store.state.sets.some(x => x.id === 'mid-pull'), 'the set is still here');
    ok(Store.state.sessions.some(x => x.id === 'phone-s'), 'with the other device\'s workout');
    ok(fake.row(EMAIL).data.sets.some(x => x.id === 'mid-pull'), 'and the account has it too');
  });
});
atest('sync: both devices changed: merged, both kept as snapshots, and the account gets the merge', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    const theirs = structuredClone(fake.row(EMAIL).data);
    theirs.sessions.push({ id: 'phone-s', status: 'done', firstSetAt: Date.now(), blocks: [] }); theirs.savedAt = Date.now() + 5;
    fake.putRow(EMAIL, theirs);
    Store.state.sessions.push({ id: 'laptop-s', status: 'done', firstSetAt: Date.now(), blocks: [] }); Store.save();
    const r = await Sync.sync();
    eq(r.kind, 'merged');
    ok(['phone-s', 'laptop-s', 'as'].every(id => Store.state.sessions.some(x => x.id === id)), 'both devices\' workouts here');
    eq(fake.row(EMAIL).rev, 3);
    ok(['phone-s', 'laptop-s'].every(id => fake.row(EMAIL).data.sessions.some(x => x.id === id)), 'and in the account');
    const why = (await V.list()).map(x => x.reason);
    ok(why.includes('before-sync') && why.includes('cloud-copy'), `both sides kept: ${why}`);
  });
});
atest('sync: a deletion travels, and an erased device never wipes the account', async () => {
  const fake = globalThis.__fake = await signedInDevice(loggedData(6, 'a'));
  await withFake(async () => {
    await Sync.sync();
    // Deleted on this device, untouched on the other: gone from the account.
    Store.state.sets = Store.state.sets.filter(x => x.id !== 'a0' && x.id !== 'a1'); Store.save();
    await Sync.sync();
    eq(fake.row(EMAIL).data.sets.length, 4);
    // Deleted on the other device while this one edited something else: both apply.
    const theirs = structuredClone(fake.row(EMAIL).data);
    theirs.sets = theirs.sets.filter(x => x.id !== 'a2'); theirs.savedAt = Date.now() + 5;
    fake.putRow(EMAIL, theirs);
    Store.state.settings.bodyweight = 205; Store.save();
    eq((await Sync.sync()).kind, 'merged');
    eq([Store.state.sets.length, Store.state.settings.bodyweight], [3, 205]);
    // This device gets erased: it asks instead of pushing the empty data.
    Store.replaceState(seed());
    const before = fake.row(EMAIL).rev;
    const r = await Sync.sync();
    eq([r.kind, r.choice], ['ask', 'account']);
    eq(fake.row(EMAIL).rev, before, 'the account is untouched');
  });
});
atest('sync: a device that meets an account with data asks first; each answer does what it says', async () => {
  const fake = globalThis.__fake = await signedInDevice(seed());
  await withFake(async () => {
    const theirs = loggedData(8, 'phone'); theirs.settings.bodyweight = 190;
    fake.putRow(EMAIL, theirs);
    const mine = structuredClone(Store.state);
    const r = await Sync.sync();
    eq([r.kind, r.choice, r.remote.sets, r.remote.workouts], ['ask', 'account', 8, 1]);
    eq(Store.state.sets.length, 0, 'nothing changes until you choose');
    eq(fake.row(EMAIL).rev, 1);
    eq((await Sync.resolve('account')).kind, 'pulled');
    eq([Store.state.sets.length, Store.state.settings.bodyweight], [8, 190]);
    ok((await V.list()).some(x => x.reason === 'cloud-copy' || x.reason === 'before-sync'));
    // Same account, a second fresh device that has its own data: merge both.
    Cloud.update({ baseRev: null }); await V.delKey('cloudBase');
    Store.replaceState(loggedData(3, 'laptop'));
    const r2 = await Sync.sync();
    eq([r2.kind, r2.choice], ['ask', 'merge']);
    eq((await Sync.resolve('merge')).kind, 'merged');
    eq(Store.state.sets.length, 11, 'both devices\' sets');
    eq(fake.row(EMAIL).data.sets.length, 11);
    // Keep this device's: it goes over the account, whose copy stays here as a snapshot.
    Cloud.update({ baseRev: null }); await V.delKey('cloudBase');
    Store.replaceState(loggedData(2, 'tablet'));
    eq((await Sync.sync()).kind, 'ask');
    eq((await Sync.resolve('keep')).kind, 'pushed');
    eq([fake.row(EMAIL).data.sets.length, Store.state.sets.length], [2, 2]);
    ok((await V.list()).filter(x => x.reason === 'cloud-copy').length >= 2, 'the account\'s copies were kept');
  });
});
atest('sync: another device saving mid-push is merged and retried; offline and old-version cases fail safe', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    Store.state.settings.bodyweight = 201; Store.save();
    const theirs = structuredClone(fake.row(EMAIL).data); theirs.sessions.push({ id: 'racer', status: 'done', firstSetAt: 1, blocks: [] }); theirs.savedAt = Date.now() + 5;
    fake.beforePatch = () => fake.putRow(EMAIL, theirs);
    const r = await Sync.sync();
    eq(r.kind, 'merged');
    ok(Store.state.sessions.some(x => x.id === 'racer') && fake.row(EMAIL).data.sessions.some(x => x.id === 'racer') && fake.row(EMAIL).data.settings.bodyweight === 201, 'the race lost nothing');
    // Offline: an error that says so, and nothing touched.
    const keep = JSON.stringify(Store.state.sets);
    Store.state.settings.bodyweight = 202; Store.save();
    fake.offline = true;
    const off = await Sync.sync();
    ok(off.kind === 'error' && off.error.offline && JSON.stringify(Store.state.sets) === keep);
    fake.offline = false;
    eq((await Sync.sync()).kind, 'pushed', 'and it catches up when the network is back');
    // An account copy from a newer build is left alone.
    const future = structuredClone(fake.row(EMAIL).data); future.version = 99; future.savedAt = Date.now() + 10;
    fake.putRow(EMAIL, future);
    const nv = await Sync.sync();
    ok(nv.kind === 'error' && /newer version/.test(nv.error.message) && Store.state.version === CURRENT_VERSION);
  });
});
atest('sync: signed out does nothing; signing out forgets the account link but keeps your data', async () => {
  const fake = globalThis.__fake = await signedInDevice();
  await withFake(async () => {
    await Sync.sync();
    await Sync.signOut();
    ok(!Cloud.signedIn() && Cloud.record().baseRev == null && (await V.getKey('cloudBase')) == null);
    eq((await Sync.sync()).kind, 'skipped');
    eq(Store.state.sets.length, 4, 'your data stays');
    await Cloud.sendCode(EMAIL); await Cloud.verifyCode(EMAIL, '123456');
    eq((await Sync.sync()).kind, 'ask', 'signing back in asks, as on a new device');
  });
});

// ---------- render ----------
// ---------- pace (js/pace.js) ----------
import * as Pace from './pace.js';
const MINUTE = 6e4;
// A finished workout with known timing. `groups`: [[block, ...]], each block { ex, tier, scheme, n, warm? };
// a group of two or more is a superset (alternating sets). `gap`: minutes per set (with its rest), `change`: after a group.
const paceWorkout = (state, { daysAgo = 1, loc = 'loc-basement', groups, gap = 3, change = 4, burst = false }) => {
  const sid = L.uid(), blocks = [];
  let t = NOON(daysAgo);
  const start = t;
  for (const g of groups) {
    const bs = g.map(x => ({ id: L.uid(), tier: x.tier, exerciseId: x.ex, schemeId: x.scheme, swaps: [], ...(x.rest != null ? { restSec: x.rest } : {}) }));
    bs.slice(1).forEach(b => { b.pairOf = bs[0].id; });
    blocks.push(...bs);
    g.forEach((x, i) => { for (let w = 0; w < (x.warm || 0); w++) { state.sets.push({ id: L.uid(), sessionId: sid, blockId: bs[i].id, exerciseId: x.ex, tier: x.tier, reps: 3, done: true, warmup: true, loggedAt: t }); t += MINUTE; } });
    const most = Math.max(...g.map(x => x.n));
    for (let r = 0; r < most; r++) g.forEach((x, i) => {
      if (r >= x.n) return;
      state.sets.push({ id: L.uid(), sessionId: sid, blockId: bs[i].id, exerciseId: x.ex, tier: x.tier, reps: 3, done: true, loggedAt: t });
      t += burst ? 5e3 : gap * MINUTE;
    });
    t += change * MINUTE; // after the last set and its rest
  }
  state.sessions.push({ id: sid, status: 'done', source: 'suggested', locationId: loc, minutes: 45, checkinAt: start - 3600e3, firstSetAt: start, blocks });
  return sid;
};
const squat = { ex: 'ex-front-squat', tier: 'T1', scheme: 's-t1-5x3', n: 5 };
const curl = { ex: 'ex-db-curl', tier: 'T3', scheme: 's-t3-3x15', n: 3 };
const tri = { ex: 'ex-db-oh-tri', tier: 'T3', scheme: 's-t3-3x15', n: 3 };
const fresh = () => { const s = seed(); s.settings.onboarded = true; return s; };
const staticMinutes = (s, b, ctx) => { const off = structuredClone(s); off.settings.learnPace = false; return L.blockMinutes(off, b, ctx); };

test('pace: gaps under 20 s and over 15 min are dropped, and a workout with more than 40% dropped teaches nothing', () => {
  const sess = { id: 'x', blocks: [{ id: 'a', tier: 'T1', exerciseId: 'e' }] };
  const at = mins => mins.map((m, i) => ({ id: `s${i}`, blockId: 'a', done: true, loggedAt: NOON(1) + m * MINUTE }));
  const one = Pace.sessionPace(sess, at([0, 3, 6, 6.2, 9.2, 12.2]));       // one burst of 12 s in five gaps: 20%
  eq([one.skipped, one.kept, one.perSet.map(x => x.minutes)], [false, 4, [3, 3, 3, 3]]);
  const brk = Pace.sessionPace(sess, at([0, 3, 6, 26, 29, 32]));           // a 20-minute break
  eq([brk.skipped, brk.kept], [false, 4]);
  const burst = Pace.sessionPace(sess, at([0, 0.1, 0.2, 0.3, 3, 6]));       // 3 of 5 gaps are bursts: 60%
  eq([burst.skipped, burst.bursty], [true, true]);
  eq(Pace.sessionPace(sess, at([0, 0.1, 3, 6, 9, 12])).skipped, false, 'one of five (20%) is fine');
});

test('pace: per-set time needs 3 workouts with the exercise at the tier; until then the estimate is exactly today’s', () => {
  const s = fresh();
  const b = { id: 'b', tier: 'T1', exerciseId: 'ex-front-squat', schemeId: 's-t1-5x3', swaps: [] };
  const before = L.blockMinutes(s, b);
  eq(before, 11 + 5 + 2, 'scheme + warm-up + changeover');
  paceWorkout(s, { daysAgo: 3, groups: [[squat]] });
  paceWorkout(s, { daysAgo: 2, groups: [[squat]] });
  eq(L.blockMinutes(s, b), before, 'two workouts: still the guess');
  ok(!L.pacedBlocks(s, [b], 'loc-basement'));
  paceWorkout(s, { daysAgo: 1, groups: [[squat]] });
  eq(L.paceFor(s).perSet.get('ex-front-squat|T1|solo'), { minutes: 3, sessions: 3 });
  eq(L.blockMinutes(s, b), 5 * 3 + 5 + 2, 'five sets at 3 minutes, plus the usual warm-up and changeover');
  ok(L.pacedBlocks(s, [b], 'loc-basement'));
  eq(L.schemeTime(s, 'T1', 'ex-front-squat', L.byId(s.schemes, 's-t1-4x3')), 12, 'other schemes scale by their sets');
  eq(L.blockMinutes(s, { ...b, exerciseId: 'ex-back-squat' }), staticMinutes(s, { ...b, exerciseId: 'ex-back-squat' }), 'another exercise keeps the guess');
  s.settings.learnPace = false;
  eq(L.blockMinutes(s, b), before, 'Use my pace off: exactly today’s numbers');
  s.settings.learnPace = true;
  s.settings.paceSince = Date.now();
  eq(L.blockMinutes(s, b), before, 'Reset: earlier workouts stop counting');
});

test('pace: only the last 8 weeks count, and burst-logged workouts change no estimate', () => {
  const s = fresh();
  const b = { id: 'b', tier: 'T1', exerciseId: 'ex-front-squat', schemeId: 's-t1-5x3', swaps: [] };
  for (const d of [60, 61, 62]) paceWorkout(s, { daysAgo: d, groups: [[squat]] });
  eq(L.blockMinutes(s, b), 18, 'nine weeks ago');
  for (const d of [1, 2, 3, 4]) paceWorkout(s, { daysAgo: d, groups: [[squat]], burst: true });
  eq(L.blockMinutes(s, b), 18, 'bursts');
  ok(L.paceFor(s).bursty, 'the next workout shows the logging hint');
});

test('pace: changeover per location needs 5 samples, less the next exercise’s warm-up', () => {
  const s = fresh();
  const b = { id: 'b', tier: 'T3', exerciseId: 'ex-db-curl', schemeId: 's-t3-3x15', swaps: [] };
  const groups = [[squat], [{ ...curl, n: 3 }], [{ ...tri, n: 3 }]]; // two changeovers each: squat→curl, curl→tri
  paceWorkout(s, { daysAgo: 1, groups, change: 4 });
  paceWorkout(s, { daysAgo: 2, groups, change: 4 });
  eq(L.paceFor(s).all.get('loc-basement').samples, 4);
  eq(L.changeoverAt(s, 'loc-basement'), 2, 'four samples: still the setting');
  paceWorkout(s, { daysAgo: 3, groups, change: 4 });
  eq(L.changeoverAt(s, 'loc-basement'), 4, 'T3 has no warm-up, so the gap is the changeover');
  eq(L.changeoverAt(s, 'loc-office'), 2, 'other locations keep the setting');
  eq(L.blockMinutes(s, b, { loc: 'loc-basement' }), 3 * 3 + 4, 'three curl sets at 3 minutes, and the learned changeover');
  eq(L.blockMinutes(s, b, { loc: 'loc-office' }), 3 * 3 + 2);
  // With logged warm-up sets, warm-up is learned too and comes off the changeover.
  const w = fresh();
  for (const d of [1, 2, 3]) paceWorkout(w, { daysAgo: d, groups: [[curl], [{ ...squat, warm: 3 }]], change: 7 });
  eq(L.paceFor(w).warm.get('ex-front-squat|T1'), 3);
  eq(L.paceFor(w).all.get('loc-basement').minutes, 7, 'a 13-minute gap between working sets, less the last curl set’s 3 and 3 of logged warm-up');
});

test('pace: a superset is timed as one group and split evenly between its blocks', () => {
  const s = fresh();
  for (const d of [1, 2, 3]) paceWorkout(s, { daysAgo: d, groups: [[curl, tri]], gap: 1.5 });
  // Six sets 1.5 minutes apart: 9 minutes for the group, 4.5 for each block, 1.5 a set.
  eq(L.paceFor(s).perSet.get('ex-db-curl|T3|pair').minutes, 1.5);
  ok(!L.paceFor(s).perSet.has('ex-db-curl|T3|solo'));
  const a = { id: 'a', tier: 'T3', exerciseId: 'ex-db-curl', schemeId: 's-t3-3x15', swaps: [] };
  const p = { id: 'p', tier: 'T3', exerciseId: 'ex-db-oh-tri', schemeId: 's-t3-3x15', swaps: [], pairOf: 'a' };
  eq(L.blockMinutes(s, a, { blocks: [a, p], loc: 'loc-office' }), 4.5 + 2);
  eq(L.blockMinutes(s, p, { blocks: [a, p], loc: 'loc-office' }), 4.5 + 1, 'the partner’s changeover is shared');
  eq(L.blockMinutes(s, a, { loc: 'loc-office' }), 6 + 2, 'done alone: no solo time learned, so the guess');
});

test('pace: rest changed today moves that block’s estimate by the difference', () => {
  const s = fresh();
  const b = { id: 'b', tier: 'T1', exerciseId: 'ex-front-squat', schemeId: 's-t1-5x3', swaps: [] };
  eq(L.blockMinutes(s, { ...b, restSec: 210 }) - L.blockMinutes(s, b), 5, 'a minute more rest on each of five sets');
});

test('pace: suggestions fill the time with your pace and never run over', () => {
  const s = fresh();
  // A slow lifter: 5 minutes a set on the squat.
  for (const d of [2, 4, 6]) paceWorkout(s, { daysAgo: d, groups: [[squat]], gap: 5 });
  for (const m of [30, 45, 60, 90]) {
    const c = ci({ minutes: m, fatigue: 2 });
    const r = L.buildSuggestion(s, c);
    ok(L.blocksMinutes(s, r.blocks, c.locationId) <= m + 1e-9, `${m} min: ${L.blocksMinutes(s, r.blocks, c.locationId)}`);
  }
});

// ---------- weekly review (js/review.js) ----------
import * as R from './review.js';
// The weighted-dip goal as in a real backup: it names Weighted dip, which needs a dip station and a belt in one place.
const reviewState = () => { const s = seed(); s.settings.onboarded = true; L.byId(s.slots, 'sl-t2-dip').exerciseId = 'ex-wdip'; return s; };
const famEx = (s, fam) => L.familyMembers(s, fam).find(e => !e.archived && e.metric !== 'load_reps')?.id ?? L.familyMembers(s, fam)[0].id;
// One finished workout at `t`: items [exerciseId, tier, sets, reps], optional `why` rows and blocks.
const logWorkout = (s, t, items, extra = {}) => {
  const sid = L.uid();
  items.forEach(([exerciseId, tier, n, reps], j) => { for (let i = 0; i < n; i++) s.sets.push({ id: L.uid(), sessionId: sid, blockId: `${sid}-${j}`, exerciseId, tier, reps, load: null, done: true, loggedAt: t + (j * 10 + i) * 6e4 }); });
  s.sessions.push({ id: sid, day: L.dayKey(t), status: 'done', source: 'suggested', locationId: 'loc-basement', minutes: 45, checkinAt: t - 6e5, firstSetAt: t, blocks: items.map(([exerciseId, tier], j) => ({ id: `${sid}-${j}`, tier, exerciseId, schemeId: 's-t3-3x15', swaps: [] })), ...extra });
  return sid;
};
const weekAgo = (s, n) => L.weekBounds(s, Date.now() - n * 7 * DAY).start;
const dayIn = (start, d) => start + d * DAY + 12 * 3600e3;

test('review: a week with 3 workouts, totals and goals match creditWeek', () => {
  const s = reviewState();
  const w = weekAgo(s, 1), arms = famEx(s, 'fam-arms'), back = famEx(s, 'fam-upperback');
  logWorkout(s, dayIn(w, 0), [[arms, 'T3', 3, 15], [back, 'T3', 3, 15]]);
  logWorkout(s, dayIn(w, 2), [[arms, 'T3', 3, 15]]);
  logWorkout(s, dayIn(w, 4), [[back, 'T3', 2, 5]]); // short of the dose
  const r = R.weekReview(s, w);
  const c = L.creditWeek(s, w + 3600e3);
  ok(r.finished);
  eq([r.totals.workouts, r.totals.sets, r.totals.byTier.T3], [3, 11, 11]);
  eq(r.totals.minutes, 12 + 2 + 1, 'first set to last per workout');
  for (const g of r.goals) eq(g.filled, c.slots.get(g.slotId).filled, g.label);
  eq(r.totals.filled, [...c.slots.values()].reduce((n, x) => n + x.filled, 0));
  eq(r.totals.quota, s.slots.reduce((n, sl) => n + sl.quota, 0));
  const ga = r.goals.find(g => g.slotId === 'sl-t3-arms'), gb = r.goals.find(g => g.slotId === 'sl-t3-upperback');
  eq([ga.met, ga.reason, gb.filled, gb.reason], [true, null, 1, 'short']);
  eq(r.totals.goalsMet, r.goals.filter(g => g.met).length);
  ok(/3 workouts/.test(R.reviewText(s, r)) && /T3 Biceps \(pump\): 2\/2 ✓/.test(R.reviewText(s, r)), R.reviewText(s, r));
});

test('review: why a goal slipped, first match wins', () => {
  const s = reviewState();
  const w = weekAgo(s, 1), arms = famEx(s, 'fam-arms');
  const why = (slotId, note) => ({ slotId, label: '?', score: 1, why: [], picked: false, note });
  logWorkout(s, dayIn(w, 0), [[arms, 'T3', 3, 15]], { why: [
    why('sl-t2-clean', 'power work waits for a fresh day'), why('sl-t2-clean', 'no scheme fits remaining time'),
    why('sl-t2-incline', 'no scheme fits remaining time'), why('sl-t2-incline', 'T2 cap reached'),
    why('sl-t1-squat', 'score too low vs. top pick'), why('sl-t2-jumps', 'jumps are off today (turn on Add jumps)')] });
  logWorkout(s, dayIn(w, 1), [[arms, 'T3', 1, 5]]);
  s.sessions.at(-1).blocks.push({ id: 'x', tier: 'T3', slotId: 'sl-t3-core', exerciseId: famEx(s, 'fam-core'), schemeId: 's-t3-3x15', swaps: [{ type: 'exercise', from: 'a', to: 'b', at: dayIn(w, 1) }] });
  const r = R.weekReview(s, w);
  const reason = id => r.goals.find(g => g.slotId === id).reason;
  eq(reason('sl-t2-dip'), 'gear', 'weighted dip: no location has a dip station and a belt');
  eq(reason('sl-t3-core'), 'swapped');
  eq(reason('sl-t2-clean'), 'fresh', 'before never fit the time');
  eq(reason('sl-t2-incline'), 'time', 'before other goals came first');
  eq(reason('sl-t1-squat'), 'others');
  eq(reason('sl-t2-jumps'), 'jumps');
  L.byId(s.slots, 'sl-tq-clean').quota = 3;
  eq(R.weekReview(s, w).goals.find(g => g.slotId === 'sl-tq-clean').reason, 'workouts', 'quota 3, two workout days');
});

test('review: ease off after 2 missed weeks (across a changed week start), pause at 1, and the weighted-dip goal gets a fix', () => {
  const s = reviewState();
  s.settings.weekStartDay = 3; // Wednesday
  const w = weekAgo(s, 1), back = famEx(s, 'fam-upperback'), arms = famEx(s, 'fam-arms');
  logWorkout(s, dayIn(weekAgo(s, 3), 0), [[arms, 'T3', 3, 15], [back, 'T3', 3, 15]]); // first use: upper back once
  logWorkout(s, dayIn(weekAgo(s, 3), 1), [[arms, 'T3', 3, 15], [back, 'T3', 3, 15]]); // ...and twice: met that week
  logWorkout(s, dayIn(weekAgo(s, 2), 0), [[arms, 'T3', 3, 15]]);
  logWorkout(s, dayIn(w, 0), [[arms, 'T3', 3, 15]]);
  logWorkout(s, dayIn(w, 1), [[arms, 'T3', 3, 15]]);
  const r = R.weekReview(s, w);
  const gb = r.goals.find(g => g.slotId === 'sl-t3-upperback');
  eq(gb.missed, 2, 'missed last week and the one before, met the week before that');
  const p = id => r.proposals.find(x => x.id === id);
  eq(p('ease:sl-t3-upperback').change, { quota: 1 });
  eq(p('ease:sl-t1-squat').change, { quota: 0 }, 'at 1: pause');
  ok(!p('ease:sl-t3-arms'), 'met goals are not eased');
  const dip = p('gear:sl-t2-dip');
  ok(dip && dip.kind === 'gear' && /Weighted dip: no location has the gear/.test(dip.text), JSON.stringify(dip));
  eq(dip.change, { exerciseId: 'ex-wring-dip' }, 'the office has rings and a belt');
  // A week in progress proposes no ease-off yet.
  const now = R.weekReview(s, L.weekBounds(s).start);
  ok(!now.finished && !now.proposals.some(x => x.kind === 'ease'));
});

test('review: step up when met by mid-week twice and there is room; trim T3 quotas when over budget', () => {
  const s = reviewState();
  s.slots = s.slots.filter(sl => sl.id === 'sl-t3-arms');
  s.settings.week = { workouts: 3, minutes: 60 };
  const arms = famEx(s, 'fam-arms');
  for (const n of [1, 2]) { logWorkout(s, dayIn(weekAgo(s, n), 0), [[arms, 'T3', 3, 15]]); logWorkout(s, dayIn(weekAgo(s, n), 2), [[arms, 'T3', 3, 15]]); }
  const r = R.weekReview(s, weekAgo(s, 1));
  eq(r.proposals.map(p => [p.id, p.change]), [['step:sl-t3-arms', { quota: 3 }]]);
  // Late in the week only: no step up.
  const late = reviewState(); late.slots = late.slots.filter(sl => sl.id === 'sl-t3-arms'); late.settings.week = { workouts: 3, minutes: 60 };
  for (const n of [1, 2]) { logWorkout(late, dayIn(weekAgo(late, n), 4), [[arms, 'T3', 3, 15]]); logWorkout(late, dayIn(weekAgo(late, n), 5), [[arms, 'T3', 3, 15]]); }
  eq(R.weekReview(late, weekAgo(late, 1)).proposals, []);
  // Over budget: T3 quotas come down, largest first.
  const o = reviewState();
  o.settings.week = { workouts: 2, minutes: 30 };
  o.slots.find(sl => sl.id === 'sl-t3-core').quota = 4;
  logWorkout(o, dayIn(weekAgo(o, 1), 0), [[arms, 'T3', 3, 15]]);
  const trim = R.weekReview(o, weekAgo(o, 1)).proposals.find(p => p.kind === 'budget');
  ok(trim && trim.change.trims.every(t => t.quota < L.byId(o.slots, t.slotId).quota) && trim.change.trims.some(t => t.slotId === 'sl-t3-core'), JSON.stringify(trim));
  ok(/Core 4→/.test(trim.text), 'the largest comes down');
  R.applyProposal(o, trim);
  for (const t of trim.change.trims) eq(L.byId(o.slots, t.slotId).quota, t.quota);
});

test('review: a lift at the same load 3 sessions running is flagged, and nothing applies it', () => {
  const s = reviewState();
  for (const n of [3, 2, 1]) s.sets.push(...[0, 1, 2].map(i => ({ id: L.uid(), sessionId: `fs${n}`, blockId: `fs${n}`, exerciseId: 'ex-front-squat', tier: 'T1', schemeId: 's-t1-5x3', load: 185, reps: 3, done: true, loggedAt: dayIn(weekAgo(s, n), 1) + i * 6e4 })));
  const r = R.weekReview(s, weekAgo(s, 1));
  const l = r.lifts.find(x => x.exerciseId === 'ex-front-squat');
  eq([l.trend, l.load], ['stalled', 185]);
  const flag = r.proposals.find(p => p.kind === 'stalled');
  ok(flag && flag.change === null && !R.applyProposal(s, flag));
});

test('review: a proposal skipped twice is not offered again; records keep 26 weeks; migration adds reviews', () => {
  const s = reviewState();
  const arms = famEx(s, 'fam-arms');
  logWorkout(s, dayIn(weekAgo(s, 4), 0), [[arms, 'T3', 3, 15]]);
  const id = 'gear:sl-t2-dip';
  for (const n of [3, 2]) {
    const r = R.weekReview(s, weekAgo(s, n));
    ok(r.proposals.some(p => p.id === id), `offered in week -${n}`);
    R.recordReview(s, r).proposals.find(p => p.id === id).status = 'skipped';
  }
  ok(!R.weekReview(s, weekAgo(s, 1)).proposals.some(p => p.id === id), 'skipped twice');
  for (let i = 0; i < 30; i++) R.recordReview(s, { weekStart: i * 7 * DAY, totals: {}, proposals: [] });
  eq(s.reviews.length, R.KEEP_WEEKS);
  ok(s.reviews[0].weekStart >= s.reviews[1].weekStart, 'newest first');
  const old = seed(); delete old.reviews; old.version = 21;
  eq(migrate(old).reviews, []);
});

test('review: the Last week card is due on a new week until reviewed or dismissed', () => {
  const s = reviewState();
  eq(R.lastWeekDue(s), null, 'nothing yet');
  logWorkout(s, dayIn(weekAgo(s, 1), 0), [[famEx(s, 'fam-arms'), 'T3', 3, 15]]);
  const w = R.lastWeekDue(s);
  eq(w, weekAgo(s, 1));
  R.recordReview(s, R.weekReview(s, w), 'open');
  eq(R.lastWeekDue(s), w, 'opened but not finished: still due');
  R.recordReview(s, R.weekReview(s, w), 'dismissed');
  eq(R.lastWeekDue(s), null);
});

test('review: accepting changes the goal; the gear fix can also move the tier or remove it', () => {
  const s = reviewState();
  const sl = L.byId(s.slots, 'sl-t2-dip');
  ok(R.applyProposal(s, { slotId: sl.id, change: { exerciseId: 'ex-wring-dip' } }));
  eq(sl.exerciseId, 'ex-wring-dip');
  R.applyProposal(s, { slotId: sl.id, change: { tier: 'T3', exerciseId: null } });
  eq([sl.tier, 'exerciseId' in sl], ['T3', false]);
  R.applyProposal(s, { slotId: sl.id, change: { quota: 0 } });
  eq(sl.quota, 0);
  ok(!L.scoreSlots(s, ci()).some(c => c.slot.id === sl.id), 'a paused goal is not suggested');
  R.applyProposal(s, { slotId: sl.id, change: { remove: true } });
  ok(!L.byId(s.slots, sl.id));
});

test('a workout length typed in: pace ignores its set times, the review counts the typed minutes', () => {
  const s = fresh();
  for (const d of [1, 2, 3]) paceWorkout(s, { daysAgo: d, groups: [[squat]] });
  ok(L.paceFor(s).perSet.has('ex-front-squat|T1|solo'));
  for (const x of s.sessions) x.durationMin = 50;
  ok(!L.paceFor(s).perSet.has('ex-front-squat|T1|solo') && !L.paceFor(s).bursty, 'typed lengths teach nothing and ask nothing');
  const w = L.weekBounds(s, s.sessions[0].firstSetAt).start;
  const inWeek = s.sessions.filter(x => x.firstSetAt >= w && x.firstSetAt < w + 7 * DAY).length;
  eq(R.weekReview(s, w).totals.minutes, 50 * inWeek);
});

test('recovery: the day after a lower-body day, lower strength goals wait and upper ones come first', () => {
  const s = seed(); s.settings.onboarded = true;
  s.settings.weekStartDay = new Date().getDay(); // a full week left
  s.locations.push({ id: 'loc-all', name: 'All', equipment: [...s.equipment] });
  const c = ci({ locationId: 'loc-all', fatigue: 2 });
  const score = (st, id, cc = c) => L.scoreSlots(st, cc).find(x => x.slot.id === id);
  const before = { squat: score(s, 'sl-t1-squat').score, vpull: score(s, 'sl-t1-vpull').score, hams: score(s, 'sl-t2-hams').score, incline: score(s, 'sl-t2-incline').score };
  // Yesterday: heavy single-leg squats and moderate hip thrusts.
  done(s, 'ex-front-squat', 'T1', 3, 5, 1, 160, 'y1');
  const ht = s.exercises.find(e => /hip thrust/i.test(e.name));
  done(s, ht.id, 'T2', 10, 3, 1, 205, 'y2');
  // (the sessions are this week, so make sure the squat goal still has its quota open)
  s.slots.find(sl => sl.id === 'sl-t1-squat').quota = 2;
  eq([...L.recentLoadedRegions(s)], [['lower', 'heavy']]);
  const sq = score(s, 'sl-t1-squat'), vp = score(s, 'sl-t1-vpull'), hm = score(s, 'sl-t2-hams'), inc = score(s, 'sl-t2-incline');
  ok(sq.why.some(w => /heavy lower work since yesterday ×0.35/.test(w)), sq.why.join(' | '));
  ok(hm.why.some(w => /×0.5/.test(w)) && hm.score < before.hams, hm.why.join(' | '));
  ok(vp.score > before.vpull && inc.score > before.incline, 'upper goals a little higher');
  ok(vp.score > sq.score, `T1 pull-up ${vp.score} before T1 squat ${sq.score}`);
  ok(inc.score > hm.score, 'T2 incline before T2 deficit RDL');
  // Explosive work keeps its own rule (it becomes technique), and moderate-only work is a smaller step.
  const m = seed(); m.settings.weekStartDay = s.settings.weekStartDay; m.locations.push(s.locations.at(-1));
  done(m, ht.id, 'T2', 10, 3, 1, 205, 'y2');
  eq([...L.recentLoadedRegions(m)], [['lower', 'moderate']]);
  ok(score(m, 'sl-t1-squat').why.some(w => /moderate lower work since yesterday ×0.6/.test(w)));
  // The switch turns it off, and the last day of the week ignores it.
  s.settings.recovery.t1AfterT1 = false;
  ok(!score(s, 'sl-t1-squat').why.some(w => /since yesterday/.test(w)));
  s.settings.recovery.t1AfterT1 = true;
  s.settings.weekStartDay = (new Date().getDay() + 1) % 7;
  ok(!score(s, 'sl-t1-squat').why.some(w => /since yesterday/.test(w)), 'last day: now or never');
});

test('several locations: their gear together, each exercise done where its gear is, supersets kept in one place', () => {
  const s = seed(); s.settings.onboarded = true;
  const both = { ...ci({ fatigue: 2 }), locationId: 'loc-basement', locationIds: ['loc-basement', 'loc-office'] };
  const place = L.placeOf(s, both);
  eq([place.id, place.name, place.parts.length], ['loc-basement', 'Basement + Office', 2]);
  eq(L.placeOf(s, { locationId: 'loc-office' }).name, 'Office', 'one location: itself');
  const wpull = L.byId(s.exercises, 'ex-wpullup'), squat = L.byId(s.exercises, 'ex-front-squat');
  ok(L.isAvailable(wpull, place) && L.isAvailable(squat, place));
  eq([L.elsewhere(wpull, place)?.name, L.elsewhere(squat, place)], ['Office', null]);
  // Gear split across places doesn't add up: barbell (basement) and rings (office) aren't in one spot.
  ok(!L.isAvailable({ equipment: ['barbell', 'rings'] }, place));
  // The lower day yesterday: with the office in reach, the upper T1 goal comes first.
  s.settings.weekStartDay = new Date().getDay();
  done(s, 'ex-front-squat', 'T1', 3, 5, 1, 160, 'y1');
  s.slots.find(sl => sl.id === 'sl-t1-squat').quota = 2;
  const basementOnly = L.buildSuggestion(s, ci({ fatigue: 2 })).blocks.find(b => b.tier === 'T1');
  const r = L.buildSuggestion(s, both);
  const t1 = r.blocks.find(b => b.tier === 'T1');
  ok(t1 && L.byId(s.exercises, t1.exerciseId).familyId === 'fam-vpull', `T1 ${t1 && L.byId(s.exercises, t1.exerciseId).name}`);
  ok(!basementOnly || L.byId(s.exercises, basementOnly.exerciseId).familyId !== 'fam-vpull', 'the basement alone has no pull-up bar');
  // Every superset can be done in one of the two places.
  for (const b of r.blocks.filter(x => x.pairOf)) {
    const a = L.byId(s.exercises, b.exerciseId), lead = L.byId(s.exercises, L.byId(r.blocks, b.pairOf).exerciseId);
    ok(place.parts.some(p => L.isAvailable(a, p) && L.isAvailable(lead, p)), `${lead.name} + ${a.name}`);
  }
});

test('skip a category today: no goal, library pick, superset idea or jump from it', () => {
  const s = seed(); s.settings.onboarded = true;
  for (const fam of ['fam-squat', 'fam-hams', 'fam-arms', 'fam-jumps']) {
    const c = ci({ minutes: 90, fatigue: 1, jumps: true, skip: [fam], locationIds: ['loc-basement', 'loc-office'] });
    ok(!L.scoreSlots(s, c).some(x => x.slot.familyId === fam), `${fam}: goal`);
    for (const r of [L.buildSuggestion(s, c), L.buildFocus(s, c, { region: 'lower', explosive: true }), L.buildMix(s, c, { T1: 1, T2: 2, T3: 6 })]) {
      ok(!r.blocks.some(b => L.byId(s.exercises, b.exerciseId).familyId === fam), `${fam}: ${r.blocks.map(b => L.byId(s.exercises, b.exerciseId).name).join(', ')}`);
    }
    const idea = L.suggestPair(s, c, L.byId(s.exercises, 'ex-front-squat'));
    ok(!idea || idea.exercise.familyId !== fam, `${fam}: superset idea`);
  }
});

// ---------- conditioning (the COND tier) ----------
test('conditioning: the upgrade adds the bike, its EMOMs and a goal once; schemes count calories', () => {
  const old = seed(); old.version = 22;
  old.tiers = { ...old.tiers }; delete old.tiers.COND;
  old.families = old.families.filter(f => f.id !== 'fam-cond'); old.exercises = old.exercises.filter(e => e.id !== 'ex-assault-bike');
  old.schemes = old.schemes.filter(sc => !sc.tiers.includes('COND')); old.slots = old.slots.filter(sl => sl.tier !== 'COND');
  for (const l of old.locations) l.equipment = l.equipment.filter(q => q !== 'assault-bike');
  const m = migrate(old);
  eq(m.version, CURRENT_VERSION);
  ok(m.tiers.COND.repMin === 90 && m.families.some(f => f.id === 'fam-cond') && L.byId(m.exercises, 'ex-assault-bike').repUnit === 'cal');
  eq(m.schemes.filter(sc => sc.tiers.includes('COND')).length, 6);
  eq(m.slots.filter(sl => sl.tier === 'COND').map(sl => sl.quota), [1]);
  ok(m.locations.find(l => l.id === 'loc-basement').equipment.includes('assault-bike') && !m.locations.find(l => l.id === 'loc-office').equipment.includes('assault-bike'));
  m.version = 22; const again = migrate(m);
  eq([again.slots.filter(sl => sl.tier === 'COND').length, again.schemes.filter(sc => sc.tiers.includes('COND')).length], [1, 6], 'twice adds nothing more');
  const ladder = L.byId(m.schemes, 's-c-ladder10');
  eq([L.schemeReps(ladder), L.schemeReps(L.byId(m.schemes, 's-c-emom10x12'))], [95, 120]);
});

test('conditioning: only when you turn it on; then one EMOM, done last, in the time; not where there is no bike', () => {
  const s = seed(); s.settings.onboarded = true;
  for (const m of [30, 45, 60, 90]) {
    const off = L.buildSuggestion(s, ci({ minutes: m }));
    ok(!off.blocks.some(b => b.tier === 'COND'), `${m} off`);
    ok(off.scored.some(c => c.slot.tier === 'COND' && /conditioning is off/.test(c.note)), 'the note says why');
    const r = L.buildSuggestion(s, ci({ minutes: m, cond: true }));
    const c = r.blocks.filter(b => b.tier === 'COND');
    eq(c.length, 1, `${m} on`);
    eq(r.blocks.at(-1).tier, 'COND', 'done last');
    ok(L.blocksMinutes(s, r.blocks, 'loc-basement') <= m + 1e-9, `${m}: ${L.blocksMinutes(s, r.blocks, 'loc-basement')}`);
    ok(L.byId(s.schemes, c[0].schemeId).emom > 0);
  }
  const office = L.buildSuggestion(s, ci({ locationId: 'loc-office', minutes: 45, cond: true }));
  ok(!office.blocks.some(b => b.tier === 'COND'), 'no bike at the office');
  // The goal met already this week: turned on, it's still added (from the library).
  const met = seed();
  for (let i = 0; i < 10; i++) met.sets.push({ id: `c${i}`, sessionId: 'c', blockId: 'cb', exerciseId: 'ex-assault-bike', tier: 'COND', reps: 12, done: true, loggedAt: L.weekBounds(met).start + 3600e3 + i * 6e4 });
  ok(L.creditWeek(met).slots.get('sl-cond-bike').filled === 1, '10 × 12 cal counts toward the goal');
  ok(L.buildSuggestion(met, ci({ minutes: 45, cond: true })).blocks.some(b => b.tier === 'COND'));
  // Focused workouts and the mix take it too.
  ok(L.buildFocus(s, ci({ minutes: 60, cond: true }), { region: 'upper' }).blocks.some(b => b.tier === 'COND'));
  ok(L.buildMix(s, ci({ minutes: 60, cond: true }), { T1: 1, T2: 1, T3: 2 }).blocks.some(b => b.tier === 'COND'));
});

test('conditioning: fewer calories on a tired or easy day, more on a fresh or sweat day', () => {
  const s = seed();
  const bike = L.byId(s.exercises, 'ex-assault-bike');
  const pick = c => L.schemeReps(L.pickScheme(s, 'COND', bike, 25, c, s.tiers.COND));
  ok(pick(ci({ fatigue: 5 })) < pick(ci({ fatigue: 1 })), `${pick(ci({ fatigue: 5 }))} vs ${pick(ci({ fatigue: 1 }))}`);
  ok(pick(ci({ fatigue: 2, intent: 'easy' })) < pick(ci({ fatigue: 2, intent: 'sweat' })));
  ok(L.pickScheme(s, 'COND', bike, 10, ci(), s.tiers.COND).minutes <= 10, 'fits the time');
});

test('conditioning is never a superset idea, however much you use the bike', () => {
  const s = seed();
  // Lots of bike lately, and you love it.
  for (let i = 0; i < 30; i++) s.sets.push({ id: `bk${i}`, sessionId: `bk${i % 5}`, blockId: 'bk', exerciseId: 'ex-assault-bike', tier: 'COND', reps: 15, done: true, loggedAt: Date.now() - (i % 5 + 1) * DAY });
  L.byId(s.exercises, 'ex-assault-bike').pref = 'fav';
  const c = ci({ minutes: 60, cond: true });
  for (const m of s.exercises.filter(e => !e.archived)) ok(L.suggestPair(s, c, m)?.exercise.id !== 'ex-assault-bike', m.name);
  for (const minutes of [30, 45, 60, 90]) {
    const r = L.buildSuggestion(s, ci({ minutes, cond: true }));
    const b = r.blocks.find(x => x.exerciseId === 'ex-assault-bike');
    ok(b && b.tier === 'COND' && !b.pairOf && !r.blocks.some(x => x.pairOf === b.id), `${minutes}`);
  }
});

test('v24: bike sets added by hand at T3 move to conditioning and count toward its goal', () => {
  const s = seed(); s.version = 23;
  const at = L.weekBounds(s).start + 3600e3;
  s.sessions.push({ id: 'am', status: 'done', source: 'custom', locationId: 'loc-basement', firstSetAt: at, checkinAt: at, blocks: [{ id: 'bb', tier: 'T3', slotId: null, exerciseId: 'ex-assault-bike', schemeId: 's-t3-3x15', swaps: [] }] });
  for (let i = 0; i < 10; i++) s.sets.push({ id: `am${i}`, sessionId: 'am', blockId: 'bb', exerciseId: 'ex-assault-bike', tier: 'T3', reps: 12, done: true, loggedAt: at + i * 6e4 });
  ok(L.creditWeek(s).slots.get('sl-cond-bike').filled === 0, 'before: not counted');
  const m = migrate(s);
  ok(m.sets.filter(x => x.sessionId === 'am').every(x => x.tier === 'COND') && m.sessions.find(x => x.id === 'am').blocks[0].tier === 'COND');
  eq(m.sessions.find(x => x.id === 'am').blocks[0].slotId, 'sl-cond-bike');
  eq(L.creditWeek(m).slots.get('sl-cond-bike').filled, 1, 'after: 120 cal counts');
  ok(L.isConditioning(m, L.byId(m.exercises, 'ex-assault-bike')) && !L.isConditioning(m, L.byId(m.exercises, 'ex-db-curl')));
});

test('conditioning counts at 90 calories or 8 rounds: an EMOM 10 at 8 cal counts, a 5-round superset alone does not', () => {
  const s = seed();
  const at = L.weekBounds(s).start + 3600e3;
  const log = (n, cal, day) => { for (let i = 0; i < n; i++) s.sets.push({ id: L.uid(), sessionId: `d${day}`, blockId: `d${day}`, exerciseId: 'ex-assault-bike', tier: 'COND', reps: cal, done: true, loggedAt: at + day * DAY + i * 6e4 }); };
  log(5, 8, 0); // a T1 superset: 40 cal, 5 rounds
  eq(L.creditWeek(s).slots.get('sl-cond-bike').filled, 0);
  log(10, 8, 1); // EMOM 10 · 8 cal: 80 cal, 10 rounds
  eq(L.creditWeek(s).slots.get('sl-cond-bike').filled, 1);
  const old = seed(); old.version = 23; delete old.tiers.COND.setMin;
  eq(migrate(old).tiers.COND.setMin, 8);
});

// ---------- personal records ----------
test('PRs: heaviest load, most reps at a load or more, best estimated max; holds and reps-only work; never the first time', () => {
  const s = seed();
  let t = Date.now() - 30 * DAY;
  const log = (exerciseId, load, reps, extra = {}) => { const x = { id: L.uid(), sessionId: 'p', blockId: 'p', exerciseId, tier: 'T2', load, reps, done: true, loggedAt: (t += 6e4), ...extra }; s.sets.push(x); return x; };
  const first = log('ex-back-squat', 225, 6);
  eq(L.setPR(s, first), null, 'first time');
  log('ex-back-squat', 235, 3);
  const eight = log('ex-back-squat', 225, 8);
  eq(L.setPR(s, eight), { kind: 'reps', text: 'Rep PR: 8 at 225 lb (best was 6)' });
  eq(L.setPR(s, log('ex-back-squat', 225, 8)), null, 'tying it is not a record');
  eq(L.setPR(s, log('ex-back-squat', 245, 1)).kind, 'weight');
  eq(L.setPR(s, s.sets.at(-1)).text, 'Weight PR: 245 lb (best was 235 lb)');
  eq(L.setPR(s, log('ex-back-squat', 230, 7)).text, 'Rep PR: 7 at 230 lb (best was 3)', 'at 230 or more, only 235 × 3 and 245 × 1 came before');
  eq(L.setPR(s, log('ex-back-squat', 200, 12)).kind, 'reps', 'most reps at 200 or more');
  ok(!L.setPR(s, log('ex-back-squat', 135, 5, { warmup: true })), 'warm-ups never');
  // Reps-only and holds.
  log('ex-ring-dip', null, 10);
  eq(L.setPR(s, log('ex-ring-dip', null, 12)).text, 'Rep PR: 12 in a set (best was 10)');
  log('ex-sorensen', null, null, { time: 60 });
  eq(L.setPR(s, log('ex-sorensen', null, null, { time: 75 })).text, 'Hold PR: 75s (best was 60s)');
  // Looking back in History: only what came before counts.
  eq(L.setPR(s, eight).kind, 'reps', 'later sets don\'t take a record away');
});

test('leaning upper: lower-body T1/T2 goals wait, unless the week runs out first', () => {
  const s = seed(); s.settings.onboarded = true;
  s.settings.recovery.powerWhenTired = false; // the technique-when-tired mode
  // Your goals: T1 Z press, T2 front squat, T2 cleans; upper-body pump work.
  s.slots = [
    { id: 'z', familyId: 'fam-ohp', exerciseId: 'gs-z-press', tier: 'T1', quota: 1, priority: 3 },
    { id: 'fs', familyId: 'fam-squat', exerciseId: 'ex-front-squat', tier: 'T2', quota: 1, priority: 2 },
    { id: 'cl', familyId: 'fam-clean', tier: 'T2', quota: 3, priority: 2 },
    { id: 'ub', familyId: 'fam-upperback', tier: 'T3', quota: 2, priority: 1 },
    { id: 'ar', familyId: 'fam-arms', tier: 'T3', quota: 2, priority: 1 },
  ];
  s.settings.weekStartDay = (new Date().getDay() + 3) % 7; // three days left
  const c = ci({ minutes: 30, fatigue: 5, lean: 'upper' }); // wrecked
  const names = r => r.blocks.map(b => L.byId(s.exercises, b.exerciseId).name);
  const r = L.buildSuggestion(s, c);
  ok(!r.blocks.some(b => b.exerciseId === 'ex-front-squat'), names(r).join(', '));
  ok(r.blocks.some(b => b.exerciseId === 'gs-z-press'), 'Z press stays');
  ok(r.scored.some(x => x.slot.id === 'fs' && /leaning upper: lower-body strength work waits \(3 days left\)/.test(x.note)));
  ok(r.blocks.every(b => b.tier === 'T1' || b.tier === 'T3' || b.tier === 'TECH'), `the rest is T3 (or technique): ${names(r).join(', ')}`);
  // Either way: it can come in.
  ok(!L.buildSuggestion(s, { ...c, lean: 'either' }).scored.some(x => /leaning/.test(x.note || '')));
  // The last day of the week: now or not this week, so it isn't held back.
  s.settings.weekStartDay = (new Date().getDay() + 1) % 7;
  ok(!L.buildSuggestion(s, c).scored.some(x => x.slot.id === 'fs' && /leaning/.test(x.note || '')), 'last day');
});

test('Regenerate takes open goals of a tier in turn: power clean, then snatch', () => {
  const s = seed(); s.settings.onboarded = true;
  const sn = s.families.find(f => /snatch/i.test(f.name)).id;
  s.slots = [
    { id: 'z', familyId: 'fam-ohp', exerciseId: 'gs-z-press', tier: 'T1', quota: 1, priority: 3 },
    { id: 'cl', familyId: 'fam-clean', tier: 'T2', quota: 3, priority: 2 },
    { id: 'sn', familyId: sn, tier: 'T2', quota: 1, priority: 2 },
  ];
  s.settings.weekStartDay = (new Date().getDay() + 3) % 7;
  const fam = v => L.buildSuggestion(s, ci({ minutes: 30, fatigue: 3, lean: 'upper', variant: v })).blocks.filter(b => b.tier === 'T2').map(b => L.byId(s.exercises, b.exerciseId).familyId);
  eq(fam(0), ['fam-clean']);
  eq(fam(1), [sn]);
  eq(fam(2), ['fam-clean']);
});

test('tiers: every tier is fully described in L.TIER, and derived tables follow it', () => {
  for (const t of L.TIERS) {
    const k = L.TIER[t];
    ok(typeof k.label === 'string' && typeof k.warmup === 'number' && typeof k.cap === 'number', t);
    if (k.request) ok(typeof k.off === 'string' && /turn on/.test(k.off), `${t}: a request tier says how to turn it on`);
    eq(L.WARMUP[t], k.warmup);
    eq(L.INTENT.auto[t], 1, `${t}: auto wants everything`);
  }
  eq(L.TIERS.filter(L.isStrength), ['T1', 'T2']);
  eq(L.TIERS.filter(t => !L.takesTime(t)), ['JUMP']);
  eq(L.TIERS.filter(t => L.requestOf(t)), ['JUMP', 'COND']);
  eq([L.repUnit('COND'), L.setUnit('COND'), L.doseUnit('T1'), L.repUnit('T3')], ['cal', 'rounds', 'qualifying reps', 'reps']);
});

test('the weekly review reads why a goal was held back from its code, as it did from the note', () => {
  const s = seed(); s.settings.onboarded = true;
  s.settings.weekStartDay = (new Date().getDay() + 3) % 7;
  const w = L.weekBounds(s, Date.now() - 7 * DAY).start;
  const c = ci({ minutes: 30, fatigue: 2, lean: 'upper' });
  const r = L.buildSuggestion(s, c, w + 2 * DAY + 3600e3);
  const rows = r.scored.map(x => ({ slotId: x.slot.id, label: '?', score: x.score, why: x.why, picked: !!x.picked, note: x.note, ...(x.hold ? { hold: x.hold } : {}) }));
  ok(rows.some(x => x.hold === 'lean') && rows.some(x => x.hold === 'jumps'), JSON.stringify(rows.map(x => x.hold)));
  s.sessions.push({ id: 'w', status: 'done', source: 'suggested', firstSetAt: w + 2 * DAY + 3600e3, checkinAt: w + 2 * DAY, blocks: [], why: rows });
  const codes = R.weekReview(s, w).goals;
  // The same rows without codes (an older workout) give the same reasons.
  const s2 = structuredClone(s); for (const x of s2.sessions[0].why) delete x.hold;
  eq(R.weekReview(s2, w).goals.map(g => g.reason), codes.map(g => g.reason));
  ok(codes.some(g => g.reason === 'lean') && codes.some(g => g.reason === 'jumps'), JSON.stringify(codes.map(g => g.reason)));
});

test('power work on low-energy days (the default): cleans stay power work at energy 1, in short sets; off: technique', () => {
  const s = seed(); s.settings.onboarded = true;
  const clean = L.byId(s.exercises, 'ex-power-clean');
  eq(L.powerReadiness(s, ci({ fatigue: 5 }), clean).fresh, true, 'tired alone no longer holds power work back');
  const r = L.buildSuggestion(s, ci({ fatigue: 5, minutes: 45 }));
  const power = r.blocks.filter(b => L.byId(s.exercises, b.exerciseId).explosive && (b.tier === 'T1' || b.tier === 'T2'));
  ok(power.length > 0, r.blocks.map(b => `${b.tier} ${L.byId(s.exercises, b.exerciseId).name}`).join(', '));
  ok(power.every(b => L.byId(s.schemes, b.schemeId).reps <= 3), 'short sets');
  eq(L.readinessSummary(s, ci({ fatigue: 5 })).low, true);
  // Heavy lower work since yesterday still makes it technique.
  s.sets.push({ id: 'h', sessionId: 'h', blockId: 'h', exerciseId: 'ex-back-squat', tier: 'T1', load: 300, reps: 3, done: true, loggedAt: Date.now() - 3600e3 });
  ok(!L.powerReadiness(s, ci({ fatigue: 5 }), clean).fresh);
  // Off: tired makes it technique, as before.
  const o = seed(); o.settings.recovery.powerWhenTired = false;
  ok(!L.powerReadiness(o, ci({ fatigue: 5 }), clean).fresh);
  // Older data without the setting gets the default.
  const old = seed(); delete old.settings.recovery.powerWhenTired;
  ok(L.powerReadiness(old, ci({ fatigue: 5 }), clean).fresh);
});

// ---------- interval timer (js/interval.js) ----------
import * as IV from './interval.js';
test('interval timer: Tabata 6 × 2 with a minute between sets is laid out phase by phase', () => {
  const cfg = { name: 'Tabata 6 × 2', work: 20, rest: 10, rounds: 6, sets: 2, setRest: 60, prep: 10, exercises: ['ex-assault-bike', 'ex-ski'] };
  const list = IV.phases(cfg);
  eq(list.filter(p => p.kind === 'work').length, 12);
  eq(list.filter(p => p.kind === 'rest').length, 10, 'no rest after a set\'s last round');
  eq(list.filter(p => p.kind === 'setRest').length, 1);
  eq(IV.totalSecs(cfg), 10 + 2 * (6 * 20 + 5 * 10) + 60);
  eq(list.filter(p => p.kind === 'work').map(p => p.exerciseId).slice(5, 7), ['ex-assault-bike', 'ex-ski'], 'an exercise per set');
  const at = IV.phaseAt(list, 15e3); // 5 s into round 1
  eq([at.phase.kind, at.phase.round, at.rem], ['work', 1, 15]);
  eq(IV.phaseAt(list, IV.totalSecs(cfg) * 1000), null, 'over');
  eq(IV.phaseAt(list, IV.phaseStart(list, 12)).phase.kind, 'setRest', 'after get-ready and set 1 (6 work, 5 rest)');
  // Stopped 12 s into round 3: rounds 1 and 2 are done, and round 3 counts (more than half of it).
  const done = IV.roundsDone(list, 10e3 + 2 * 30e3 + 12e3);
  eq(done.map(d => d.rounds.length), [3]);
  eq(IV.roundsDone(list, 10e3 + 2 * 30e3 + 5e3)[0].rounds.length, 2, 'less than half: not counted');
  eq(IV.spread(46, 6), [8, 8, 8, 8, 7, 7]);
  eq(IV.spread('', 3), [null, null, null]);
  ok(/20s on \/ 10s off × 6, 2 sets with 1:00 between · 6:50/.test(IV.describe(cfg)), IV.describe(cfg));
  // EMOM: rest 0, a round every minute.
  const emom = IV.phases({ work: 60, rest: 0, rounds: 10, sets: 1, prep: 0, exercises: ['x'] });
  eq([emom.length, emom.every(p => p.kind === 'work')], [10, true]);
  ok(/every 1:00 × 10/.test(IV.describe({ work: 60, rest: 0, rounds: 10, prep: 0 })));
  // Pauses don't count.
  eq(IV.elapsed({ startedAt: 0, pausedMs: 5000, pausedAt: null }, 20000), 15000);
  eq(IV.elapsed({ startedAt: 0, pausedMs: 0, pausedAt: 8000 }, 20000), 8000);
});

test('interval timer: its schemes are never suggested; presets arrive with v25', () => {
  const s = seed();
  s.schemes.push({ id: 's-i-test', name: 'timer', sets: 6, reps: 8, restSec: 10, minutes: 3, tiers: ['COND'], manualOnly: true });
  for (let i = 0; i < 3; i++) ok(L.pickScheme(s, 'COND', L.byId(s.exercises, 'ex-assault-bike'), 30, ci(), s.tiers.COND)?.id !== 's-i-test');
  const old = seed(); delete old.intervals; old.version = 24;
  const m = migrate(old);
  ok(m.intervals.presets.some(p => p.name === 'Tabata 2 × 6') && m.intervalRun === null);
  // v26: the old built-in Tabata 6 × 2 becomes Tabata 2 × 6 (2 rounds, 6 sets, a minute between); your own timers stay.
  const v25 = seed(); v25.version = 25;
  v25.intervals.presets = [{ id: 'iv-tabata-6x2', name: 'Tabata 6 × 2', work: 20, rest: 10, rounds: 6, sets: 2, setRest: 60, prep: 10 }, { id: 'ivu-mine', name: 'Mine', work: 40, rest: 20, rounds: 5, sets: 1, setRest: 0, prep: 5 }];
  v25.intervals.last = { ...v25.intervals.presets[0] };
  const m26 = migrate(v25);
  eq(m26.intervals.presets.slice(0, 2).map(p => [p.id, p.rounds, p.sets, p.setRest]), [['iv-tabata-2x6', 2, 6, 60], ['ivu-mine', 5, 1, 0]]); // (the v32 heart-rate timers follow)
  eq(m26.intervals.last, null);
});

// ---------- the THP-style jump plan (js/thp.js) ----------
import * as THPP from './thp.js';
test('THP plan: v27 adds four plans, the isos routine and a plan-only approach jump; suggestions never pick it', () => {
  const old = seed(); old.version = 26; old.settings.onboarded = true;
  old.plans.push({ id: 'mine', name: 'Mine', items: [] });
  const m = migrate(old);
  eq(m.plans.filter(p => p.group === THPP.THP_GROUP).map(p => p.id), ['plan-thp-high-a', 'plan-thp-high-b', 'plan-thp-general', 'plan-thp-jump']);
  ok(m.plans.some(p => p.id === 'mine'), 'your plans stay');
  for (const p of m.plans.filter(x => x.group)) for (const i of p.items) ok(L.byId(m.exercises, i.exerciseId) && L.byId(m.schemes, i.schemeId), `${p.name}: ${i.exerciseId}`);
  ok(m.mobility.routines.some(r => r.id === 'mobr-thp-isos') && m.mobility.exercises.some(e => e.id === 'mob-spanish-squat-hold'));
  const aj = L.byId(m.exercises, 'ex-approach-jump');
  ok(aj?.planOnly && aj.familyId === 'fam-jumps');
  // Twice adds nothing.
  m.version = 26; const again = migrate(m);
  eq(again.plans.filter(p => p.group).length, 4);
  eq(again.exercises.filter(e => e.id === 'ex-approach-jump').length, 1);
  // Never in a suggestion, a focused workout or a mix, with jumps on.
  for (const minutes of [30, 60, 90]) for (const fatigue of [1, 4]) {
    const c = ci({ minutes, fatigue, jumps: true });
    for (const r of [L.buildSuggestion(again, c), L.buildFocus(again, c, { region: 'lower', explosive: true }), L.buildMix(again, c, { T1: 1, T2: 1, T3: 3 })]) {
      ok(!r.blocks.some(b => b.exerciseId === 'ex-approach-jump'), `${minutes}/${fatigue}`);
    }
  }
  ok(!L.pickExercise(again, 'fam-jumps', L.byId(again.locations, 'loc-basement'), 'JUMP', null) || L.pickExercise(again, 'fam-jumps', L.byId(again.locations, 'loc-basement'), 'JUMP', null).id !== 'ex-approach-jump');
  // A fresh install doesn't get it: it's an add-on for data that's already there.
  ok(!seed().plans.length && !seed().exercises.some(e => e.id === 'ex-approach-jump'));
});

// ---------- morning check ----------
test('morning check: energy and pain per tracked part, today only, kept a day at a time', () => {
  const s = seed();
  Mo.setParts(s, ['Knee', ' Knee ', 'Low back', '']);
  eq(s.morning.parts, ['Knee', 'Low back']);
  const t = NOON(0);
  Mo.record(s, { energy: 4, pain: { Knee: 2, 'Low back': 12, Elbow: 5 } }, t);
  eq(Mo.entryFor(s, t).pain, { Knee: 2, 'Low back': 10 }, 'clamped, untracked parts dropped');
  Mo.record(s, { energy: 3, pain: { Knee: 5 } }, t + 60e3);
  eq(s.morning.log.length, 1, 'the same day replaces');
  eq(Mo.entryFor(s, t).energy, 3);
  eq(Mo.overLimit(s, t).map(x => x.part), ['Knee']);
  eq(Mo.jumpPain(s, t).map(x => x.part), ['Knee']);
  eq(Mo.entryFor(s, t + DAY), null, 'tomorrow starts blank');
  eq(Mo.entryText(Mo.entryFor(s, t)), 'Energy 3 · Knee 5');
});

test('morning check: pain flags are over 3/10, or sore three mornings running; energy averages', () => {
  const s = seed();
  Mo.setParts(s, ['Knee', 'Shoulder']);
  Mo.record(s, { energy: 2, pain: { Knee: 1 } }, NOON(4));
  Mo.record(s, { energy: 4, pain: { Knee: 2 } }, NOON(3));
  Mo.record(s, { energy: 3, pain: { Knee: 1, Shoulder: 6 } }, NOON(2));
  Mo.record(s, { energy: 5, pain: { Knee: 0 } }, NOON(1));
  const f = Mo.painFlags(s, NOON(10), NOON(0));
  eq(f.map(x => [x.day, x.parts]), [[L.dayKey(NOON(2)), ['Knee', 'Shoulder']]], 'Knee: 3rd sore morning; Shoulder over 3');
  eq(Mo.averageEnergy(s, NOON(10), NOON(0)), 3.5);
  eq(Mo.averageEnergy(s, NOON(30), NOON(20)), null);
  eq(Mo.jumpPain(s, NOON(2)).length, 0, 'a shoulder does not stop jumps');
});

test('a knee over 3/10: no jumps in any builder, isometric holds instead; under it, jumps as usual', () => {
  const old = seed(); old.version = 26; old.settings.onboarded = true;
  const s = migrate(old);
  const c = ci({ minutes: 60, fatigue: 1, jumps: true });
  const base = L.buildSuggestion(s, c);
  Mo.setParts(s, ['Knee']);
  Mo.record(s, { energy: 4, pain: { Knee: 2 } });
  eq(L.buildSuggestion(s, c).blocks.map(b => b.exerciseId), base.blocks.map(b => b.exerciseId), '2/10 changes nothing');
  Mo.record(s, { energy: 4, pain: { Knee: 6 } });
  const r = L.buildSuggestion(s, c);
  ok(!r.blocks.some(b => b.tier === 'JUMP'), 'no jumps');
  eq(r.pain, ['Knee']);
  ok(r.notes.some(n => /No jumps today: Knee 6\/10/.test(n)) || r.scored.some(x => x.hold === 'pain'), 'says why');
  for (const k of [L.buildFocus(s, c, { region: 'lower', explosive: true }), L.buildMix(s, c, { T1: 1, T2: 1, T3: 3 })]) ok(!k.blocks.some(b => b.tier === 'JUMP'));
  eq(Mo.reliefHolds(s), ['mob-spanish-squat-hold']);
  ok(!L.buildSuggestion(s, ci({ minutes: 60 })).pain, 'no jumps wanted: nothing to swap');
});

test('a measured jump is a record like a 1RM', () => {
  const s = seed();
  const set = (id, jump, d) => ({ id, exerciseId: 'ex-broad-jump', tier: 'JUMP', reps: 3, jump, done: true, loggedAt: NOON(d) });
  s.sets.push(set('a', 90, 3), set('b', null, 2));
  const first = set('x', 88, 3.5);
  eq(L.setPR(s, first), null, 'the first measurement is not a record');
  const pr = L.setPR(s, set('c', 94, 1));
  eq(pr?.kind, 'jump');
  ok(/Jump PR: 94 in \(best was 90 in\)/.test(pr.text), pr?.text);
  eq(L.setPR(s, set('d', 89, 1)), null);
});

// ---------- program blocks ----------
const thpState = () => { const o = seed(); o.version = 26; o.settings.onboarded = true; return migrate(o); };
const week0 = s => L.weekBounds(s, Date.now()).start;
const logSession = (s, b, planId, at, sets = [['ex-back-squat', 'T1', 3, 200]]) => {
  const id = L.uid();
  s.sessions.push({ id, day: L.dayKey(at), status: 'done', source: 'custom', checkinAt: at, firstSetAt: at, blockRun: b?.id, planId, blocks: [], planItems: [] });
  for (const [exerciseId, tier, reps, load] of sets) s.sets.push({ id: L.uid(), sessionId: id, blockId: 'x', exerciseId, tier, reps, load, done: true, loggedAt: at });
  return id;
};

test('program blocks: weekdays from plan names, and a first draft from the THP plans', () => {
  eq(B.planDays('THP · High day A (Mon)'), [1]);
  eq(B.planDays('THP · General day (Tue/Thu)'), [2, 4]);
  eq(B.planDays('THP · Jump day (Fri/Sat)'), [5, 6]);
  eq(B.planDays('No days'), []);
  const s = thpState();
  const d = B.draftFor(s, 'THP-style jump plan');
  eq(d.schedule.map(x => [x.weekday, x.planId]), [[1, 'plan-thp-high-a'], [2, 'plan-thp-general'], [3, 'plan-thp-high-b'], [4, 'plan-thp-general'], [5, 'plan-thp-jump']]);
  eq(d.owns, { half: 'lower', tiers: ['JUMP'] });
  eq([d.weeks, d.deloadEvery, d.start], [4, 4, 'next']);
});

test('program blocks: the slice pauses its goals and keeps it out of suggestions; the rest runs as before', () => {
  const s = thpState();
  const d = B.draftFor(s, 'THP-style jump plan');
  const before = L.scoreSlots(s, ci({ minutes: 60 })).map(c => c.slot.id);
  B.startBlock(s, { ...d, start: 'next' });
  ok(Date.now() < s.block.startedAt, 'next week');
  eq(B.ownedSlotIds(s).size, 0, 'not started yet: nothing owned');
  B.startBlock(s, { ...d, start: 'today' });
  const owned = B.ownedSlotIds(s);
  ok(owned.size > 0, 'some goals owned');
  for (const sl of s.slots) {
    const expect = sl.tier === 'JUMP' || (L.isStrength(sl.tier) && B.slotHalf(s, sl) === 'lower');
    eq(owned.has(sl.id), expect, R.slotLabel(s, sl));
  }
  const after = L.scoreSlots(s, ci({ minutes: 60 })).map(c => c.slot.id);
  eq(after, before.filter(id => !owned.has(id)), 'owned goals out, the rest in the same order');
  for (const minutes of [30, 60, 90]) for (const lean of [null, 'lower']) {
    const r = L.buildSuggestion(s, ci({ minutes, lean }));
    const lowerStrength = r.blocks.filter(b => L.isStrength(b.tier) && L.bodyRegion(s, L.byId(s.exercises, b.exerciseId)) === 'lower' && !L.byId(s.exercises, b.exerciseId).explosive);
    eq(lowerStrength.map(b => b.exerciseId), [], `${minutes} ${lean}`);
  }
  B.pauseBlock(s);
  eq(B.ownedSlotIds(s).size, 0, 'paused: your goals again');
  B.resumeBlock(s);
  ok(B.ownedSlotIds(s).size > 0);
});

test('program blocks: what is due follows what you did this week, not the calendar', () => {
  const s = thpState();
  s.settings.weekStartDay = 1;
  const d = B.draftFor(s, 'THP-style jump plan');
  const ws = week0(s);
  const b = B.startBlock(s, { ...d, start: 'today' }, ws + 3600e3);
  const at = days => ws + days * DAY + 10 * 3600e3;
  let t = B.today(s, at(0));
  eq([t.week, t.due?.planId, t.due?.behind], [1, 'plan-thp-high-a', false], 'Monday');
  t = B.today(s, at(1));
  eq([t.due?.planId, t.due?.behind], ['plan-thp-high-a', true], 'missed Monday: Tuesday offers it');
  logSession(s, b, 'plan-thp-high-a', at(1));
  t = B.today(s, at(1));
  eq([t.due, t.doneToday, t.next.planId, t.done], [null, true, 'plan-thp-general', 1]);
  t = B.today(s, at(2));
  eq(t.due?.planId, 'plan-thp-general', 'Wednesday: the next in order');
  t = B.today(s, at(7));
  eq([t.week, t.due?.planId, t.done], [2, 'plan-thp-high-a', 0], 'a new week starts over');
  eq([B.isDeload(b, 3), B.isDeload(b, 4), B.isDeload(b, 8)], [false, true, true]);
  eq([B.deloadSets(5), B.deloadSets(6), B.deloadSets(1)], [3, 4, 1]);
  eq(B.today(s, at(28)), null, 'after 4 weeks: over');
});

test('program blocks: as written means every plan item at its scheme, every set done', () => {
  const s = thpState();
  const p = L.byId(s.plans, 'plan-thp-high-a');
  const blocks = p.items.map(i => ({ id: L.uid(), tier: i.tier, exerciseId: i.exerciseId, schemeId: i.schemeId, swaps: [] }));
  const sess = { id: 'ps', blocks, planItems: p.items.map(i => ({ ...i })) };
  for (const b of blocks) s.sets.push({ id: L.uid(), blockId: b.id, sessionId: 'ps', exerciseId: b.exerciseId, tier: b.tier, done: true, reps: 2 });
  ok(B.asWritten(s, sess));
  s.sets.push({ id: 'undone', blockId: blocks[0].id, sessionId: 'ps', exerciseId: blocks[0].exerciseId, tier: 'T1', done: false });
  ok(!B.asWritten(s, sess), 'a set left');
  s.sets = s.sets.filter(x => x.id !== 'undone');
  blocks[1].swaps = [{ type: 'exercise' }];
  ok(!B.asWritten(s, sess), 'swapped');
});

test('program blocks: the end report compares the block with the weeks before it', () => {
  const s = thpState();
  s.settings.weekStartDay = 1;
  const d = B.draftFor(s, 'THP-style jump plan');
  const ws = week0(s) - 4 * 7 * DAY; // the block ran the last 4 weeks
  const at = (w, day) => ws + w * 7 * DAY + day * DAY + 10 * 3600e3;
  // 4 weeks before: 2 workouts a week, squat at 200 × 3.
  for (let w = -4; w < 0; w++) { logSession(s, null, null, at(w, 0)); logSession(s, null, null, at(w, 2), [['ex-bench', 'T1', 5, 150]]); }
  const b = B.startBlock(s, { ...d, start: 'today' }, ws + 3600e3);
  for (let w = 0; w < 4; w++) for (const day of [0, 2, 4]) logSession(s, b, 'plan-thp-high-a', at(w, day), [['ex-back-squat', 'T1', 3, 210 + 5 * w], ['ex-broad-jump', 'JUMP', 3, null]]);
  s.sets.find(x => x.exerciseId === 'ex-broad-jump').jump = 96;
  Mo.setParts(s, ['Knee']);
  Mo.record(s, { energy: 4, pain: { Knee: 5 } }, at(1, 1));
  const done = B.endBlock(s, week0(s) + 3600e3);
  eq(s.block, null);
  eq(s.blocks[0].id, b.id);
  ok(!done.early, 'ended on time');
  const r = done.report;
  eq([r.weeks, r.before?.weeks, r.sessions], [4, 4, 12]);
  eq(Math.round(r.block.sessionsPerWeek), 3);
  eq(Math.round(r.before.sessionsPerWeek), 2);
  ok(r.block.e1rm['ex-back-squat'] > r.before.e1rm['ex-back-squat'], 'squat up');
  eq(r.block.jumps['ex-broad-jump'], 96);
  eq([r.block.painFlags, r.before.painFlags, r.block.energy], [1, 0, 4]);
  ok(/Back squat e1RM \+\d+ lb/.test(r.verdict), r.verdict);
  ok(/Pain flags: 0 → 1/.test(B.reportText(s, done)), B.reportText(s, done));
  eq(B.unseenReport(s)?.id, b.id);
  // Too little before it: the block alone.
  const t = thpState();
  const b2 = B.startBlock(t, { ...B.draftFor(t, 'THP-style jump plan'), start: 'today' });
  eq(B.endBlock(t).report.before, null);
  ok(B.endBlock(t) === null && b2, 'nothing running');
});

test('program blocks: the weekly review lists the program and leaves its goals alone', () => {
  const s = thpState();
  const b = B.startBlock(s, { ...B.draftFor(s, 'THP-style jump plan'), start: 'today' }, week0(s) + 3600e3);
  logSession(s, b, 'plan-thp-high-a', week0(s) + 10 * 3600e3);
  const r = R.weekReview(s, week0(s));
  const owned = B.ownedSlotIds(s, week0(s) + 3.5 * DAY);
  ok(!r.goals.some(g => owned.has(g.slotId)), 'not reviewed');
  eq(r.program.map(g => g.slotId).sort(), [...owned].sort());
  ok(!r.proposals.some(p => owned.has(p.slotId)));
  ok(/THP-style jump plan: 1 of 5 sessions/.test(r.block.text), r.block.text);
  ok(/Program: THP-style jump plan/.test(R.reviewText(s, r)));
});

test('v29: morning check and program blocks start empty; both merge across devices', () => {
  const o = seed(); o.version = 28; delete o.morning; delete o.block; delete o.blocks;
  const m = migrate(o);
  eq([m.version, m.morning, m.block, m.blocks], [CURRENT_VERSION, { parts: ['Left big toe'], log: [] }, null, []]); // (v34 tracks the toe)
  const base = structuredClone(m);
  const a = structuredClone(m), b = structuredClone(m);
  Mo.setParts(a, ['Knee']); Mo.record(a, { energy: 3, pain: { Knee: 1 } }, NOON(1)); a.savedAt = 1;
  Mo.record(b, { energy: 5 }, NOON(0)); b.block = { id: 'blk', group: 'g', schedule: [], owns: { half: null, tiers: [] }, weeks: 4, startedAt: 0 }; b.savedAt = 2;
  const out = mergeStates(base, a, b);
  eq(out.morning.log.map(e => e.day).sort(), [L.dayKey(NOON(1)), L.dayKey(NOON(0))].sort(), 'both days kept');
  eq(out.morning.parts, ['Knee']);
  eq(out.block?.id, 'blk');
});

// ---------- progress charts ----------
test('progress: volume and reps per workout, best e1RM per day, energy by day, weekly tiers and goals', () => {
  const s = seed();
  s.settings.bodyweight = 200;
  const add = (sessionId, exerciseId, tier, load, reps, d, extra = {}) => s.sets.push({ id: L.uid(), sessionId, blockId: 'b', exerciseId, tier, load, reps, done: true, loggedAt: NOON(d), ...extra });
  add('w1', 'ex-back-squat', 'T1', 200, 5, 3);
  add('w1', 'ex-back-squat', 'T1', 220, 3, 3);
  add('w1', 'ex-back-squat', 'T1', 100, 5, 3, { warmup: true });
  add('w2', 'ex-back-squat', 'T1', 230, 3, 1);
  add('w2', 'ex-wpullup', 'T2', 25, 5, 1);
  add('w2', 'ex-broad-jump', 'JUMP', null, 3, 1);
  const { from, to } = PG.rangeBounds(s, '4w');
  const ws = PG.workouts(s, from, to);
  eq(ws.map(w => [w.id, w.volume, w.reps, w.sets]), [['w1', 200 * 5 + 220 * 3, 8, 2], ['w2', 230 * 3 + (200 + 25) * 5, 11, 3]], 'warm-ups out; bodyweight lifts count bodyweight; jumps reps only');
  const e = PG.e1rmSeries(s, 'ex-back-squat', from, to);
  eq(e.length, 2);
  eq(Math.round(e[0].v), Math.round(Math.max(L.epley(200, 5), L.epley(220, 3))), 'best set of the day');
  eq(PG.liftChange(e).delta > 0, true);
  ok(PG.liftOptions(s).some(x => x.id === 'ex-back-squat') && !PG.liftOptions(s).some(x => x.id === 'ex-broad-jump'));
  // Energy: the morning check wins over a check-in that day; a check-in with nothing done doesn't count.
  s.sessions.push({ id: 'w1', source: 'suggested', checkinAt: NOON(3), fatigue: 2 }, { id: 'w2', source: 'suggested', checkinAt: NOON(1), fatigue: 4 }, { id: 'none', source: 'suggested', checkinAt: NOON(2), fatigue: 1 });
  Mo.record(s, { energy: 5 }, NOON(1));
  eq(PG.energySeries(s, from, to).map(x => [x.day, x.v, x.source]), [[L.dayKey(NOON(3)), 4, 'check-in'], [L.dayKey(NOON(1)), 5, 'morning']]);
  const wk = PG.weekly(s, from, to);
  eq(wk.reduce((n, w) => n + w.sets.T1, 0), 3);
  eq(wk.reduce((n, w) => n + w.sets.Other, 0), 1, 'jumps are Other');
  ok(wk.every(w => w.quota === s.slots.reduce((n, sl) => n + (sl.quota > 0 ? sl.quota : 0), 0)));
  const sum = PG.summary(s, from, to);
  eq(sum.workouts, 0.5, '2 workouts over 4 weeks');
  eq(sum.energy, 4.5);
});

test('charts: round ticks, one point per x, empty data draws nothing', () => {
  eq(CH.niceTicks(0, 372), [0, 100, 200, 300, 400]);
  eq(CH.niceTicks(0, 7), [0, 2, 4, 6, 8]);
  eq(CH.niceTicks(0, 0.5), [0, 1], 'counts never get fractional ticks');
  eq([CH.fmtNum(950), CH.fmtNum(12345), CH.fmtNum(123456)], ['950', '12.3K', '123K']);
  const line = CH.lineChart('x', 'X', [{ t: 0, v: 100, tip: {} }, { t: 10, v: 120, tip: {} }]);
  ok(/<path d="M/.test(line.svg) && line.hits.length === 2 && line.hits[0].x < line.hits[1].x);
  eq(CH.nearest(line.hits, line.hits[1].x - 1), line.hits[1]);
  const cols = CH.columnChart('c', 'C', [{ t: 0, parts: [{ key: 'T1', v: 3 }, { key: 'T2', v: 2 }], tip: {} }, { t: 1, parts: [{ key: 'T1', v: 1 }], tip: {} }]);
  ok(cols.svg.includes(CH.COLORS.T1) && cols.svg.includes(CH.COLORS.T2) && cols.hits.length === 2);
  eq(CH.columnChart('z', 'Z', [{ t: 0, parts: [{ key: 'series', v: 0 }], tip: {} }]).svg, '', 'all zero: nothing to draw');
  eq(CH.lineChart('e', 'E', []).svg, '');
  ok(!/<script|<x /i.test(CH.lineChart('<x onload=1>', '<script>', [{ t: 0, v: 1, tip: {} }]).svg), 'escaped');
});

// ---------- body parts ----------
test('body parts: every library exercise gets one, from its family, else its movement', () => {
  const s = seed();
  const part = id => L.bodyPart(s, L.byId(s.exercises, id));
  eq(['ex-power-clean', 'ex-back-squat', 'gs-romanian-deadlift', 'ex-wpullup', 'ex-db-curl', 'gs-z-press', 'ex-wdip', 'gs-bench-press', 'ex-calf-raise', 'ex-ghd-situp', 'ex-broad-jump', 'ex-assault-bike'].map(part),
    ['Olympic', 'Legs', 'Hips & hamstrings', 'Back', 'Arms', 'Shoulders', 'Chest', 'Chest', 'Calves', 'Core', 'Jumps', 'Cardio']);
  const none = s.exercises.filter(e => !e.archived && !L.bodyPart(s, e)).map(e => e.name);
  eq(none, [], 'nothing left out');
  ok(s.exercises.every(e => !L.bodyPart(s, e) || L.BODY_PARTS.includes(L.bodyPart(s, e))));
  // A family you made: its name, else the exercise's movement.
  s.families.push({ id: 'fam-mine', name: 'My stuff' });
  const mk = (id, name) => { const e = { ...L.byId(s.exercises, 'ex-db-curl'), id, name, familyId: 'fam-mine' }; s.exercises.push(e); return e; };
  eq([mk('m1', 'Cable tricep pushdown'), mk('m2', 'Landmine press'), mk('m3', 'Seal row'), mk('m4', 'Hammer curl'), mk('m5', 'Glute bridge')].map(e => L.bodyPart(s, e)),
    ['Arms', 'Shoulders', 'Back', 'Arms', 'Hips & hamstrings']);
  // Set by hand where the rules get it wrong.
  L.byId(s.exercises, 'm3').part = 'Shoulders';
  eq(part('m3'), 'Shoulders');
});

// ---------- T3 as areas ----------
// Two days of band pull-aparts earlier this week: the upper-back goal's count (2) is met.
const areaWeek = () => {
  const s = seed();
  s.settings.bodyweight = 200;
  const ws = L.weekBounds(s, Date.now()).start;
  const t = ws + 4 * DAY + 12 * 3600e3; // Friday noon
  for (const d of [0, 2]) for (let i = 0; i < 3; i++) s.sets.push({ id: L.uid(), sessionId: `pa${d}`, blockId: `pa${d}`, exerciseId: 'ex-band-pullapart', tier: 'T3', reps: 12, done: true, loggedAt: ws + d * DAY + 10 * 3600e3 + i });
  return { s, t };
};

test('T3 as areas: an area done twice this week still comes up on an upper day; a counted goal does not', () => {
  const { s, t } = areaWeek();
  const c = ci({ minutes: 90, fatigue: 2, lean: 'upper' });
  ok(L.creditWeek(s, t).slots.get('sl-t3-upperback').filled >= 2, 'count met');
  ok(!L.scoreSlots(s, c, t).some(x => x.slot.id === 'sl-t3-upperback'), 'counts: out for the week');
  s.settings.t3Areas = true;
  const sc = L.scoreSlots(s, c, t).find(x => x.slot.id === 'sl-t3-upperback');
  ok(sc?.area, 'areas: still open');
  const r = L.buildSuggestion(s, c, t);
  ok(r.blocks.some(b => b.slotId === 'sl-t3-upperback'), r.blocks.map(b => `${b.tier} ${b.exerciseId}`).join());
  // Done today: not again today.
  s.sets.push(...[0, 1, 2].map(i => ({ id: L.uid(), sessionId: 'today', blockId: 'today', exerciseId: 'ex-band-pullapart', tier: 'T3', reps: 12, done: true, loggedAt: t - 3600e3 + i })));
  ok(!L.scoreSlots(s, c, t).some(x => x.slot.id === 'sl-t3-upperback'), 'not twice in a day');
});

test('T3 as areas set no bar for the strength goals: a high-priority area does not push a T2 out', () => {
  const s = seed();
  s.settings.bodyweight = 200; s.settings.t3Areas = true;
  for (const sl of s.slots) if (sl.tier === 'T3') sl.priority = 3;
  const t = L.weekBounds(s, Date.now()).start + 2 * DAY + 7 * 3600e3;
  const r = L.buildSuggestion(s, ci({ minutes: 45, fatigue: 2, locationId: s.locations[0].id }), t);
  const area = Math.max(...r.scored.filter(c => c.area).map(c => c.score));
  const t2 = r.scored.find(c => c.slot.id === 'sl-t2-dip');
  ok(t2 && t2.score < 0.25 * area, 'the area outscores the T2 by a lot');
  ok(t2.picked, t2.note);
});

test('a T3 superset takes about one block\'s time: the partner\'s sets go in the other\'s rest', () => {
  const s = seed();
  const lead = { id: 'a', tier: 'T3', exerciseId: 'ex-band-pullapart', schemeId: 's-t3-3x15' };
  const mate = { id: 'b', tier: 'T3', exerciseId: 'ex-dead-bug', schemeId: 's-t3-3x15', pairOf: 'a' };
  const blocks = [lead, mate];
  const sets = L.setsMinutes(s, lead, blocks) + L.setsMinutes(s, mate, blocks);
  eq(sets, 6 + 3 * L.SUPERSET_SET, 'two 6-minute accessories: 7½ minutes of sets');
  // A longer partner adds what runs past the leader.
  const long = { ...mate, schemeId: 's-t3-5x10' };
  eq(L.setsMinutes(s, long, [lead, long]), 5 * L.SUPERSET_SET + 1);
  ok(L.blocksMinutes(s, blocks) < 2 * L.blockMinutes(s, { ...lead, id: 'c' }), 'the pair costs less than two blocks');
});

test('T3 as areas: the longer since an area was worked, the sooner it comes up; areas that suit the day move up', () => {
  const { s, t } = areaWeek();
  s.settings.t3Areas = true;
  const c = ci({ minutes: 60, fatigue: 2 });
  const score = id => L.scoreSlots(s, c, t).find(x => x.slot.id === id)?.score;
  // Upper back was worked 2 days ago (Wednesday), core never: core comes first, all else equal.
  ok(score('sl-t3-core') > score('sl-t3-upperback'), `${score('sl-t3-core')} vs ${score('sl-t3-upperback')}`);
  // With a pressing lift in the workout, the pulling area gets a bonus for going with it.
  const r = L.buildSuggestion(s, c, t);
  const why = r.scored.find(x => x.slot.id === 'sl-t3-upperback')?.why.join(' ');
  const press = r.blocks.some(b => L.isStrength(b.tier) && L.movementPattern(s, L.byId(s.exercises, b.exerciseId)) === 'push');
  ok(!press || /goes with/.test(why), why);
});

test('T3 as areas: high priority comes up most, but an area left alone for a few days overtakes it', () => {
  const s = seed();
  s.settings.t3Areas = true;
  const t = L.weekBounds(s, Date.now()).start + 4 * DAY + 12 * 3600e3;
  const did = (exerciseId, daysAgo) => { for (let i = 0; i < 3; i++) s.sets.push({ id: L.uid(), sessionId: `d${exerciseId}${daysAgo}`, blockId: 'x', exerciseId, tier: 'T3', reps: 12, done: true, loggedAt: t - daysAgo * DAY + i }); };
  L.byId(s.slots, 'sl-t3-upperback').priority = 3;
  did('ex-band-pullapart', 1); // high, done yesterday
  did('ex-db-curl', 2); // low, two days ago
  did('ex-hanging-knee', 5); // low, five days ago
  const c = ci({ minutes: 60, fatigue: 2 });
  const score = id => L.scoreSlots(s, c, t).find(x => x.slot.id === id)?.score;
  ok(score('sl-t3-upperback') > score('sl-t3-arms'), 'high beats a low one done two days ago');
  ok(score('sl-t3-core') > score('sl-t3-upperback'), 'a low one left five days overtakes it');
  ok(score('sl-t3-arms-triceps') > score('sl-t3-upperback'), 'and one never done');
});

test('T3 as areas: weekly counts, reviews, the budget and goals hit leave areas out', () => {
  const { s, t } = areaWeek();
  const t3 = s.slots.filter(sl => sl.tier === 'T3');
  ok(t3.every(sl => L.counted(s, sl)) && !t3.some(sl => L.isArea(s, sl)), 'off: counted');
  const before = G.weekBudget(s, t);
  s.settings.t3Areas = true;
  ok(t3.every(sl => L.isArea(s, sl) && !L.counted(s, sl)), 'on: areas');
  const b = G.weekBudget(s, t);
  eq([b.count.T3, b.areas], [0, t3.length]);
  ok(b.used < before.used, 'areas take none of the goal time');
  const r = R.weekReview(s, L.weekBounds(s, t).start, { now: t });
  ok(!r.goals.some(g => g.tier === 'T3'), 'not reviewed as goals');
  eq(r.areas.find(a => a.slotId === 'sl-t3-upperback')?.days, 2);
  ok(!r.proposals.some(p => t3.some(sl => sl.id === p.slotId)), 'nothing proposed for them');
  ok(/T3 areas: .*Upper back/.test(R.reviewText(s, r)));
  const wk = PG.weekly(s, L.weekBounds(s, t).start, L.weekBounds(s, t).end);
  eq(wk[0].quota, s.slots.filter(sl => sl.tier !== 'T3' && sl.quota > 0).reduce((n, sl) => n + sl.quota, 0));
});

test('T3 as areas: an area is worked with an accessory, not the family\'s main lift', () => {
  const s = seed();
  s.settings.t3Areas = true;
  s.slots.push({ id: 'sl-t3-hams', familyId: 'fam-hams', tier: 'T3', quota: 1, priority: 3 });
  L.byId(s.families, 'fam-hams').defaultExerciseId = 'ex-deficit-rdl'; // as in your data: the family's usual lift is a main lift
  const c = ci({ minutes: 90, fatigue: 1 });
  const hams = L.scoreSlots(s, c).find(x => x.slot.id === 'sl-t3-hams');
  ok(hams && hams.exercise.id !== 'ex-deficit-rdl' && (hams.exercise.role ?? L.guessRole(hams.exercise.name, hams.exercise.metric, hams.exercise.explosive)) === 'accessory', hams?.exercise.name);
  s.settings.t3Areas = false;
  eq(L.scoreSlots(s, c).find(x => x.slot.id === 'sl-t3-hams')?.exercise.id, 'ex-deficit-rdl', 'counts mode unchanged');
});

test('v30: T3 as areas turns on for data from before it, stays as set otherwise', () => {
  const o = seed(); o.version = 29; delete o.settings.t3Areas;
  eq(migrate(o).settings.t3Areas, true);
  const o2 = seed(); o2.version = 29;
  eq(migrate(o2).settings.t3Areas, false, 'already set: kept');
  eq(seed().settings.t3Areas, false, 'new installs count');
});

// ---------- categories: Biceps, Triceps, Shoulders ----------
// The library as it was before v31: triceps in Arms, raises in Upper back, no new exercises or twin goals.
const unsplit = s => {
  for (const e of s.exercises) { if (e.familyId === 'fam-triceps') e.familyId = 'fam-arms'; if (e.familyId === 'fam-shoulders') e.familyId = 'fam-upperback'; }
  s.exercises = s.exercises.filter(e => !CAT.NEW_EXERCISES.some(n => n.id === e.id));
  s.families = s.families.filter(f => !['fam-triceps', 'fam-shoulders'].includes(f.id));
  L.byId(s.families, 'fam-arms').name = 'Arms (pump)';
  s.slots = s.slots.filter(sl => !sl.id.endsWith('-triceps'));
  return s;
};

test('categories: Arms splits into Biceps and Triceps, Shoulders gets the raises', () => {
  const s = seed();
  const names = id => s.exercises.filter(e => e.familyId === id && !e.archived).map(e => e.name);
  eq(L.byId(s.families, 'fam-arms').name, 'Biceps (pump)');
  ok(names('fam-arms').length >= 8 && names('fam-arms').every(n => !CAT.TRICEPS.test(n)), names('fam-arms').join());
  ok(names('fam-triceps').length >= 10 && names('fam-triceps').every(n => CAT.TRICEPS.test(n) || /tricep|skull|pushdown/i.test(n)), names('fam-triceps').join());
  ok(['Behind back lateral raises', 'Side lying delt raise', 'DB lateral raise', 'Band lateral raise'].every(n => names('fam-shoulders').includes(n)), names('fam-shoulders').join());
  ok(!names('fam-upperback').some(n => /lateral raise|delt raise/i.test(n)), 'raises left Upper back');
  eq(['fam-arms', 'fam-triceps', 'fam-shoulders'].map(id => L.bodyPart(s, L.byId(s.exercises, L.byId(s.families, id).defaultExerciseId))), ['Arms', 'Arms', 'Shoulders']);
  const twin = L.byId(s.slots, 'sl-t3-arms-triceps');
  eq([twin?.familyId, twin?.tier, twin?.quota], ['fam-triceps', 'T3', L.byId(s.slots, 'sl-t3-arms').quota], 'the Arms goal gets a Triceps twin');
});

test('v31: your library splits once; your own names and categories are left alone', () => {
  const old = unsplit(seed()); old.version = 30;
  const m = migrate(old);
  eq([m.version, L.byId(m.families, 'fam-arms').name, m.families.filter(f => f.id === 'fam-triceps').length], [CURRENT_VERSION, 'Biceps (pump)', 1]);
  ok(m.slots.some(sl => sl.id === 'sl-t3-arms-triceps'));
  const n = m.exercises.length, slots = m.slots.length;
  m.version = 30; const again = migrate(m);
  eq([again.exercises.length, again.slots.length, again.families.filter(f => f.id === 'fam-shoulders').length], [n, slots, 1], 'never twice');
  // Renamed Arms: the name stays. A Triceps category of your own: no split.
  const r = unsplit(seed()); r.version = 30; L.byId(r.families, 'fam-arms').name = 'Guns';
  eq(L.byId(migrate(r).families, 'fam-arms').name, 'Guns');
  const own = unsplit(seed()); own.version = 30; own.families.push({ id: 'mine', name: 'Triceps (pump)', defaultExerciseId: null });
  const mo = migrate(own);
  ok(!mo.families.some(f => f.id === 'fam-triceps') && mo.exercises.some(e => e.familyId === 'fam-arms' && CAT.TRICEPS.test(e.name)), 'yours kept, nothing moved');
  // A goal that names a triceps exercise moves with it.
  const g = unsplit(seed()); g.version = 30; g.slots.push({ id: 'sl-x', familyId: 'fam-arms', exerciseId: 'ex-db-oh-tri', tier: 'T3', quota: 1, priority: 1 });
  eq(L.byId(migrate(g).slots, 'sl-x').familyId, 'fam-triceps');
});

// ---------- planned sets count, misses adapt the next load ----------
// A Z-press-style T1 session: a block planned for the T1 squat goal, `reps` per set, at 140 against a 165 max (84.8%: under
// the 85% floor once loads round to 5 lb).
const plannedT1 = (reps, { sets = 5, planned = true, daysAgo = 0 } = {}) => {
  const s = seed();
  const at = NOON(daysAgo);
  const block = { id: 'pb', tier: 'T1', slotId: planned ? 'sl-t1-squat' : null, exerciseId: 'ex-back-squat', schemeId: 's-t1-5x3', swaps: [] };
  s.sessions.push({ id: 'ps', day: L.dayKey(at), status: 'done', source: 'suggested', checkinAt: at - 60e3, firstSetAt: at, blocks: [block] });
  reps.slice(0, sets).forEach((r, i) => s.sets.push({ id: `p${i}`, sessionId: 'ps', blockId: 'pb', exerciseId: 'ex-back-squat', tier: 'T1', schemeId: 's-t1-5x3', load: 140, reps: r, done: true, loggedAt: at + i * 60e3, refMax: 165 }));
  return s;
};
const squatGoal = s => L.creditWeek(s).slots.get('sl-t1-squat');

test('a set planned for a goal counts toward it under the intensity floor; one logged by hand needs the floor, give or take half a plate', () => {
  eq(squatGoal(plannedT1([3, 3, 3, 3, 3])).exposures, 1, 'planned: 140 of 165 counts');
  eq(squatGoal(plannedT1([3, 3, 3, 3, 3], { planned: false })).exposures, 1, 'by hand: 140 is within half a plate step of 85%');
  const low = plannedT1([3, 3, 3, 3, 3], { planned: false });
  for (const x of low.sets) x.load = 135;
  eq(squatGoal(low).exposures, 0, 'by hand: 135 is under the floor');
});

test('a planned goal fills on the dose or every prescribed set; Count it fills it on any set', () => {
  eq(squatGoal(plannedT1([3, 2, 2, 1, 1])).exposures, 1, '9 reps, but all 5 sets');
  eq(squatGoal(plannedT1([4, 3, 3], { sets: 3 })).exposures, 1, '3 of 5 sets, but 10 reps: the dose');
  const short = plannedT1([3, 3, 3], { sets: 3 });
  eq(squatGoal(short).exposures, 0, '3 of 5 sets, 9 reps');
  short.sessions[0].blocks[0].countGoal = true;
  eq(squatGoal(short).exposures, 1, 'Count it');
  const unplanned = plannedT1([3, 3, 3], { sets: 3, planned: false });
  unplanned.sessions[0].blocks[0].countGoal = true;
  eq(squatGoal(unplanned).exposures, 0, 'Count it needs a block planned for the goal');
});

test('after a miss: the same load when a few reps short, one step down when more than a quarter short', () => {
  const sc = s => L.byId(s.schemes, 's-t1-5x3'), ex = s => L.byId(s.exercises, 'ex-back-squat');
  const a = plannedT1([3, 3, 3, 2, 2], { daysAgo: 1 }); // 2 short of 15
  const pa = L.progression(a, ex(a), 'T1', sc(a));
  eq([pa.load, pa.up, pa.down], [140, false, false]);
  const b = plannedT1([3, 2, 2, 1, 1], { daysAgo: 1 }); // 6 short of 15
  const pb = L.progression(b, ex(b), 'T1', sc(b));
  eq([pb.load, pb.up, pb.down], [135, false, true]);
  eq(L.targetLoad(b, ex(b), 'T1', sc(b)), 135, 'and that is the load suggested');
});

test('wave and build-up schemes: schemeReps sums wave, waveSetLoad ramps by % of max, progression skipped, v39 migration adds them', () => {
  const s = seed();
  const w = L.byId(s.schemes, 's-w-321x2');
  ok(!!w, 'Wave 3-2-1 x2 exists in seed');
  eq(L.schemeReps(w), 12, '3+2+1+3+2+1 = 12 reps');
  const clean = s.exercises.find(e => e.id === 'ex-power-clean');
  clean.testedMax = { load: 200, at: Date.now() };
  const loads = w.loadPct.map((_, i) => L.waveSetLoad(s, clean, 'T1', w, i));
  eq(loads, [150, 165, 175, 155, 170, 185], `building wave loads snapped to 5 lb: ${loads}`);
  eq(L.progression(s, clean, 'T1', w), null, 'wave schemes skip flat linear progression');
  // Migration from v38 adds all wave schemes cleanly.
  const old = seed();
  old.version = 38;
  old.schemes = old.schemes.filter(x => !x.id.startsWith('s-w-'));
  const up = migrate(old);
  eq(up.version, CURRENT_VERSION);
  ok(up.schemes.some(x => x.id === 's-w-321') && up.schemes.some(x => x.id === 's-w-2s') && up.schemes.some(x => x.id === 's-w-3s') && up.schemes.some(x => x.id === 's-w-1s'), 'v39 migration adds all wave schemes');
});

test('v40 catalog cleanup archives unwanted exercises, reclassifies accessories, and keeps whichever Bulgarian duplicate is used', () => {
  const s = seed();
  s.version = 39;
  for (const e of s.exercises) e.archived = false;
  s.sets.push({ id: 'used-gsl', exerciseId: 'gs-bulgarian-single-legs', done: true, loggedAt: Date.now() });
  const up = migrate(s);
  const ex = id => up.exercises.find(e => e.id === id);
  eq(up.version, CURRENT_VERSION);
  ok(ex('gs-chest-supported-row').archived && ex('ex-hip-thrust').archived && ex('ex-belt-squat').archived && ex('gs-plate-side-step-ups').archived && ex('gs-clamp-curls').archived, 'selected exercises archived');
  ok(!ex('gs-snatch-grip-rdl').archived && ex('gs-snatch-grip-rdl').role === 'main', 'snatch grip RDL kept as main');
  ok(!ex('gs-barbell-single-leg-squat').archived && ex('gs-barbell-single-leg-squat').role === 'main', 'barbell single-leg squat kept as main');
  eq([ex('gs-single-leg-db-rdl').role, ex('gs-db-z-press').role, ex('gs-deficit-split-squat').role, ex('gs-elevated-split-squat').role], ['accessory', 'accessory', 'accessory', 'accessory']);
  ok(!ex('gs-bulgarian-single-legs').archived && ex('ex-bss').archived, 'keeps Bulgarian duplicate with logged sets');
});

test('slimHistory strips null/empty optional keys and zero restSec from finished sets', () => {
  const s = seed();
  s.sessions.push(
    { id: 'd1', status: 'done', checkinAt: Date.now() },
    { id: 'o1', status: 'open', checkinAt: Date.now() },
  );
  s.sets.push(
    { id: 's1', sessionId: 'd1', done: true, load: 135, reps: 5, time: null, distance: null, refMax: null, restSec: 0, restPlan: null },
    { id: 's2', sessionId: 'd1', done: true, load: 0, reps: 10, time: 30, distance: null, refMax: 200, restSec: 90, restPlan: 60 },
    { id: 's3', sessionId: 'o1', done: true, load: null, reps: 8, time: null, restSec: 0 },
  );
  ok(Store.slimHistory(s), 'reports changed');
  ok(!('time' in s.sets[0]) && !('distance' in s.sets[0]) && !('refMax' in s.sets[0]) && !('restSec' in s.sets[0]) && !('restPlan' in s.sets[0]), 'null/zero keys stripped on done set');
  eq([s.sets[0].load, s.sets[0].reps], [135, 5], 'real values kept');
  eq([s.sets[1].load, s.sets[1].time, s.sets[1].refMax, s.sets[1].restSec, s.sets[1].restPlan], [0, 30, 200, 90, 60], 'non-null and non-zero values kept');
  ok('time' in s.sets[2] && 'restSec' in s.sets[2], 'open session sets untouched');
});

atest('cloud password reset and change work against fake Supabase', async () => {
  const fake = installFake();
  try {
    Cloud.reset();
    await Cloud.signUp('pw@test.com', 'secret1');
    await Cloud.updatePassword('newpass2');
    await Cloud.signOut();
    await Cloud.signInWithPassword('pw@test.com', 'newpass2');
    ok(Cloud.signedIn(), 'signed in with updated password');
    await Cloud.resetPassword('pw@test.com');
    ok(fake.sent.some(x => x.email === 'pw@test.com' && x.recover), 'reset email sent');
  } finally {
    fake.restore();
    Cloud.reset();
  }
});

await queue;
const fails = results.filter(r => r[0] === 'FAIL').length;
document.getElementById('summary').textContent = `${results.length - fails} passed, ${fails} failed`;
document.title = fails ? 'FAIL' : 'PASS';
document.getElementById('out').innerHTML = results.map(([k, n]) => `<div class="${k}">${k}  ${n.replace(/</g, '&lt;')}</div>`).join('');
