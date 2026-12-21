// Schema upgrades (v1 -> CURRENT_VERSION). Extracted from js/store.js so storage stays focused on persistence.
import { seed, defaultAnytime, HYPER_PRO_ONLY, gsExercise, EQUIPMENT, NOT_IN_BASEMENT, JUMP_TIER, JUMP_SCHEMES, COND_TIER, COND_SCHEMES, WAVE_SCHEMES, COND_FAMILY, condExercise, DEFAULT_PRESETS } from './seed.js';
import { addThpPlan } from './thp.js';
import { splitCategories, splitLunges } from './categories.js';
import { GS_EQUIPMENT, GS_FAMILIES, GS_EXERCISES, GS_VIDEOS, gsVideo, EXERCISE_ROLES, PATTERN_OVERRIDES, ARCHIVED_V40, ROLE_V40 } from './library.js';
import { gsMobilityExercises, addMcgill, addFlow } from './mobility.js';
import { addFoot } from './foot.js';
import { guessRegion, guessExplosive, guessRole, isJump } from './logic.js';

// Snapshot of the current schema's top-level & settings keys, computed lazily once when first needed.
let _schema = null;
function schemaKeys() {
  if (!_schema) {
    const b = seed();
    _schema = { version: b.version, top: Object.keys(b), settings: Object.keys(b.settings) };
  }
  return _schema;
}

export const CURRENT_VERSION = schemaKeys().version;

// Fill in any top-level keys added since the data was saved, then run versioned upgrades.
// Skips building the full ~250-exercise seed() when `s` is already at CURRENT_VERSION with all keys present.
export function migrate(s) {
  const { version: cur, top, settings: setKeys } = schemaKeys();
  const needsSeed = !(s.version >= cur)
    || top.some(k => s[k] === undefined)
    || !s.settings
    || setKeys.some(k => s.settings[k] === undefined);

  if (!needsSeed) {
    s.equipment = [...new Set([...s.equipment, ...s.locations.flatMap(l => l.equipment), ...s.exercises.flatMap(e => e.equipment || [])])];
    return s;
  }

  const base = seed();
  s.version ??= 1; // before the defaults below, or a backup without a version would skip every upgrade
  // Settings the data had before the defaults fill in (a new setting whose upgrade isn't the default needs to know).
  const had = new Set(Object.keys(s.settings ?? {}));
  for (const k of Object.keys(base)) if (s[k] === undefined) s[k] = base[k];
  s.settings = { ...base.settings, ...s.settings };
  // Equipment list: anything a location or exercise uses, plus whatever you've added.
  s.equipment = [...new Set([...s.equipment, ...s.locations.flatMap(l => l.equipment), ...s.exercises.flatMap(e => e.equipment || [])])];

  if (s.version < 2) {
    const office = s.locations.find(l => l.id === 'loc-office');
    if (office) for (const eq of ['dip-belt', 'kettlebell', 'ab-wheel']) if (!office.equipment.includes(eq)) office.equipment.push(eq);
    const basement = s.locations.find(l => l.id === 'loc-basement');
    if (basement && !basement.equipment.includes('ab-wheel')) basement.equipment.push('ab-wheel');
    if (!s.exercises.some(e => e.id === 'ex-ab-wheel') && s.families.some(f => f.id === 'fam-core')) {
      s.exercises.push(base.exercises.find(e => e.id === 'ex-ab-wheel'));
    }
    s.version = 2;
  }
  if (s.version < 3) {
    if (!s.exercises.some(e => e.id === 'ex-wring-dip') && s.families.some(f => f.id === 'fam-dip')) {
      s.exercises.push(base.exercises.find(e => e.id === 'ex-wring-dip'));
    }
    s.version = 3;
  }
  if (s.version < 4) {
    if (s.tiers.T1.repMin === 15 && s.tiers.T1.repMax === 25) { s.tiers.T1.repMin = 10; s.tiers.T1.repMax = 20; }
    for (const sc of base.schemes) if (['s-t1-6x2', 's-t1-8x2'].includes(sc.id) && !s.schemes.some(x => x.id === sc.id)) s.schemes.push(sc);
    for (const e of s.exercises) if (e.anytime === undefined) e.anytime = defaultAnytime(e.equipment || [], !!e.bodyweight);
    s.version = 4;
  }
  if (s.version < 5) {
    const t1 = s.tiers.T1, t2 = s.tiers.T2;
    const old = (t, lo, hi, a, b) => t.repMin === lo && t.repMax === hi && t.intMin === a && t.intMax === b;
    if (old(t1, 15, 25, 0.8, 0.9) || old(t1, 10, 20, 0.8, 0.9)) s.tiers.T1 = { ...t1, repMin: 10, repMax: 15, intMin: 0.85, intMax: 1.0 };
    if (old(t2, 20, 30, 0.65, 0.8)) s.tiers.T2 = { ...t2, intMax: 0.85 };
    for (const sc of base.schemes) if (['s-t1-10x1', 's-t1-4x3'].includes(sc.id) && !s.schemes.some(x => x.id === sc.id)) s.schemes.push(sc);
    const five = s.schemes.find(x => x.id === 's-t1-5x5');
    if (five && five.tiers.join() === 'T1,T2') five.tiers = ['T2'];
    s.version = 5;
  }
  if (s.version < 6) {
    if (!s.equipment.includes('box')) s.equipment.push('box');
    const basement = s.locations.find(l => l.id === 'loc-basement');
    if (basement && !basement.equipment.includes('box')) basement.equipment.push('box');
    s.tiers.TECH ??= base.tiers.TECH;
    if (!s.families.some(f => f.id === 'fam-jumps')) {
      s.families.push(base.families.find(f => f.id === 'fam-jumps'));
      for (const e of base.exercises) if (e.familyId === 'fam-jumps' && !s.exercises.some(x => x.id === e.id)) s.exercises.push(e);
    }
    for (const e of s.exercises) {
      const seedEx = base.exercises.find(b => b.id === e.id);
      if (e.region === undefined) e.region = seedEx ? seedEx.region : guessRegion(e.name);
      if (e.explosive === undefined) e.explosive = seedEx ? seedEx.explosive : guessExplosive(e.name);
    }
    for (const sc of base.schemes) if (/^s-(tq|t2-[45]x3)/.test(sc.id) && !s.schemes.some(x => x.id === sc.id)) s.schemes.push(sc);
    for (const sl of base.slots) {
      if (!['sl-t2-jumps', 'sl-tq-clean'].includes(sl.id)) continue;
      if (!s.slots.some(x => x.familyId === sl.familyId && x.tier === sl.tier)) s.slots.push(sl);
    }
    s.version = 6;
  }
  if (s.version < 7) {
    const jumps = s.slots.find(x => x.id === 'sl-t2-jumps');
    if (jumps && jumps.repMax === undefined) jumps.repMax = 20;
    const threeFives = s.schemes.find(x => x.id === 's-t1-3x5');
    if (threeFives && threeFives.tiers.join() === 'T1') threeFives.tiers = ['T2'];
    s.version = 7;
  }
  if (s.version < 8) {
    const basement = s.locations.find(l => l.id === 'loc-basement');
    for (const eq of ['hyper-pro', 'leg-developer']) {
      if (!s.equipment.includes(eq)) s.equipment.push(eq);
      if (basement && !basement.equipment.includes(eq)) basement.equipment.push(eq);
    }
    const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const famIds = {};
    for (const fam of base.families) {
      const have = s.families.find(f => f.id === fam.id || norm(f.name) === norm(fam.name));
      if (have) famIds[fam.id] = have.id;
      else if (['fam-hams', 'fam-hinge', 'fam-quads', 'fam-calves'].includes(fam.id)) { s.families.push({ ...fam }); famIds[fam.id] = fam.id; }
    }
    for (const e of base.exercises) {
      if (!e.equipment.includes('hyper-pro')) continue;
      const have = s.exercises.find(x => x.id === e.id || norm(x.name) === norm(e.name));
      if (have) {
        if (HYPER_PRO_ONLY.includes(e.id) && !(have.equipment || []).length) have.equipment = [...e.equipment];
        continue;
      }
      const familyId = famIds[e.familyId];
      if (!familyId) continue;
      const rank = Math.max(0, ...s.exercises.filter(x => x.familyId === familyId).map(x => x.rank || 0)) + 1;
      s.exercises.push({ ...e, familyId, rank: familyId === e.familyId && !s.exercises.some(x => x.familyId === familyId) ? e.rank : rank });
      const fam = s.families.find(f => f.id === familyId);
      if (fam && !fam.defaultExerciseId) fam.defaultExerciseId = e.id;
    }
    s.version = 8;
  }
  if (s.version < 9) {
    s.mobility ??= base.mobility;
    s.version = 9;
  }
  if (s.version < 10) {
    const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const seedEx = base.exercises.find(e => e.id === 'ex-deficit-rdl');
    let rdl = s.exercises.find(e => e.id === seedEx.id || ['deficitromaniandeadlift', 'deficitrdl'].includes(norm(e.name)));
    if (!rdl) {
      let fam = s.families.find(f => f.id === 'fam-hams') ?? s.families.find(f => norm(f.name) === 'hamstrings');
      if (!fam) { fam = { ...base.families.find(f => f.id === 'fam-hams'), defaultExerciseId: seedEx.id }; s.families.push(fam); }
      const rank = Math.max(0, ...s.exercises.filter(x => x.familyId === fam.id).map(x => x.rank || 0)) + 1;
      rdl = { ...seedEx, familyId: fam.id, rank };
      s.exercises.push(rdl);
    }
    if (!s.slots.some(x => x.exerciseId === rdl.id && x.tier === 'T2')) {
      const id = s.slots.some(x => x.id === 'sl-t2-hams') ? `sl-t2-hams-${rdl.id}` : 'sl-t2-hams';
      s.slots.push({ id, familyId: rdl.familyId, exerciseId: rdl.id, tier: 'T2', quota: 1, priority: 2 });
    }
    s.version = 10;
  }
  if (s.version < 11) {
    for (const sc of base.schemes) if (['s-t3-4x8', 's-t3-6x5'].includes(sc.id) && !s.schemes.some(x => x.id === sc.id)) s.schemes.push(sc);
    for (const id of ['ex-nordic', 'ex-ghr', 'ex-reverse-nordic']) {
      const e = s.exercises.find(x => x.id === id);
      if (e && e.maxReps == null) e.maxReps = base.exercises.find(x => x.id === id).maxReps;
    }
    s.version = 11;
  }
  if (s.version < 12) {
    const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const eq of GS_EQUIPMENT) if (!s.equipment.includes(eq)) s.equipment.push(eq);
    const famIds = {}, added = [];
    for (const fam of base.families) {
      const have = s.families.find(f => f.id === fam.id || norm(f.name) === norm(fam.name));
      if (have) { famIds[fam.id] = have.id; continue; }
      if (!GS_FAMILIES.some(f => f.id === fam.id) && !GS_EXERCISES.some(r => r[2] === fam.id)) continue;
      const f = { ...fam, defaultExerciseId: null };
      s.families.push(f);
      added.push([f, fam.defaultExerciseId]);
      famIds[fam.id] = fam.id;
    }
    const giveVideo = (have, url) => { if (have && !/^https?:\/\//i.test(have.youtube || '')) { have.youtube = url; have.start = null; } };
    for (const [id, video] of Object.entries(GS_VIDEOS)) {
      const name = base.exercises.find(e => e.id === id)?.name;
      giveVideo(s.exercises.find(e => e.id === id) ?? s.exercises.find(e => norm(e.name) === norm(name)), gsVideo(video));
    }
    for (const row of GS_EXERCISES) {
      const [id, name, familyId] = row;
      const have = s.exercises.find(e => e.id === id || norm(e.name) === norm(name));
      if (have) { giveVideo(have, gsVideo(row[5])); continue; }
      const fid = famIds[familyId];
      if (!fid) continue;
      const rank = Math.max(0, ...s.exercises.filter(e => e.familyId === fid).map(e => e.rank || 0)) + 1;
      s.exercises.push({ ...gsExercise(row, rank), familyId: fid });
    }
    for (const [f, def] of added) {
      f.defaultExerciseId = s.exercises.find(e => e.id === def && e.familyId === f.id)?.id ?? s.exercises.find(e => e.familyId === f.id)?.id ?? null;
    }
    for (const m of gsMobilityExercises()) {
      if (!s.mobility.exercises.some(e => e.id === m.id || norm(e.name) === norm(m.name))) s.mobility.exercises.push(m);
    }
    s.version = 12;
  }
  if (s.version < 13) {
    for (const sc of base.schemes) {
      if (!['s-t2-10x2', 's-t2-10x3'].includes(sc.id)) continue;
      if (!s.schemes.some(x => x.id === sc.id || (x.sets === sc.sets && x.reps === sc.reps && x.tiers.includes('T2')))) s.schemes.push(sc);
    }
    s.version = 13;
  }
  if (s.version < 14) {
    for (const e of s.exercises) {
      e.role ??= EXERCISE_ROLES[e.id] ?? guessRole(e.name, e.metric, e.explosive);
      if (e.id in PATTERN_OVERRIDES && !Object.hasOwn(e, 'pattern')) e.pattern = PATTERN_OVERRIDES[e.id];
    }
    s.version = 14;
  }
  if (s.version < 15) {
    for (const e of s.exercises) {
      if (e.testedMax === undefined) e.testedMax = e.startMax ? { load: e.startMax, at: null } : null;
      e.startMax = null;
    }
    s.version = 15;
  }
  if (s.version < 16) {
    s.settings.onboarded = true;
    s.version = 16;
  }
  if (s.version < 17) {
    const basement = s.locations.find(l => l.id === 'loc-basement');
    if (basement && EQUIPMENT.filter(eq => eq !== 'assault-bike').every(eq => basement.equipment.includes(eq))) basement.equipment = basement.equipment.filter(eq => !NOT_IN_BASEMENT.includes(eq));
    s.version = 17;
  }
  if (s.version < 18) {
    s.tiers.JUMP ??= { ...JUMP_TIER };
    for (const sc of JUMP_SCHEMES) if (!s.schemes.some(x => x.id === sc.id)) s.schemes.push({ ...sc, tiers: [...sc.tiers] });
    const jump = id => isJump(s.exercises.find(e => e.id === id));
    const allJumps = fid => { const m = s.exercises.filter(e => e.familyId === fid && !e.archived); return m.length > 0 && m.every(e => isJump(e)); };
    for (const sl of s.slots) {
      if (sl.tier === 'T2' && (sl.exerciseId ? jump(sl.exerciseId) : sl.familyId === 'fam-jumps' || allJumps(sl.familyId))) sl.tier = 'JUMP';
    }
    for (const x of s.sets) if (x.tier === 'T2' && jump(x.exerciseId)) x.tier = 'JUMP';
    for (const ss of s.sessions) for (const b of ss.blocks || []) if (b.tier === 'T2' && jump(b.exerciseId)) b.tier = 'JUMP';
    for (const p of s.plans || []) for (const it of p.items || []) if (it.tier === 'T2' && jump(it.exerciseId)) it.tier = 'JUMP';
    s.version = 18;
  }
  if (s.version < 19) s.version = 19;
  if (s.version < 20) s.version = 20;
  if (s.version < 21) s.version = 21;
  if (s.version < 22) s.version = 22;
  if (s.version < 23) {
    s.tiers.COND ??= { ...COND_TIER };
    if (!s.families.some(f => f.id === COND_FAMILY.id)) s.families.push({ ...COND_FAMILY });
    if (!s.exercises.some(e => e.id === 'ex-assault-bike')) s.exercises.push(condExercise());
    for (const sc of COND_SCHEMES) if (!s.schemes.some(x => x.id === sc.id)) s.schemes.push({ ...sc, tiers: [...sc.tiers] });
    if (!s.equipment.includes('assault-bike')) s.equipment.push('assault-bike');
    const basement = s.locations.find(l => l.id === 'loc-basement');
    if (basement && !basement.equipment.includes('assault-bike')) basement.equipment.push('assault-bike');
    if (!s.slots.some(sl => sl.tier === 'COND')) s.slots.push({ id: 'sl-cond-bike', familyId: 'fam-cond', tier: 'COND', quota: 1, priority: 2 });
    s.version = 23;
  }
  if (s.version < 24) {
    if (s.tiers.COND) s.tiers.COND.setMin ??= 8;
    const cond = new Set(s.exercises.filter(e => e.familyId === 'fam-cond').map(e => e.id));
    for (const x of s.sets) if (cond.has(x.exerciseId) && x.tier !== 'COND') x.tier = 'COND';
    for (const ss of s.sessions) for (const b of ss.blocks || []) if (cond.has(b.exerciseId) && b.tier !== 'COND') { b.tier = 'COND'; b.slotId = s.slots.find(sl => sl.tier === 'COND' && sl.familyId === 'fam-cond')?.id ?? null; }
    s.version = 24;
  }
  if (s.version < 25) s.version = 25;
  if (s.version < 26) {
    const presets = s.intervals?.presets;
    const i = presets?.findIndex(p => p.id === 'iv-tabata-6x2') ?? -1;
    const next = DEFAULT_PRESETS.find(p => p.id === 'iv-tabata-2x6');
    if (i >= 0 && next && !presets.some(p => p.id === next.id)) presets[i] = { ...next };
    if (s.intervals?.last?.id === 'iv-tabata-6x2') s.intervals.last = null;
    s.version = 26;
  }
  if (s.version < 27) { addThpPlan(s); s.version = 27; }
  if (s.version < 28) { addMcgill(s); s.version = 28; }
  if (s.version < 29) {
    s.morning ??= { parts: [], log: [] };
    s.block ??= null;
    s.blocks ??= [];
    s.version = 29;
  }
  if (s.version < 30) {
    if (!had.has('t3Areas')) s.settings.t3Areas = true;
    s.version = 30;
  }
  if (s.version < 31) { splitCategories(s); s.version = 31; }
  if (s.version < 32) {
    const presets = (s.intervals ??= { presets: [], last: null }).presets ??= [];
    for (const p of DEFAULT_PRESETS) if (p.hr && !presets.some(x => x.id === p.id)) presets.push(structuredClone(p));
    s.version = 32;
  }
  if (s.version < 33) {
    const presets = s.intervals?.presets;
    if (presets) {
      const i = presets.findIndex(p => p.id === 'iv-z2-45');
      const z = presets[i];
      if (z && !z.mode && z.work === 2700 && z.rounds === 1 && !z.rest) z.mode = 'steady';
      const open = DEFAULT_PRESETS.find(p => p.id === 'iv-z2-open');
      if (open && !presets.some(p => p.id === open.id)) presets.splice(i >= 0 ? i : presets.length, 0, structuredClone(open));
    }
    s.version = 33;
  }
  if (s.version < 34) { addFoot(s); s.version = 34; }
  if (s.version < 35) { splitLunges(s); s.version = 35; }
  if (s.version < 36) {
    const presets = (s.intervals ??= { presets: [], last: null }).presets ??= [];
    const t = DEFAULT_PRESETS.find(p => p.id === 'iv-maxhr');
    if (t && !presets.some(p => p.id === t.id)) {
      const after = presets.findLastIndex(p => p.hr && p.id?.startsWith('iv-'));
      presets.splice(after >= 0 ? after + 1 : presets.length, 0, structuredClone(t));
    }
    s.version = 36;
  }
  if (s.version < 37) {
    addFlow(s);
    const presets = (s.intervals ??= { presets: [], last: null }).presets ??= [];
    const r = DEFAULT_PRESETS.find(p => p.id === 'iv-ronnestad');
    if (r && !presets.some(p => p.id === r.id)) {
      const at = presets.findIndex(p => p.id === 'iv-maxhr');
      presets.splice(at >= 0 ? at : presets.length, 0, structuredClone(r));
    }
    s.version = 37;
  }
  if (s.version < 38) {
    s.settings.learnTaste = false;
    s.mixPresets ??= [];
    s.version = 38;
  }
  if (s.version < 39) {
    for (const w of WAVE_SCHEMES) if (!s.schemes.some(x => x.id === w.id)) s.schemes.push(structuredClone(w));
    s.version = 39;
  }
  if (s.version < 40) {
    const arch = new Set(ARCHIVED_V40);
    // Archive whichever Bulgarian split squat duplicate isn't being used (prefer keeping ex-bss on a tie).
    const used = id => (s.sets || []).some(x => x.exerciseId === id && x.done);
    const bssUsed = used('ex-bss'), gslUsed = used('gs-bulgarian-single-legs');
    if (gslUsed && !bssUsed) arch.add('ex-bss');
    else arch.add('gs-bulgarian-single-legs');
    for (const e of s.exercises || []) {
      if (arch.has(e.id)) e.archived = true;
      if (ROLE_V40[e.id]) e.role = ROLE_V40[e.id];
    }
    s.version = 40;
  }
  return s;
}
