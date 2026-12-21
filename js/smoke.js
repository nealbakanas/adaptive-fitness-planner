// UI smoke test: loads the real app, drives it through the main flows, and reports. Open /smoke.html to run.
// smoke.html points the app at its own storage key, so your real saved data is never touched.
const errors = [];
window.addEventListener('error', e => errors.push(e.message));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));

const out = [];
const check = (name, cond, extra = '') => out.push([cond ? 'PASS' : 'FAIL', name + (cond ? '' : ` ${extra}`)]);
const q = s => document.querySelector(s);
const qa = s => [...document.querySelectorAll(s)];
const click = s => { const el = typeof s === 'string' ? q(s) : s; if (!el) throw new Error(`missing ${s}`); el.click(); };
const startSuggested = () => { click('[data-act=suggest]'); if (q('[data-act=startWorkout]')) click('[data-act=startWorkout]'); };
const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
const setVal = (el, v, type = 'change') => { el.value = v; fire(el, type); };
const text = () => q('#app').innerText;
const sheet = () => q('#sheet').innerText;
// Check-in at just this one location (the buttons toggle, so turn the others off).
const onlyAt = id => {
  const btn = q(`[data-act=ciLoc][data-v="${id}"]`);
  if (!btn.classList.contains('on')) btn.click();
  for (const b of qa('[data-act=ciLoc].on')) if (b.dataset.v !== id) b.click();
};
const step = (name, fn) => { try { fn(); } catch (e) { out.push(['FAIL', `${name} — ${e.message}`]); } };
// The add-exercise sheet opens on your recent exercises: an exercise that isn't there is found by searching its name.
const pickEx = id => {
  let b = q(`#sheet [data-act=addExPick][data-id="${id}"]`);
  if (!b) {
    const input = q('#sheetq');
    if (!input) throw new Error('no exercise sheet open');
    input.value = store.state.exercises.find(e => e.id === id)?.name ?? id;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    b = q(`#sheet [data-act=addExPick][data-id="${id}"]`);
  }
  if (!b) throw new Error(`missing exercise ${id} in the sheet`);
  b.click();
};

const KEY = globalThis.AFP_STORAGE_KEY;
const wipe = () => Object.keys(localStorage).filter(k => k === KEY || k.startsWith(`${KEY}.`)).forEach(k => localStorage.removeItem(k));
wipe();
await (await import('./vault.js')).wipe(); // the second copy too, or a run would recover the last one's data
await import('./app.js');
const store = await import('./store.js');
const THP = await import('./thp.js');
const { state } = store;
const L = await import('./logic.js');
await new Promise(r => setTimeout(r, 200));

step('a new install starts with setup, which can be skipped', () => {
  check('setup shown first', /Welcome/.test(text()) && !!q('[data-act=obNext]') && q('nav')?.hidden !== false, text().slice(0, 200));
  click('[data-act=obSkip]');
  check('skipping keeps the starter goals', state.settings.onboarded === true && state.slots.length > 5);
  const basement = state.locations.find(l => l.id === 'loc-basement');
  check('the starter Basement has no pull-up bar, rings or dip station', !['pullup-bar', 'rings', 'dip-station', 'kettlebell', 'dip-belt'].some(eq => basement.equipment.includes(eq)));
  // The flows below use every exercise, so this run's Basement gets the bodyweight gear too.
  basement.equipment.push('kettlebell', 'dip-belt', 'pullup-bar', 'rings', 'dip-station');
});

step('check-in renders', () => check('check-in renders', text().includes('Check in') && !!q('[data-act=suggest]')));

step('fresh suggestion', () => {
  onlyAt('loc-basement');
  startSuggested();
  check('session shows blocks', qa('section.block').length > 0);
  check('a fresh day needs no readiness line', !q('.sub.ready'), text().slice(0, 200));
  check('explosive block first', /Block|Power clean|Broad jump|Box jump|Depth jump|Jump/i.test(qa('section.block')[0].innerText), qa('section.block')[0].innerText.slice(0, 80));
  click('[data-act=finish]');
});

step('low energy keeps power work (the default), with the switch in Settings', () => {
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=you]');
  const sw = q('input[data-bind="settings.recovery.powerWhenTired"]');
  check('Settings has Power work on low-energy days, on', !!sw && sw.checked);
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  click('[data-k=energy][data-v="1"]');
  startSuggested();
  check('the header says power work stays', /Low energy: power work stays/.test(text()), text().slice(0, 300));
  click('[data-act=recheck]');
  // The rest of these steps check the technique-when-tired mode.
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=you]');
  const off = q('input[data-bind="settings.recovery.powerWhenTired"]');
  off.checked = false; fire(off, 'change');
  check('the switch turns it off', store.state.settings.recovery.powerWhenTired === false);
  click('[data-act=nav][data-tab=today]');
});

step('tired check-in gives technique', () => {
  onlyAt('loc-basement');
  click('[data-k=energy][data-v="1"]');
  startSuggested();
  check('technique block present', qa('.bhead').some(h => /TECH/.test(h.innerText)), qa('.bhead').map(h => h.innerText.replace(/\n/g, ' ')).join(' | '));
  check('tired readiness shown', /Tired/.test(text()));
});

step('power block while tired offers one-tap technique', () => {
  click('[data-act=addEx]');
  click('[data-act=addExTier][data-t=T2]');
  pickEx('ex-broad-jump');
  const warn = qa('.dose.warn').find(d => /Not fresh/.test(d.innerText));
  check('banner offered', !!warn);
  click('[data-act=toTech]');
  const jump = qa('section.block').find(b => /Broad jump/.test(b.innerText));
  check('block is now technique', !!jump && /TECH/.test(jump.innerText), jump?.innerText.slice(0, 80));
  check('technique scheme chosen', !!jump && /[2-3]/.test(jump.querySelector('[data-act=swapScheme]').innerText));
  click('[data-act=recheck]');
  store.state.settings.recovery.powerWhenTired = true; store.save();
});

step('choose the mix, weekly goals, presets, compact composer, then regenerate', () => {
  onlyAt('loc-basement');
  check('weekly goals scoreboard visible on Check-in', /Open this week/.test(text()) && qa('[data-act=pinGoal]').length >= 3);
  click('[data-k=minutes][data-v="45"]');
  click('[data-k=lean][data-v=lower]');
  click('[data-act=mixStep][data-t=T3][data-d="1"]');
  click('[data-act=mixStep][data-t=T3][data-d="1"]');
  const jumps = q('[data-ci-jumps]');
  check('Add jumps is off by default', jumps && !jumps.checked);
  // Pin Jumps and Power Clean directly from the Open this week board.
  click('[data-act=pinGoal][data-id=sl-t2-jumps]');
  click('[data-act=pinGoal][data-id=sl-t2-clean]');
  check('pinned goals show active state', q('[data-act=pinGoal][data-id=sl-t2-jumps]').classList.contains('on') && q('[data-act=pinGoal][data-id=sl-t2-clean]').classList.contains('on'));
  // Save and reload a Mix preset.
  click('[data-act=presetSaveOpen]');
  setVal(q('#preset-name'), 'Monday power', 'input');
  click('#sheet [data-act=presetSaveDo]');
  check('saved mix preset chip appears', qa('[data-act=presetLoad]').some(b => b.innerText === 'Monday power'));
  click('[data-act=presetLoad]');
  // Build workout opens the compact 1-screen Composer first.
  click('[data-act=mixBuild]');
  check('Build workout opens compact 1-screen composer', !!q('.composer-list') && !!q('[data-act=startWorkout]'), text().slice(0, 200));
  const cTiers = () => qa('.composer-list .crow .tier').map(el => el.innerText.trim());
  check('pinned goals included and count toward mix totals', cTiers().filter(t => t === 'JUMP').length === 1 && cTiers().filter(t => t === 'T2').length === 1 && cTiers().filter(t => t === 'T3').length >= 4, cTiers().join(','));
  // Locking a T3 in the composer preserves it across Regenerate while unlocked T3s change.
  const firstT3Row = qa('.composer-list .crow').find(r => r.querySelector('.tier').innerText.trim() === 'T3');
  const lockedName = firstT3Row.querySelector('.cname').innerText;
  click(firstT3Row.querySelector('[data-act=lockBlock]'));
  const compBefore = qa('.composer-list .cname').map(el => el.innerText).join();
  click('[data-act=regen]');
  const compAfter = qa('.composer-list .cname').map(el => el.innerText).join();
  check('regenerate in composer keeps locked block and swaps unlocked picks', compAfter !== compBefore && qa('.composer-list .cname').some(el => el.innerText === lockedName), `${compBefore} -> ${compAfter}`);
  // Tapping an exercise in the composer opens the unified search + familiar-first sheet.
  state.sets.push({ id: L.uid(), sessionId: 'prior', blockId: 'prior', exerciseId: 'ex-front-squat', tier: 'T2', load: 185, reps: 5, done: true, loggedAt: Date.now() - 3 * 864e5 });
  const t2Row = qa('.composer-list .crow').find(r => r.querySelector('.tier').innerText.trim() === 'T2');
  const t2Before = t2Row.querySelector('.cname').innerText;
  click(t2Row.querySelector('[data-act=rerollBlock]'));
  const rerollRows = qa('#sheet [data-act=rerollPick]');
  check('reroll opens a targeted list with search bar', !!q('#sheet #sheetq') && rerollRows.length >= 2 && rerollRows.length <= 8, String(rerollRows.length));
  click(rerollRows[0]);
  const t2After = qa('.composer-list .crow').find(r => r.querySelector('.tier').innerText.trim() === 'T2').querySelector('.cname').innerText;
  check('picking a reroll option swaps just that block', t2After !== t2Before, `${t2Before} -> ${t2After}`);
  // Reorder top-level groups directly in the Composer with ↑ / ↓.
  const firstBefore = qa('.composer-list .crow:not(.paired) .cname')[0].innerText;
  const secondBefore = qa('.composer-list .crow:not(.paired) .cname')[1].innerText;
  click(qa('.composer-list .crow:not(.paired)')[1].querySelector('[data-act=moveBlock][data-d="-1"]'));
  const firstAfter = qa('.composer-list .crow:not(.paired) .cname')[0].innerText;
  const secondAfter = qa('.composer-list .crow:not(.paired) .cname')[1].innerText;
  check('composer reorder moves group up', firstAfter === secondBefore && secondAfter === firstBefore, `${firstBefore},${secondBefore} -> ${firstAfter},${secondAfter}`);
  // Repeat last week: seeds a done workout 7 days ago and confirms the inline "Last <weekday> you did:" preview shows progressed loads.
  const lwAt = Date.now() - 7 * 864e5;
  const lwSess = {
    id: 'lw-sess', day: L.dayKey(lwAt), status: 'done', source: 'custom', locationId: 'loc-basement', minutes: 45,
    checkinAt: lwAt, firstSetAt: lwAt, endedAt: lwAt + 40 * 60e3,
    blocks: [
      { id: 'lw-b1', tier: 'T2', exerciseId: 'ex-power-clean', schemeId: 's-w-321', swaps: [] },
      { id: 'lw-b2', tier: 'T3', exerciseId: 'ex-calf-raise', schemeId: 's-t3-3x15', swaps: [], pairOf: 'lw-b1' },
    ],
  };
  state.sessions.push(lwSess);
  click('[data-act=recheck]');
  check('Repeat last week preview card appears on Check-in', !!q('.repeatcard') && /Last \w+ you did:/.test(q('.repeatcard').textContent) && /Power clean/.test(q('.repeatcard').textContent) && /Wave 3-2-1/.test(q('.repeatcard').textContent));
  click('[data-act=repeatSession][data-id=lw-sess]');
  check('repeating opens Composer with same moves and remapped pairing', !!q('.composer-list')
    && qa('.composer-list .cname').map(x => x.innerText).join() === 'Power clean,Calf raise'
    && qa('.composer-list .crow.paired').length === 1
    && qa('.composer-list .crow')[0].textContent.includes('Wave 3-2-1'));
  state.sessions = state.sessions.filter(x => x !== lwSess);
  // Rebuild fresh mix for the rest of the step.
  click('[data-act=recheck]');
  click('[data-act=mixBuild]');
  // Start workout expands into the logging view; Outline jumps back and Resume returns.
  click('[data-act=startWorkout]');
  const tiers = () => qa('section.block').map(b => b.querySelector('.tier').innerText.trim());
  check('Start workout opens logging blocks', qa('section.block').length >= 5 && !!q('[data-act=editOutline]'));
  click('[data-act=editOutline]');
  check('Outline returns to compact view', !!q('.composer-list'));
  click('[data-act=startWorkout]');
  // A started block stays whole: its sets left to do aren't dropped, and it counts toward the mix.
  const t3 = () => qa('section.block').find(b => /^T3/.test(b.querySelector('.tier').innerText.trim()));
  const started = t3(), name = started.querySelector('[data-act=swapEx]').innerText, sets = started.querySelectorAll('.set:not(.warm)').length;
  click(started.querySelector('.set:not(.warm) [data-act=check]'));
  const t3count = tiers().filter(t => /^T3/.test(t)).length;
  click('[data-act=regen]');
  const still = qa('section.block').find(b => b.querySelector('[data-act=swapEx]').innerText === name);
  check('started block keeps all its sets', !!still && still.querySelectorAll('.set:not(.warm)').length === sets && still.querySelectorAll('.set.done:not(.warm)').length === 1, `${name}: ${still?.querySelectorAll('.set:not(.warm)').length}/${sets}`);
  check('the mix still adds up with a started block', tiers().filter(t => /^T3/.test(t)).length <= t3count, tiers().join(','));
  // Swapping a T3 into a family with a T3 goal counts toward that goal (it used to keep the old exercise's goal).
  const chip = x => x.querySelector('[data-act=swapEx]').innerText.replace(' ▾', '');
  if (!qa('section.block').some(x => chip(x) === 'Dead bug')) {
    // A T3 from a family other than core, so the old exercise's goal can't look right by accident.
    const notCore = new Set(state.exercises.filter(e => e.familyId !== 'fam-core').map(e => e.name));
    const t3b = qa('section.block').filter(x => /^T3/.test(x.querySelector('.tier').innerText.trim()) && !x.querySelector('.set.done')
      && notCore.has(chip(x))).at(-1);
    click(t3b.querySelector('[data-act=swapEx]'));
    click('#sheet [data-act=swapAny]');
    pickEx('ex-dead-bug');
    const db = qa('section.block').find(x => chip(x) === 'Dead bug');
    check('a swapped-in T3 counts toward its own goal', !!db && /Core · \d+\/30 reps|✓ Core goal done/.test(db.innerText), db?.innerText.slice(0, 200));
    // Count it: one set logged, ticked, and the goal is done for today whatever the reps.
    const box = db.querySelector('[data-countgoal]');
    if (box && !box.checked) {
      const goalId = state.sessions.filter(x => x.status === 'open').at(-1).blocks.find(b => b.id === box.dataset.countgoal).slotId;
      click(db.querySelector('[data-act=check]'));
      // (Another core block in the mix may already have met the goal: then there's nothing to tick.)
      const box2 = qa('section.block').find(x => chip(x) === 'Dead bug').querySelector('[data-countgoal]');
      if (box2) {
        box2.checked = true; fire(box2, 'change');
        check('Count it fills the goal for today', L.creditWeek(state).slots.get(goalId).todayMet && qa('section.block').find(x => chip(x) === 'Dead bug').querySelector('[data-countgoal]').checked);
      }
    }
  }
  click('[data-act=recheck]');
  const j2 = q('[data-ci-jumps]');
  if (j2?.checked) { j2.checked = false; j2.dispatchEvent(new Event('change', { bubbles: true })); }
});

step('supersets, real rest, pause and resume, more time', () => {
  check('energy scale: 5 is fresh', /Energy\s*1 wrecked · 5 fresh/i.test(text()), text().slice(0, 300));
  onlyAt('loc-basement');
  click('[data-k=minutes][data-v="60"]'); // long enough for T3 supersets once warm-ups and changeovers count
  click('[data-k=energy][data-v="5"]');
  startSuggested();
  check('suggested T3s are all grouped', qa('section.block').filter(b => /^T3/.test(b.querySelector('.tier').innerText)).every(b => b.classList.contains('paired') || b.classList.contains('haspair')));
  for (const b of qa('[data-act=pairUnlink]')) click(b); // start from no supersets to test the idea row
  const idea = q('[data-act=pairAdd]');
  check('superset idea offered under a main lift', !!idea);
  click(idea);
  const main = () => q('section.block.haspair'), pair = () => q('section.block.paired');
  const nameOf = el => el.querySelector('[data-act=swapEx]').innerText.replace(' ▾', '');
  check('partner shown right under its main lift', !!main() && !!pair() && main().nextElementSibling === pair() && /Superset with/.test(pair().innerText));
  const mainName = nameOf(main()), pairName = nameOf(pair());
  click(main().querySelector('[data-act=check]'));
  const timer = () => q('#timer').innerText;
  check('main lift rest runs, next up is the partner', !q('#timer').hidden && timer().includes(`next: ${pairName} · set 1`), timer());
  const endsAt = state.timer.endsAt;
  click(pair().querySelector('[data-act=check]'));
  check('partner set keeps the main lift countdown', state.timer?.endsAt === endsAt && timer().includes(`next: ${mainName} · set 2`), timer());
  const first = state.sets.find(x => x.blockId === state.timer.blockId && x.done);
  first.loggedAt -= 150000; // as if the set was 2.5 minutes ago
  click(main().querySelectorAll('[data-act=check]')[1]);
  check('real rest shown for the block and the session', /rest 2:\d\d avg/.test(main().innerText) && /rest \d:\d\d avg/.test(q('header.top').innerText), main().innerText.slice(0, 200));
  const blocksBefore = qa('section.block').length;
  click('[data-act=finish]');
  check('finishing with sets left offers pause', /not logged yet/.test(sheet()));
  click('#sheet [data-act=pause]');
  check('paused workout waits on the check-in screen', /Paused at/.test(text()) && !!q('[data-act=resume]'));
  click('[data-act=resume]');
  check('resume brings the same workout back', qa('section.block').length === blocksBefore && !!q('section.block.paired'));
  click('[data-act=addEx]');
  click('[data-act=addExTier][data-t=T3]');
  pickEx('ex-dead-bug');
  check('a T3 added by hand joins a superset', qa('section.block.paired').some(b => /Dead bug/.test(b.innerText)));
  // AMRAP last set on a loaded T1/T2 lift: one tap, the last set is marked, and it sticks to the last set.
  const lift = () => qa('section.block').find(x => x.querySelector('[data-act=amrapToggle]'));
  click(lift().querySelector('[data-act=amrapToggle]'));
  const marked = () => [...lift().querySelectorAll('.set:not(.warm)')].map(x => x.classList.contains('amrap'));
  check('AMRAP marks only the last set', marked().at(-1) === true && marked().filter(Boolean).length === 1, JSON.stringify(marked()));
  click(lift().querySelector('[data-act=addSet]'));
  check('AMRAP moves to the new last set', marked().at(-1) === true && marked().filter(Boolean).length === 1, JSON.stringify(marked()));
  click(lift().querySelector('[data-act=removeSet]'));
  click(lift().querySelector('[data-act=amrapToggle]'));
  check('AMRAP off clears it', !marked().some(Boolean));
  // Remove sits in the exercise's header, not next to − set, and can be undone.
  const ringBlocks = () => qa('section.block').length;
  check('remove is in the header, away from the set buttons', !!q('section.block .bhead [data-act=removeBlock]') && !q('section.block .brow [data-act=removeBlock]'));
  const nBefore = ringBlocks();
  // The Dead bug just added (nothing logged), so removing it takes the whole block out.
  const dead = qa('section.block').find(b => /Dead bug/.test(b.querySelector('[data-act=swapEx]')?.innerText ?? '') && !b.querySelector('.set.done'));
  click(dead.querySelector('[data-act=removeBlock]'));
  check('remove takes it out', ringBlocks() === nBefore - 1);
  const undoBtn = [...document.querySelectorAll('.toast button')].find(x => x.textContent === 'Undo');
  check('with an Undo', !!undoBtn);
  undoBtn?.click();
  check('undo puts it back', ringBlocks() === nBefore && qa('section.block').some(b => /Dead bug/.test(b.innerText)));
  click(qa('section.block')[0].querySelector('[data-act=exHist]'));
  check('history opens from the exercise', /session/i.test(sheet()) && /Full workouts/.test(sheet()), sheet().slice(0, 200));
  click('#sheet [data-act=sheetClose]');
  click('[data-act=addEx]');
  click('[data-act=addExTier][data-t=T3]');
  pickEx('ex-ring-curl');
  check('two T3s added by hand superset each other', /alternate sets|Giant set/.test(qa('.sslabel').map(x => x.innerText).join(' ')), qa('.sslabel').map(x => x.innerText).join(' | '));
  const lead = qa('section.block.haspair').find(b => /^T3/.test(b.querySelector('.tier').innerText));
check('a T3-led group exists', !!lead);
  if (lead) {
    state.timer = null;
    click(lead.querySelector('[data-act=check]'));
    check('mid-round in a T3 superset: no rest yet', !state.timer);
    // One set of every other exercise in the group finishes the round.
    const size = () => { let n = 1, el = qa('section.block.haspair').find(b => /^T3/.test(b.querySelector('.tier').innerText)); while ((el = el.nextElementSibling)?.classList.contains('paired')) n++; return n; };
    for (let i = 1; i < size(); i++) {
      let el = qa('section.block.haspair').find(b => /^T3/.test(b.querySelector('.tier').innerText));
      for (let j = 0; j < i; j++) el = el.nextElementSibling;
      click(el.querySelector('.set:not(.done) [data-act=check]'));
    }
    check('after the round: rest starts', !!state.timer);
  }
  click('[data-act=moreTime]');
  click('[data-act=addTime][data-v="30"]');
  check('more time adds exercises', qa('section.block').length > blocksBefore, `${blocksBefore} -> ${qa('section.block').length}`);
  click('[data-act=finish]');
  click('#sheet [data-act=finishNow]');
  check('done today offers to continue', /Done today · \d+ sets/.test(text()) && !!q('[data-act=sessionContinue]'), text().slice(0, 300));
});

step('video links must be web links', () => {
  for (const e of state.exercises) e.youtube = 'javascript:alert(1)';
  click('[data-act=nav][data-tab=today]');
  startSuggested();
  check('no javascript: link rendered', qa('section.block').length > 0 && !qa('a').some(a => /^javascript:/i.test(a.getAttribute('href') || '')));
  for (const e of state.exercises) e.youtube = '';
  click('[data-act=recheck]');
});

step('mobility: routine session, body-part picks, mobility in a workout, library and routines', () => {
  click('[data-act=nav][data-tab=today]');
  check('check-in no longer lists mobility', !q('[data-act=mobStart]'));
  click('[data-act=nav][data-tab=plans]');
  check('Plans lists your mobility routines', /Day 1: Long & Strong/.test(text()) && qa('[data-act=mobStart]').length === 7 && /McGill Big 3/.test(text()) && /Foot strength/.test(text()) && /Mash & flow/.test(text()));
  click('[data-act=mobStart][data-id=mobr-day1]');
  check('routine session opens with its 4 moves', /Mobility/.test(q('#app h1').innerText) && qa('section.block.mob').length === 4 && /Jefferson curl/.test(text()));
  check('history notes and video link shown', /Week 1: 70 lb/.test(q('#app').textContent) && qa('section.block.mob a').some(a => a.href.startsWith('https://www.youtube.com/results')));
  const jc = qa('section.block.mob').find(b => /Jefferson curl/.test(b.innerText));
  const load = jc.querySelector('[data-f=load]');
  setVal(load, '90');
  setVal(jc.querySelector('[data-f=extra]'), '35+25+25');
  setVal(jc.querySelector('[data-mnote]'), 'left side tight');
  click(qa('section.block.mob').find(b => /Jefferson curl/.test(b.innerText)).querySelector('[data-act=mcheck]'));
  check('logging a set starts its rest', !!state.timer && state.timer.total === 60 && /Jefferson curl · set 2/.test(state.timer.next), JSON.stringify(state.timer));
  click('[data-act=mobPick][data-mode=session]');
  click('[data-act=mobPart][data-v="Lats"]');
  check('picking a body part ticks a suggestion', /☑/.test(sheet()));
  click('[data-act=mobAddPicked]');
  check('added to the session', qa('section.block.mob').length === 5);
  click('[data-act=mobFinish]');
  check('finish saves only what was logged', state.mobility.sessions.at(-1).status === 'done' && state.mobility.sessions.at(-1).items.length === 1
    && state.mobility.sessions.at(-1).items[0].note === 'left side tight');
  click('[data-act=nav][data-tab=plans]');
  check('routine shows when it was last done', /Day 1: Long & Strong\s*4 exercises · today/.test(text()), text().slice(0, 600));
  click('[data-act=nav][data-tab=today]');

  onlyAt('loc-basement');
  startSuggested();
  click('[data-act=mobPick][data-mode=workout]');
  click('[data-act=mobPart][data-v="Hip flexors"]');
  click('[data-act=mobPart][data-v="Adductors"]');
  const picked = (sheet().match(/☑/g) || []).length;
  check('two body parts, two suggestions', picked === 2, String(picked));
  click('[data-act=mobAddPicked]');
  check('mobility shows in the workout', qa('section.block.mob').length === 2 && /Mobility/.test(text()));
  click(qa('section.block.mob')[0].querySelector('[data-act=mcheck]'));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  const w = state.sessions.filter(x => x.mobility?.length).at(-1);
  check('workout with only mobility logged is kept', !!w && w.status === 'done' && w.mobility.length === 1);

  click('[data-act=nav][data-tab=library]');
  click('[data-act=libMode][data-v=mobility]');
  check('library mobility tab lists all 52', qa('[data-act=mobExEdit]').length === 52);
  click('[data-act=mobExNew]');
  q('#me-name').value = '90/90 hip switch';
  click('[data-act=mobExPart][data-v="Glutes"]');
  check('typed name survives picking a body part', q('#me-name').value === '90/90 hip switch');
  click('[data-act=mobExSave]');
  check('new mobility exercise saved', qa('[data-act=mobExEdit]').length === 53 && /90\/90 hip switch/.test(text()));
  click('[data-act=libMode][data-v=strength]');

  click('[data-act=nav][data-tab=plans]');
  check('plans tab lists the mobility routines', /Mobility/.test(text()) && /Day 4: Primal Roots/.test(text()) && !!q('[data-act=mobRoutineEdit]'));
  click('[data-act=mobRoutineNew]');
  setVal(q('#mr-name'), 'Hips before volleyball', 'input');
  click('[data-act=mobPick][data-mode=routine]');
  click('[data-act=mobPart][data-v="Glutes"]');
  click('[data-act=mobAddPicked]');
  click('[data-act=mobRoutineSave]');
  check('new routine saved', state.mobility.routines.some(r => r.name === 'Hips before volleyball' && r.items.length >= 1));
  click('[data-act=nav][data-tab=week]');
  check('week tab shows mobility and body parts covered', /Mobility\s*2 sessions · /.test(text()), text().slice(-400));
});

step('library rows stay short, edit sheet has the region and explosive controls', () => {
  click('[data-act=nav][data-tab=library]');
  check('library rows show gear, not a list of tags', /barbell/.test(text()) && !/Load × reps · /.test(text()));
  click('[data-act=libEdit][data-id=ex-broad-jump]');
  check('region select is lower', q('#ee-region').value === 'lower');
  check('explosive ticked', q('#ee-expl').checked);
  q('#ee-region').value = 'full'; q('#ee-expl').checked = false;
  click('[data-act=exSave]');
  click('[data-act=libEdit][data-id=ex-broad-jump]');
  check('edits saved', q('#ee-region').value === 'full' && !q('#ee-expl').checked);
  click('[data-act=sheetClose]');
});

step('quick-add guesses region and explosive from the name', () => {
  click('[data-act=quickAdd]');
  const n = q('#qa-name'); setVal(n, 'Hang snatch', 'input');
  check('region guessed whole body', q('input[name=qa-region]:checked')?.value === 'full');
  check('explosive guessed', q('#qa-expl').checked);
  setVal(n, 'Seated broad jump 2', 'input');
  check('region re-guessed lower', q('input[name=qa-region]:checked')?.value === 'lower');
  click('input[name=qa-region][value=upper]');
  setVal(n, 'Seated broad jump 3', 'input');
  check('touched region is kept', q('input[name=qa-region]:checked')?.value === 'upper');
  click('[data-act=qaSave]');
  check('exercise saved', /Seated broad jump 3/.test(text()) || qa('.toast').length > 0);
});

step('technique goal and per-goal reps', () => {
  click('[data-act=nav][data-tab=week]');
  click('[data-act=goalNew]');
  click('[data-act=goalSet][data-k=tier][data-v=TECH]');
  check('technique tier offered', /Technique/.test(sheet()));
  setVal(q('#g-reps'), '10', 'input');
  click('[data-act=goalSet][data-k=priority][data-v="2"]');
  check('typed reps survive a sheet refresh', q('#g-reps').value === '10');
  click('[data-act=goalSave]');
  check('technique goal listed', qa('.slotrow').some(r => /TECH/.test(r.innerText)));
  const jumpsGoal = qa('.slotrow').find(r => /Jumps/.test(r.innerText));
  check('seeded jumps goal present', !!jumpsGoal);
  click(jumpsGoal);
  check('jumps goal shows its own reps', q('#g-reps').value === '12', q('#g-reps')?.value);
  click('[data-act=sheetClose]');
});

step('settings pages render, tier doses include technique', () => {
  click('[data-act=nav][data-tab=more]');
  for (const p of ['you', 'timer', 'locations', 'tiers', 'schemes', 'data']) {
    click(`[data-act=setPage][data-p=${p}]`);
    if (!q('.pagetitle')) check(`settings page ${p}`, false, 'no title');
    if (p === 'tiers') check('tier page lists technique', /technique/i.test(text()) && /Target load from/i.test(text()));
    if (p === 'schemes') check('scheme page lists technique schemes', qa('.menurow').length > 10);
    click('[data-act=setPage][data-p=""]');
  }
  check('all settings pages opened', true);
});

step('archiving hides an exercise until you ask for it', () => {
  click('[data-act=nav][data-tab=library]');
  click('[data-act=libEdit][data-id=ex-air-squat]');
  q('#ee-arch').checked = true;
  click('[data-act=exSave]');
  check('archived exercise hidden', !/Air squat/.test(text()));
  click('[data-act=libArchived]');
  check('shown on request, marked archived', /Air squat/.test(text()) && /archived/.test(text()));
  click('[data-act=libArchived]');
});

step('warm-ups are optional, only for T1/T2, and never fill the working sets', () => {
  click('[data-act=nav][data-tab=today]');
  if (!q('[data-act=addEx]')) { onlyAt('loc-basement'); startSuggested(); }
  click('[data-act=addEx]');
  click('[data-act=addExTier][data-t=T2]');
  pickEx('ex-deficit-rdl');
  const blk = () => qa('section.block').find(b => /Deficit Romanian deadlift/.test(b.innerText));
  check('no warm-ups until asked', !blk().querySelector('.set.warm'));
  const work = () => state.sets.filter(x => x.blockId === blk().querySelector('[data-act=addWarm]').dataset.b && !x.warmup);
  setVal(blk().querySelector('.set:not(.warm) input[data-f=load]'), '200');
  click(blk().querySelector('[data-act=addWarm]'));
  click(blk().querySelector('[data-act=addWarm]'));
  const rows = blk().querySelectorAll('.set.warm');
  check('two warm-up rows, before the working sets', rows.length === 2 && blk().querySelector('.sets').firstElementChild.classList.contains('warm'));
  check('warm-up fields start empty, suggestions as placeholders', rows[0].querySelector('[data-f=load]').value === '' && rows[0].querySelector('[data-f=load]').placeholder === '80' && rows[1].querySelector('[data-f=reps]').placeholder === '3',
    `${rows[0].querySelector('[data-f=load]').placeholder} ${rows[1].querySelector('[data-f=reps]').placeholder}`);
  const loads = work().map(x => x.load).join();
  state.timer = null;
  setVal(rows[0].querySelector('[data-f=load]'), '95');
  setVal(rows[0].querySelector('[data-f=reps]'), '5');
  click(blk().querySelector('.set.warm [data-act=check]'));
  check('logging a warm-up leaves the working sets alone', work().map(x => x.load).join() === loads && work().every(x => !x.done), `${loads} -> ${work().map(x => x.load).join()}`);
  check('no rest after a warm-up', !state.timer);
  const credit = L.creditWeek(state);
  check('warm-ups count toward nothing', !state.sets.some(x => x.warmup && credit.assign.get(x.id)));
  check('and never set a max', L.estimatedMax(state, 'ex-deficit-rdl') == null);
  click(blk().querySelector('[data-act=tierEdit]'));
  click('[data-act=tierPick][data-t=T3]');
  check('T3 has no warm-up button, unlogged warm-ups go', !blk().querySelector('[data-act=addWarm]') && blk().querySelectorAll('.set.warm').length === 1);
  click(blk().querySelector('[data-act=removeBlock]'));
});

step('focused workouts from check-in and when a suggestion is thin', () => {
  click('[data-act=nav][data-tab=today]');
  if (q('[data-act=finish]')) { click('[data-act=finish]'); if (q('[data-act=finishNow]')) click('[data-act=finishNow]'); }
  check('focus buttons on check-in', qa('[data-act=focus]').length === 4);
  onlyAt('loc-basement');
  click('[data-k=minutes][data-v="60"]');
  click('[data-act=focus][data-r=lower][data-x="1"]');
  click('[data-act=startWorkout]');
  check('focused lower + explosive workout', /Lower body \+ explosive/i.test(q('header.top .sub')?.innerText) && qa('section.block').length >= 4, text().slice(0, 300));
  check('explains how it was built', /How this was built/.test(text()));
  click('[data-act=recheck]');
  // Short on goals: an incline-only goal list leaves most of the hour empty.
  const saved = state.slots;
  state.slots = state.slots.filter(x => x.familyId === 'fam-incline');
  click('[data-k=minutes][data-v="60"]');
  click('[data-k=lean][data-v=lower]');
  check('lean picked', q('[data-k=lean][data-v=lower]').classList.contains('on'));
  check('focused workouts for the lean come first', q('[data-act=focus]').dataset.r === 'lower' && qa('[data-act=focus].lean').every(b => b.dataset.r === 'lower') && qa('[data-act=focus].lean').length === 2);
  startSuggested();
  check('thin suggestion offers a focused workout', !!q('.focusoffer [data-act=focus]'), text().slice(0, 300));
  check('the offer leads with the lean too', q('.focusoffer [data-act=focus]').dataset.r === 'lower' && q('.focusoffer [data-act=focus]').classList.contains('lean'));
  check('and fills the hour from the library anyway', qa('section.block').length >= 5 && Number(/est (\d+)/.exec(text())?.[1]) >= 50 && /lower lean/.test(text()), text().slice(0, 300));
  check('says how the rest was filled', qa('details.why').some(d => /rest is from your library, leaning lower-body/.test(d.textContent)));
  click('.focusoffer [data-act=focus][data-r=upper]');
  check('replaced with an upper workout', /Upper body/i.test(q('header.top .sub')?.innerText) && qa('section.block').length >= 4 && !q('.focusoffer'));
  click('[data-act=moreTime]');
  click('[data-act=addTime][data-v="15"]');
  check('+ Time adds accessories to a focused workout', qa('section.block').length >= 5);
  state.slots = saved;
  click('[data-act=recheck]');
  click('[data-k=lean][data-v=either]');
});

step('Air Alert 2: optional, started from Plans, one day per finished session', () => {
  click('[data-act=nav][data-tab=today]');
  if (q('[data-act=finish]')) { click('[data-act=finish]'); if (q('[data-act=finishNow]')) click('[data-act=finishNow]'); }
  check('not on check-in', !q('[data-act=progOpen][data-id=aa2]'));
  click('[data-act=nav][data-tab=plans]');
  check('offered under Plans, not started', !!q('[data-act=progOpen][data-id=aa2]') && !q('[data-act=progSession]'));
  click('[data-act=progOpen][data-id=aa2]');
  check('program page with the 12-week chart', /Air Alert 2/.test(text()) && qa('.progchart tbody tr').length === 12 && /1×1200/.test(text()));
  setVal(q('[data-vert="aa2|1"]'), '24');
  check('a vertical can be logged before starting', state.programs.aa2?.verticals?.[0]?.value === 24);
  click('[data-act=progStart][data-id=aa2]');
  check('week 1 is highlighted', q('.progchart tr.cur th')?.textContent === '1');
  click('[data-act=progSession][data-id=aa2]');
  check('session with the week 1 dose', /Jump program/.test(text()) && /week 1, day 1/.test(text()) && qa('section.block.mob').length === 5 && /2 × 25/.test(text()), text().slice(0, 300));
  check('rows prefilled with the reps', q('section.block.mob input[data-f=reps]')?.value === '25');
  click(q('section.block.mob [data-act=mcheck]'));
  click('[data-act=mobFinish]');
  check('finishing moves to day 2', state.programs.aa2.week === 1 && state.programs.aa2.day === 2, JSON.stringify(state.programs.aa2));
  check('check-in shows done today', /Done today/.test(text()), text().slice(0, 500));
  click('[data-act=nav][data-tab=plans]');
  check('the Plans card shows the next day', /week 1\/12, day 2\/5/.test(text()) && /Done today ✓/.test(text()), text().slice(0, 500));
  click('[data-act=nav][data-tab=week]');
  check('week tab shows program days, not as mobility', /Air Alert 2/.test(text()) && /1\/5 days/.test(text()));
  click('[data-act=histOpen]');
  check('history lists it', /Air Alert 2 · week 1, day 1/.test(text()) && /Leap ups/.test(text()));
  click('[data-act=nav][data-tab=plans]');
  click('[data-act=progOpen][data-id=aa2]');
  setVal(q('[data-progweek=aa2]'), '6');
  check('jump to a week', state.programs.aa2.week === 6 && state.programs.aa2.day === 1);
  click('[data-act=progStop][data-id=aa2]');
  click('[data-act=confirmYes]');
  check('stop keeps verticals', !!state.programs.aa2.stopped && state.programs.aa2.verticals.length === 1);
  click('[data-act=nav][data-tab=today]');
});

step('hold timer logs a timed set and starts the rest', () => {
  click('[data-act=nav][data-tab=today]');
  if (!q('[data-act=addEx]')) { onlyAt('loc-basement'); startSuggested(); }
  click('[data-act=addEx]');
  pickEx('ex-sorensen');
  // Do it on its own: an added T3 can join a superset, and then the rest waits for the end of the round.
  const ses = state.sessions.at(-1), sor = ses.blocks.find(b => b.exerciseId === 'ex-sorensen');
  for (const b of ses.blocks.filter(x => x === sor ? x.pairOf : x.pairOf === sor.id)) click(`[data-act=pairUnlink][data-b="${b.id}"]`);
  check('the hold is on its own', !sor.pairOf && !ses.blocks.some(x => x.pairOf === sor.id));
  const block = qa('section.block').find(b => /Sorensen hold/.test(b.querySelector('.bhead')?.innerText ?? ''));
  check('timed set has a start button', !!block?.querySelector('[data-act=workStart]'));
  const setId = block.querySelector('[data-act=workStart]').dataset.id;
  click(block.querySelector('[data-act=workStart]'));
  check('timer counts you in', /Get ready · Sorensen hold/.test(q('#timer').innerText), q('#timer').innerText);
  check('set row shows it is running', !!qa('section.block').find(b => /Sorensen hold/.test(b.querySelector('.bhead')?.innerText ?? ''))?.querySelector('.go.on'));
  const st = state.sets.find(x => x.id === setId);
  check('starts from 30s with no history', st.time === 30, String(st.time));
  state.timer.startedAt -= 7000; // 5s get-ready + 2s into the hold
  document.dispatchEvent(new Event('visibilitychange')); // runs a timer tick
  check('then the hold', /Go · Sorensen hold/.test(q('#timer').innerText), q('#timer').innerText);
  click('[data-act=workLog]');
  check('log now records the time held', st.done && st.time === 2, `${st.done} ${st.time}`);
  check('rest starts after the hold', state.timer && state.timer.kind !== 'work' && /Rest/.test(q('#timer').innerText));
  const next = state.sets.find(x => x.blockId === st.blockId && !x.done);
  check('the next set starts from that time', next?.time === 2, String(next?.time));
  click(qa('section.block').find(b => /Sorensen hold/.test(b.querySelector('.bhead')?.innerText ?? '')).querySelector('[data-act=workStart]'));
  state.timer.startedAt -= 60000;
  state.timer.endsAt -= 60000;
  document.dispatchEvent(new Event('visibilitychange'));
  check('running out logs the full hold', next.done && next.time === 2, `${next.done} ${next.time}`);
});

step('per-side mobility hold runs each side', () => {
  click('[data-act=mobPick][data-mode=workout]');
  click('[data-act=mobPart][data-v="Hip flexors"]');
  for (const b of qa('#sheet [data-act=mobTick]')) if (b.classList.contains('on')) click(b);
  click('#sheet [data-act=mobTick][data-id=mob-couch-stretch]');
  click('[data-act=mobAddPicked]');
  const go = q('[data-act=mworkStart]');
  check('mobility hold has a start button', !!go);
  click(go);
  check('per-side hold counts you in', /Get ready · Active couch stretch/.test(q('#timer').innerText), q('#timer').innerText);
  state.timer.startedAt -= 5000 + 45000 + 1000;
  document.dispatchEvent(new Event('visibilitychange'));
  check('switches sides', /Switch sides/.test(q('#timer').innerText), q('#timer').innerText);
  state.timer.startedAt -= 5000;
  document.dispatchEvent(new Event('visibilitychange'));
  check('then the right side', /Right side/.test(q('#timer').innerText), q('#timer').innerText);
  click('[data-act=workCancel]');
  check('cancel logs nothing', !q('#timer').innerText.trim() || !/Right side/.test(q('#timer').innerText));
  const couch = state.sessions.find(s => s.status === 'open')?.mobility?.find(it => it.exerciseId === 'mob-couch-stretch');
  check('mobility set not logged', couch && !couch.sets.some(x => x.done));
  click('[data-act=finish]');
  if (q('[data-act=finishNow]')) click('[data-act=finishNow]');
});

step('history lists logged workouts and searches by exercise', () => {
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  check('history page', /History/.test(text()) && qa('.card.hist').length > 0, text().slice(0, 300));
  check('timed sets shown with their times', /Sorensen hold/.test(text()) && /2s \(×2\)/.test(text()), text().slice(0, 600));
  const search = q('#histq');
  setVal(search, 'sorensen', 'input');
  check('search keeps matching sessions and exercises', /session with “sorensen”/.test(text()) && qa('.histex').every(r => /Sorensen/.test(r.innerText)), text().slice(0, 400));
  check('search box keeps focus', document.activeElement?.id === 'histq');
  setVal(q('#histq'), 'zzz', 'input');
  check('no matches message', /No sessions match/.test(text()));
  click('[data-act=histClose]');
  check('back to the week', /This week/.test(text()));
  click('[data-act=nav][data-tab=library]');
  click('[data-act=libEdit][data-id=ex-sorensen]');
  click('#sheet [data-act=exHist]');
  check('an exercise\'s history lists its sessions', /Sorensen hold/.test(sheet()) && /session/i.test(sheet()), sheet().slice(0, 200));
  click('#sheet [data-act=histOpen]');
  check('history from an exercise opens filtered', q('#histq')?.value === 'Sorensen hold' && !q('#sheet:not([hidden])'));
  click('[data-act=nav][data-tab=week]');
  check('leaving and coming back shows the week', /This week/.test(text()) && !q('#histq'));
});

step('deficit RDL goal on the week', () => {
  check('T2 deficit RDL goal listed', qa('.slotrow').some(r => /T2/.test(r.innerText) && /Deficit Romanian deadlift/.test(r.innerText)));
});

step('suggested goals need history first', () => {
  click('[data-act=nav][data-tab=week]');
  click('[data-act=gsOpen]');
  check('explains there is not enough history', /Not enough history yet/.test(text()));
  click('[data-act=gsCancel]');
});

step('FitNotes import screen is reachable', () => {
  click('[data-act=nav][data-tab=more]');
  click('[data-act=setPage][data-p=data]');
  check('import row on the data page', /Import from FitNotes/.test(text()));
  click('[data-act=setPage][data-p=fitnotes]');
  check('pick screen has bodyweight and file picker', !!q('[data-fnfile]') && !!q('#fn-bw'));
});

// With ?fitnotes=<url of a backup>, run the whole import through the screens, then undo it.
const fixture = new URLSearchParams(location.search).get('fitnotes');
const waitFor = async (cond, ms = 60000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 200));
  }
};
if (fixture) {
  try {
    q('#fn-bw').value = '235';
    const buf = await (await fetch(fixture)).arrayBuffer();
    const input = q('[data-fnfile]');
    const dt = new DataTransfer();
    dt.items.add(new File([buf], 'FitNotes_Backup.fitnotes'));
    input.files = dt.files;
    fire(input, 'change');
    await waitFor(() => !!q('[data-act=fnImport]') || !!q('.banner.bad'));
    check('review screen', !!q('[data-act=fnImport]'), text().slice(0, 300));
    check('review lists the active exercises', qa('.fnrow').length >= 30, String(qa('.fnrow').length));
    click(qa('[data-act=fnToggle]')[0]);
    check('a row opens with its controls', !!q('.fnedit select[data-k=target]'));
    out.push(['INFO', `review: ${qa('.fnrow').slice(0, 12).map(r => r.querySelector('.menurow').innerText.replace(/\n+/g, ' / ')).join(' || ')}`]);
    click('[data-act=fnImport]');
    await waitFor(() => /Estimated maxes/.test(text()), 20000);
    check('summary screen', /Imported/.test(text()));
    out.push(['INFO', `summary: ${q('#app').innerText.replace(/\n+/g, ' | ').slice(0, 1400)}`]);
    click('[data-act=gsOpen]');
    check('goal suggestions from the imported history', /Suggested goals/.test(text()) && qa('.gsline').length >= 5, String(qa('.gsline').length));
    out.push(['INFO', `goals: ${qa('.gsline').map(r => r.innerText.replace(/\n+/g, ' / ')).join(' || ')}`]);
    click(qa('[data-act=gsToggle]')[0]);
    const quota = () => q('.fnedit .stepper span')?.textContent;
    const q0 = quota();
    click('.fnedit [data-act=gsStep][data-d="1"]');
    check('a goal can be changed before applying', Number(quota()) === Number(q0) + 1, `${q0} -> ${quota()}`);
    click('[data-act=gsApply][data-mode=replace]');
    check('goals replaced', /Goals updated/.test(text()) && /Clean variations/.test(text()) && !/Incline press/.test(text()));
    click('[data-act=gsUndo]');
    check('undo brings the old goals back', /Incline press/.test(text()) && !/Goals updated/.test(text()));
    click('[data-act=nav][data-tab=library]');
    check('imported exercises in the Library', /Block Power Clean/.test(text()));
    click('[data-act=nav][data-tab=more]');
    click('[data-act=setPage][data-p=data]');
    click('[data-act=fnUndo]');
    click('[data-act=confirmYes]');
    click('[data-act=nav][data-tab=library]');
    check('undo takes the import back out', !/Block Power Clean/.test(text()));
  } catch (e) {
    check('FitNotes import flow', false, e.message);
  }
}

check('no uncaught errors', errors.length === 0, errors.join(' | '));
wipe();


step('set up again: locations, week, lifts, maxes, review, save and undo', () => {
  click('[data-act=nav][data-tab=more]');
  click('[data-act=setupAgain]');
  check('starts at about you', /About you/.test(text()));
  click('[data-act=obSet][data-k=unit][data-v=lb]');
  setVal(q('[data-ob=bodyweight]'), '210');
  click('[data-act=obNext]');
  check('locations', /Where you train/.test(text()) && qa('[data-act=obEq]').length > 5);
  click('[data-act=obLocAdd]');
  setVal(q('[data-ob="loc.2.name"]'), 'Hotel');
  click('[data-act=obEq][data-i="2"][data-eq=dumbbells]');
  click('[data-act=obNext]');
  setVal(q('[data-ob="week.workouts"]'), '5'); setVal(q('[data-ob="week.minutes"]'), '60');
  click('[data-act=obNext]');
  check('heavy lifts prefilled from current goals', /Heavy lifts/.test(text()) && qa('[data-act=obToggle][data-k=t1].on').length === 2);
  click('[data-act=obToggle][data-k=t1][data-id=gs-bench-press]');
  check('a third heavy lift', qa('[data-act=obToggle][data-k=t1].on').length === 3);
  // Adding your own lift right from the step picks it.
  click('[data-act=quickAdd][data-from=ob]');
  q('#qa-name').value = 'Pin press';
  for (const eq of ['barbell', 'rack']) q(`input[name="qa-eq"][value="${eq}"]`).checked = true;
  click('[data-act=qaSave]');
  const pin = state.exercises.find(e => e.name === 'Pin press');
  check('an exercise added in setup is picked on that step', !!pin && pin.role === 'main' && !!q(`[data-act=obToggle][data-k=t1][data-id="${pin.id}"].on`), text().slice(0, 300));
  click(`[data-act=obToggle][data-k=t1][data-id="${pin.id}"]`); // and can be turned off like any other
  click('[data-act=obNext]');
  check('support step offers power work', /Support work/.test(text()) && !!q('[data-act=obToggle][data-k=power]'));
  click('[data-act=obNext]');
  click('[data-act=obToggle][data-k=pump][data-id=fam-calves]');
  click('[data-act=obNext]');
  check('maxes for the picked lifts', !!q('[data-ob="max.ex-back-squat"]'));
  setVal(q('[data-ob="max.ex-back-squat"]'), '350');
  click('[data-act=obNext]');
  check('review shows goals and the budget', /Your weekly goals/.test(text()) && /minutes a week|more than the/.test(text()) && qa('.slotrow').length > 5, text().slice(0, 400));
  const before = JSON.stringify(state.slots);
  click('[data-act=obFinish]');
  check('saved: goals, week, location, max', state.slots.some(sl => sl.exerciseId === 'gs-bench-press' && sl.tier === 'T1') && state.settings.week.workouts === 5
    && state.locations.some(l => l.name === 'Hotel' && l.equipment.includes('dumbbells')) && state.exercises.find(e => e.id === 'ex-back-squat').testedMax?.load === 350 && state.settings.bodyweight === 210);
  check('history untouched and back on Today', state.sets.length > 0 && /Undo/.test(text()));
  click('[data-act=setupUndo]');
  const now = store.state; // undo swaps in the saved copy as a new object
  check('undo restores the old goals', JSON.stringify(now.slots) === before && !now.locations.some(l => l.name === 'Hotel') && !/Undo/.test(text()));
});

step('editing a past workout from History', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  const edits = qa('[data-act=histEdit]');
  check('finished workouts offer Edit', edits.length > 0);
  const id = edits[0].dataset.id;
  const sess = () => st().sessions.find(x => x.id === id);
  const mine = () => st().sets.filter(x => x.sessionId === id && x.done);
  click(edits[0]);
  check('the editor opens with date, place and the exercises', /Edit workout/.test(text()) && !!q('#hist-date') && qa('.histedit').length > 0, text().slice(0, 200));
  // How long: typed in for a workout logged after the fact, shown in History; empty goes back to first set to last.
  setVal(q('#hist-dur'), '52');
  check('How long is saved on the workout', sess().durationMin === 52);
  click('[data-act=histEditDone]');
  check('and History shows it', new RegExp(`took 52 min|· 52 min`).test(text()), text().slice(0, 300));
  click(qa('[data-act=histEdit]').find(b => b.dataset.id === id));
  setVal(q('#hist-dur'), '');
  check('clearing it goes back to the logged times', sess().durationMin === undefined);
  // A value: type it and it is saved.
  const reps = q('.histedit [data-f=reps]') ?? q('.histedit [data-f=time]');
  const sid = reps.dataset.set;
  setVal(reps, '11');
  check('editing a number saves it', Number(st().sets.find(x => x.id === sid)[reps.dataset.f]) === 11);
  // A set: add, then delete and undo.
  const n0 = mine().length;
  click(q('.histedit [data-act=histAddSet]'));
  check('+ set adds one, copied from the last', mine().length === n0 + 1);
  click(qa('.histedit [data-act=histDelSet]').at(-1));
  check('deleting a set removes it', mine().length === n0);
  const undo = [...document.querySelectorAll('.toast button')].filter(x => x.textContent === 'Undo').at(-1);
  undo.click();
  check('Undo puts it back', mine().length === n0 + 1);
  click(qa('.histedit [data-act=histDelSet]').at(-1));
  // A tier change moves the whole exercise.
  const sel = q('.histedit select[data-hgtier]');
  const before = sel.value, other = before === 'T3' ? 'T2' : 'T3';
  setVal(sel, other);
  check('changing the tier changes its sets', mine().some(x => x.tier === other) && qa('.histedit select[data-hgtier]').some(x => x.value === other));
  // Another exercise, from the whole library.
  click('[data-act=histAddEx]');
  check('adding offers body parts and search', /Add an exercise/.test(sheet()) && qa('#sheet [data-act=addExPart]').length >= 5 && !!q('#sheetq'));
  const groups0 = qa('.histedit').length;
  pickEx('ex-dead-bug');
  check('the new exercise has a set to fill in', qa('.histedit').length === groups0 + 1 && mine().some(x => x.exerciseId === 'ex-dead-bug'));
  // Another day (keeping the time of day).
  const t0 = sess().firstSetAt ?? sess().checkinAt;
  const d = new Date(t0 - 3 * 864e5);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  setVal(q('#hist-date'), iso);
  check('moving the date shifts the workout by whole days', Math.abs((t0 - (sess().firstSetAt ?? sess().checkinAt)) - 3 * 864e5) < 3700e3 && sess().day === iso, `${sess().day} ${iso}`);
  const future = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const keep = sess().firstSetAt ?? sess().checkinAt;
  setVal(q('#hist-date'), future);
  check('a day that hasn\'t happened is refused', (sess().firstSetAt ?? sess().checkinAt) === keep);
  // Remove an exercise, then the whole workout; both undo.
  const g0 = qa('.histedit').length;
  click(q('.histedit [data-act=histDelGroup]'));
  check('removing an exercise takes its sets', qa('.histedit').length === g0 - 1);
  [...document.querySelectorAll('.toast button')].filter(x => x.textContent === 'Undo').at(-1).click();
  check('and Undo brings it back', qa('.histedit').length === g0);
  const total = mine().length;
  click('[data-act=histDeleteWorkout]');
  click('#sheet [data-act=confirmYes]');
  check('deleting the workout removes it and returns to History', !sess() && /History/.test(text()) && !q('#hist-date'));
  [...document.querySelectorAll('.toast button')].filter(x => x.textContent === 'Undo').at(-1).click();
  check('Undo restores the workout and its sets', !!sess() && mine().length === total);
  click('[data-act=nav][data-tab=today]');
});

step('taste: Learn from my swaps, Forget, favorites, Never suggest, and your usual swap', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=you]');
  check('Settings has Learn from my swaps and a way to forget', /Learn from my swaps/.test(text()) && !!q('[data-act=tasteForget]'), text().slice(0, 300));
  const sw = q('input[data-bind="settings.learnTaste"]');
  check('learning is off by default', !sw.checked && st().settings.learnTaste !== true);
  sw.checked = true; fire(sw, 'change');
  check('the switch turns it on', st().settings.learnTaste === true);
  sw.checked = false; fire(sw, 'change');
  check('the switch turns it off', st().settings.learnTaste === false);
  sw.checked = true; fire(sw, 'change');
  click('[data-act=tasteForget]');
  check('Forget asks first', /Forget what it learned/.test(sheet()));
  click('#sheet [data-act=confirmYes]');
  check('and starts fresh from now', st().settings.tasteSince > Date.now() - 5000);
  st().settings.tasteSince = null;
  // The exercise editor.
  click('[data-act=nav][data-tab=library]');
  click('[data-act=libEdit][data-id=ex-leg-ext]');
  check('the editor has In suggestions', !!q('#ee-pref') && /Never suggest/.test(sheet()));
  setVal(q('#ee-pref'), 'never');
  click('#sheet [data-act=exSave]');
  check('Never suggest is saved on the exercise', st().exercises.find(e => e.id === 'ex-leg-ext').pref === 'never');
  click('[data-act=libEdit][data-id=ex-leg-ext]'); setVal(q('#ee-pref'), ''); click('#sheet [data-act=exSave]');
  check('and Normal clears it', !st().exercises.find(e => e.id === 'ex-leg-ext').pref);
  // The swap sheet: your usual first, and Never suggest the one you're swapping away from.
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  const block = sess.blocks.find(b => b.tier === 'T3') ?? sess.blocks.at(-1);
  const cur = st().exercises.find(e => e.id === block.exerciseId);
  const alts = L.alternatives(st(), cur, st().locations.find(l => l.id === sess.locationId));
  check('the block has other family members to swap to', alts.length >= 2, cur.name);
  const usual = alts.at(-1); // not the closest one, so "your usual first" is visible
  for (let i = 0; i < 2; i++) block.swaps.push({ type: 'exercise', from: cur.id, to: usual.id, reason: null, at: Date.now() - 1000 });
  store.save();
  click(`[data-act=swapEx][data-b="${block.id}"]`);
  const first = q('#sheet [data-act=pickEx]');
  check('your usual replacement is listed first, marked', first?.dataset.id === usual.id && /your usual/.test(first.innerText), first?.innerText);
  click(`#sheet [data-act=tastePref][data-id="${cur.id}"]`);
  check('Never suggest the exercise you are swapping away from', st().exercises.find(e => e.id === cur.id).pref === 'never');
  check('and the sheet offers to undo it', new RegExp(`Suggest ${cur.name.replace(/[()+.]/g, '.')} again`).test(sheet()));
  click(`#sheet [data-act=tastePref][data-id="${cur.id}"]`);
  check('tapping again clears it', !st().exercises.find(e => e.id === cur.id).pref);
  click('#sheet [data-act=sheetClose]');
  // Removing an unlogged suggested exercise leaves a vote against it.
  const victim = sess.blocks.find(b => !(b.swaps || []).length && !st().sets.some(x => x.blockId === b.id && x.done));
  click(`[data-act=removeBlock][data-b="${victim.id}"]`);
  const rec = (sess.removed ?? []).at(-1);
  check('a removal is recorded as a suggested one', rec?.exerciseId === victim.exerciseId && rec.wasSuggested === true, JSON.stringify(sess.removed));
  [...document.querySelectorAll('.toast button')].filter(x => x.textContent === 'Undo').at(-1).click();
  check('and Undo takes the vote back too', !(sess.removed ?? []).some(r => r.exerciseId === victim.exerciseId));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
});

step('pace: History shows planned and actual minutes; Settings shows the learned changeover; estimates say your pace', () => {
  const st = () => store.state;
  const M = 6e4, added = [];
  for (const d of [3, 4, 5]) {
    const sid = `pace-${d}`, start = Date.now() - d * 864e5;
    const blocks = [['ex-front-squat', 'T1', 's-t1-5x3', 5], ['ex-db-curl', 'T3', 's-t3-3x15', 3], ['ex-db-oh-tri', 'T3', 's-t3-3x15', 3]]
      .map(([exerciseId, tier, schemeId, n], i) => ({ id: `${sid}-b${i}`, tier, exerciseId, schemeId, swaps: [], n }));
    let t = start;
    for (const b of blocks) {
      for (let k = 0; k < b.n; k++) { st().sets.push({ id: `${b.id}-${k}`, sessionId: sid, blockId: b.id, exerciseId: b.exerciseId, tier: b.tier, reps: 5, load: 100, done: true, loggedAt: t }); t += 3 * M; }
      t += 4 * M; // the last set's 3 minutes, then 4 to the next exercise (T3s: no warm-up)
      delete b.n;
    }
    st().sessions.push({ id: sid, day: L.dayKey(start), status: 'done', source: 'suggested', locationId: 'loc-basement', minutes: 45, checkinAt: start - 600e3, firstSetAt: start, blocks, fatigue: 2, intent: 'auto' });
    added.push(sid);
  }
  store.save();
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  check('a finished workout shows how long it took', /· 38 min/.test(text()), text().slice(0, 500));
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=you]');
  check('Settings shows the learned changeover', /Basement[\s\S]*4\.0 min changeover/.test(text()), text().slice(text().indexOf('Pace'), text().indexOf('Pace') + 300));
  const sw = q('input[data-bind="settings.learnPace"]');
  check('Use my pace is on by default', sw?.checked && st().settings.learnPace !== false);
  sw.checked = false; fire(sw, 'change');
  check('the switch turns it off', st().settings.learnPace === false && L.changeoverAt(st(), 'loc-basement') === 2);
  sw.checked = true; fire(sw, 'change');
  check('and back on', L.changeoverAt(st(), 'loc-basement') === 4);
  click('[data-act=paceReset]');
  check('Reset asks first', /Reset your pace/.test(sheet()));
  click('#sheet [data-act=sheetClose]');
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  const paced = st().sessions.filter(x => x.status === 'open').at(-1);
  check('the session estimate uses your pace', /est \d+/.test(text()) && !!L.pacedBlocks(st(), paced.blocks, paced.locationId ?? null), text().slice(0, 300));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  st().sessions = st().sessions.filter(x => !added.includes(x.id));
  st().sets = st().sets.filter(x => !added.includes(x.sessionId));
  store.save();
});

step('weekly review: the Last week card, Review, Accept, Undo, Copy', () => {
  const st = () => store.state;
  const lastWeek = L.weekBounds(st(), L.weekBounds(st()).start - 864e5).start;
  const sid = 'review-last-week', at = lastWeek + 864e5 + 12 * 3600e3;
  const arms = L.familyMembers(st(), 'fam-arms')[0].id;
  st().sessions.push({ id: sid, day: L.dayKey(at), status: 'done', source: 'suggested', locationId: 'loc-basement', minutes: 45, checkinAt: at - 6e5, firstSetAt: at, blocks: [] });
  for (let i = 0; i < 3; i++) st().sets.push({ id: `${sid}-${i}`, sessionId: sid, blockId: null, exerciseId: arms, tier: 'T3', reps: 15, done: true, loggedAt: at + i * 6e4 });
  const dip = st().slots.find(sl => sl.familyId === 'fam-dip' && sl.tier === 'T2') ?? (st().slots.push({ id: 'sl-review-dip', familyId: 'fam-dip', tier: 'T2', quota: 1, priority: 2 }), st().slots.at(-1));
  // A goal naming an exercise whose gear is nowhere: the weighted-dip case.
  st().exercises.push({ ...st().exercises.find(e => e.id === 'ex-wdip'), id: 'ex-review-nogear', name: 'Moon dip', equipment: ['moon-rig'] });
  dip.exerciseId = 'ex-review-nogear';
  st().reviews = [];
  store.save();
  click('[data-act=nav][data-tab=week]');
  check('a new week shows the Last week card', !!q('.review-due') && /Last week/.test(q('.review-due').innerText) && /goal sessions/.test(q('.review-due').innerText), text().slice(0, 300));
  check('and Review this week is always there', !!q('[data-act=reviewOpen][data-w="' + L.weekBounds(st()).start + '"]'));
  click('.review-due [data-act=reviewOpen]');
  check('the review lists goals with done and why', /Week of/.test(text()) && /Goals/.test(text()) && /No location has the gear for it/.test(text()), text().slice(0, 600));
  const before = JSON.stringify(st().slots);
  const accept = q('[data-act=reviewAccept][data-id^="gear:"]');
  check('the weighted-dip goal has a Can’t be done fix to accept', !!accept && /no location has the gear/.test(accept.closest('.proposal').innerText), text().slice(-800));
  click(accept);
  check('Accept changes the goal', JSON.stringify(st().slots) !== before && st().slots.find(sl => sl.id === dip.id)?.exerciseId !== 'ex-review-nogear');
  check('and marks it accepted', /accepted/.test(text()));
  click('[data-act=reviewUndo]');
  check('Undo restores the goals exactly', JSON.stringify(st().slots) === before);
  check('and the proposal is open again', !!q('[data-act=reviewAccept][data-id^="gear:"]'));
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); // no clipboard: the sheet to copy from
  click('[data-act=reviewCopy]');
  delete navigator.clipboard;
  check('Copy review gives the text to copy', /Goals:/.test(q('#review-text')?.value ?? '') && /Goal sessions: \d+ of \d+/.test(q('#review-text').value), q('#review-text')?.value);
  if (q('#sheet:not([hidden])')) click('#sheet [data-act=sheetClose]');
  click('[data-act=reviewClose]');
  check('once reviewed, the Last week card is gone', !q('.review-due'));
  // A skipped proposal stays skipped; Dismiss hides an unreviewed week's card.
  st().reviews = []; store.save();
  click('[data-act=nav][data-tab=week]');
  click('.review-due [data-act=reviewDismiss]');
  check('Dismiss hides the card', !q('.review-due'));
  st().sessions = st().sessions.filter(x => x.id !== sid);
  st().sets = st().sets.filter(x => x.sessionId !== sid);
  delete dip.exerciseId;
  st().exercises = st().exercises.filter(e => e.id !== 'ex-review-nogear');
  st().reviews = [];
  store.save();
  click('[data-act=nav][data-tab=today]');
});

step('check-in at several locations', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  click('[data-act=ciLoc][data-v=loc-office]');
  check('both locations are on', qa('[data-act=ciLoc].on').length === 2);
  click('[data-act=ciLoc][data-v=loc-basement]'); click('[data-act=ciLoc][data-v=loc-office]');
  check('the last one stays on', qa('[data-act=ciLoc].on').length === 1 && q('[data-act=ciLoc].on').dataset.v === 'loc-office');
  click('[data-act=ciLoc][data-v=loc-basement]');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('the workout keeps both, the first picked as the main one', JSON.stringify(sess.locationIds) === '["loc-office","loc-basement"]' && sess.locationId === 'loc-office');
  check('the header names both', /Office \+ Basement/.test(text()), text().slice(0, 200));
  const away = sess.blocks.map(b => st().exercises.find(e => e.id === b.exerciseId)).find(e => L.elsewhere(e, L.placeOf(st(), sess)));
  check('an exercise only one place has says where', !away || /at Basement/.test(text()));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  onlyAt('loc-basement');
});

step('skip a category today: nothing from it is suggested', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  const fam = st().slots.find(sl => sl.quota > 0 && sl.tier === 'T3')?.familyId;
  check('check-in offers Skip today with your goal categories', !!q('[data-skip]') && !!q(`[data-act=ciSkip][data-v="${fam}"]`));
  click(`[data-act=ciSkip][data-v="${fam}"]`);
  check('tapping one skips it', q(`[data-act=ciSkip][data-v="${fam}"]`).classList.contains('on') && /Skip today: /.test(q('[data-skip] summary').innerText));
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('no block from it', !sess.blocks.some(b => st().exercises.find(e => e.id === b.exerciseId)?.familyId === fam));
  check('the header says what is skipped', /Skipping /.test(q('header.top').innerText));
  click('[data-act=moreTime]');
  if (q('#sheet [data-act=moreTimeGo]')) click('#sheet [data-act=moreTimeGo]');
  check('+ Time keeps skipping it', !sess.blocks.some(b => st().exercises.find(e => e.id === b.exerciseId)?.familyId === fam));
  if (q('#sheet:not([hidden])')) click('#sheet [data-act=sheetClose]');
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  click(`[data-act=ciSkip][data-v="${fam}"]`);
  check('tap again to un-skip', !(store.state && q(`[data-act=ciSkip][data-v="${fam}"]`).classList.contains('on')));
});

step('conditioning: Add conditioning, an EMOM on the bike, the EMOM clock', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  const box = q('input[data-ci-cond]');
  check('check-in has Add conditioning, off by default', !!box && !box.checked);
  box.checked = true; fire(box, 'change');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  const b = sess.blocks.find(x => x.tier === 'COND');
  check('the workout has one conditioning block, last', !!b && sess.blocks.filter(x => x.tier === 'COND').length === 1 && [...document.querySelectorAll('section.block .tier')].at(-1)?.textContent.startsWith('COND'));
  const card = [...document.querySelectorAll('section.block')].find(x => x.querySelector(`[data-b="${b.id}"]`));
  check('in calories, every minute', /cal/.test(card.innerText) && /every \d:\d\d/.test(card.innerText) && /EMOM/.test(card.innerText), card.innerText.slice(0, 300));
  const sc = st().schemes.find(x => x.id === b.schemeId);
  click(card.querySelector('[data-act=emomStart]'));
  check('Start EMOM runs the clock to round 2', Math.abs(st().timer.endsAt - Date.now() - sc.emom * 1000) < 2000 && /round 2/.test(st().timer.next));
  const card2 = [...document.querySelectorAll('section.block')].find(x => x.querySelector(`[data-b="${b.id}"]`));
  click(card2.querySelector('[data-act=check]'));
  check('logging round 1 keeps the clock: the rest ends when round 2 starts', Math.abs(st().timer.endsAt - (b.emomStart + sc.emom * 1000)) < 1500, `${st().timer.endsAt - b.emomStart}`);
  if (sc.ramp) check('a ladder adds a calorie each round', st().sets.filter(x => x.blockId === b.id).map(x => x.reps).join() === Array.from({ length: sc.sets }, (_, i) => sc.reps + i * sc.ramp).join());
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  const box2 = q('input[data-ci-cond]'); box2.checked = false; fire(box2, 'change');
  st().timer = null;
});

step('conditioning supersets: the bike is the superset idea for the first T1 and T2', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  click('[data-k=minutes][data-v="90"]');
  const box = q('input[data-ci-condpair]');
  check('check-in has Conditioning supersets, off by default', !!box && !box.checked);
  box.checked = true; fire(box, 'change');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  const ideaFor = b => [...document.querySelectorAll('.pairidea')].find(x => x.querySelector(`[data-act=pairAdd][data-b="${b.id}"]`));
  const t1 = sess.blocks.find(b => b.tier === 'T1'), t2s = sess.blocks.filter(b => b.tier === 'T2' && !sess.blocks.some(x => x.pairOf === b.id));
  check('the workout has a T1 and a T2', !!t1 && t2s.length > 0, sess.blocks.map(b => b.tier).join());
  check('the first T1 gets the bike', /Assault bike/.test(ideaFor(t1)?.innerText ?? '') && /8 cal each rest/.test(ideaFor(t1).innerText), ideaFor(t1)?.innerText);
  const order = [...document.querySelectorAll('[data-act=pairAdd]')].map(x => x.dataset.b);
  const firstT2 = sess.blocks.filter(b => b.tier === 'T2').sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).find(b => ideaFor(b));
  check('the first T2 gets the bike', firstT2 && /Assault bike/.test(ideaFor(firstT2).innerText));
  const later = sess.blocks.filter(b => b.tier === 'T2' && b !== firstT2 && ideaFor(b));
  check('later T2s get the usual ideas', later.every(b => !/Assault bike/.test(ideaFor(b).innerText)));
  click(ideaFor(t1).querySelector('[data-act=pairAdd]'));
  const nb = sess.blocks.find(b => b.pairOf === t1.id);
  const sets = st().sets.filter(x => x.blockId === nb?.id);
  check('+ Add pairs a bike round with each T1 set', nb?.tier === 'COND' && nb.exerciseId === 'ex-assault-bike'
    && sets.length === st().schemes.find(x => x.id === t1.schemeId).sets && sets.every(x => x.reps === 8), JSON.stringify(nb));
  check('shown as a superset in the rest', /Superset with/.test(text()));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  const box2 = q('input[data-ci-condpair]'); box2.checked = false; fire(box2, 'change');
  click('[data-k=minutes][data-v="45"]');
});

step('the bike added by hand is conditioning, during a workout and in History', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  click('[data-act=addEx]');
  check('the add sheet starts at T3', q('#sheet [data-act=addExTier].on')?.dataset.t === 'T3');
  pickEx('ex-assault-bike');
  const b = sess.blocks.find(x => x.exerciseId === 'ex-assault-bike');
  check('added as COND, toward the conditioning goal', b?.tier === 'COND' && !!b.slotId && st().slots.find(sl => sl.id === b.slotId)?.tier === 'COND', JSON.stringify(b));
  for (const x of st().sets.filter(y => y.blockId === b.id)) { x.done = true; x.loggedAt = Date.now(); }
  store.save();
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  // In History: add the bike to that workout.
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  click(qa('[data-act=histEdit]').find(x => x.dataset.id === sess.id));
  click('[data-act=histAddEx]');
  pickEx('ex-assault-bike');
  const added = sess.blocks.filter(x => x.exerciseId === 'ex-assault-bike').at(-1);
  check('History adds it as COND too', added?.tier === 'COND' && st().sets.filter(x => x.blockId === added.id).every(x => x.tier === 'COND'));
  click('[data-act=histEditDone]');
  click('[data-act=nav][data-tab=today]');
});

step('continue a finished workout, from History or the check-in screen', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  const b = sess.blocks.find(x => x.tier !== 'JUMP');
  const sets = () => st().sets.filter(x => x.blockId === b.id && !x.warmup);
  const planned = sets().length;
  click(qa('section.block [data-act=check]').find(x => sets().some(y => y.id === x.dataset.id)));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  check('finishing keeps only what was logged', sess.status === 'done' && sets().length === 1);
  check('the check-in screen offers to continue it', !!q(`[data-act=sessionContinue][data-id="${sess.id}"]`));
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  const btn = q(`[data-act=sessionContinue][data-id="${sess.id}"]`);
  check('History has Continue on a finished workout', !!btn);
  click(btn);
  check('it opens again on Today, with its unlogged sets back', sess.status === 'open' && st().sessions.filter(x => x.status === 'open').length === 1
    && sets().length === planned && sets().filter(x => x.done).length === 1 && /Today/.test(q('#app h1')?.innerText ?? ''), `${sets().length}/${planned}`);
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  // One from an earlier day asks first, then carries on today.
  sess.day = L.dayKey(Date.now() - 864e5); store.save(); // as if it was yesterday's
  const old = sess;
  {
    click('[data-act=nav][data-tab=week]');
    click('[data-act=histOpen]');
    click(q(`[data-act=sessionContinue][data-id="${old.id}"]`));
    check('an earlier day asks first', /Continue this workout today/.test(sheet()) && old.status === 'done');
    click('#sheet [data-act=confirmYes]');
    check('and then it is open today', old.status === 'open' && old.day === L.dayKey());
    click('[data-act=finish]');
    if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  }
});

step('sets added in History, then Continue: asks whether they were done, and merges them into the workout', () => {
  const st = () => store.state;
  const run = answer => {
    click('[data-act=nav][data-tab=today]');
    onlyAt('loc-basement');
    startSuggested();
    const sess = st().sessions.filter(x => x.status === 'open').at(-1);
    const [first, later] = sess.blocks.filter(b => b.tier !== 'JUMP' && b.tier !== 'COND');
    // This morning: only the first exercise.
    for (const x of st().sets.filter(y => y.blockId === first.id && !y.warmup)) { x.done = true; x.loggedAt = Date.now() - 4 * 3600e3; }
    sess.firstSetAt = Date.now() - 4 * 3600e3;
    store.save();
    click('[data-act=finish]');
    if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
    // Then in History: add the later exercise (as planned), with three sets.
    click('[data-act=nav][data-tab=week]');
    click('[data-act=histOpen]');
    click(qa('[data-act=histEdit]').find(x => x.dataset.id === sess.id));
    click('[data-act=histAddEx]');
    click(`#sheet [data-act=addExTier][data-t="${later.tier}"]`);
    pickEx(later.exerciseId);
    for (let i = 0; i < 2; i++) click(qa('.histedit [data-act=histAddSet]').at(-1));
    const added = () => st().sets.filter(x => x.sessionId === sess.id && x.exerciseId === later.exerciseId && x.tier === later.tier);
    check(`(${answer}) History logged 3 sets as done`, added().filter(x => x.done).length === 3);
    click('[data-act=histEditDone]');
    click(q(`[data-act=sessionContinue][data-id="${sess.id}"]`));
    check(`(${answer}) continuing asks about them`, /added in History/.test(text()) && !!q('[data-act=laterDone]') && !!q('[data-act=laterPlanned]'), text().slice(0, 400));
    const blocksOf = () => sess.blocks.filter(b => b.exerciseId === later.exerciseId && b.tier === later.tier);
    const sc = st().schemes.find(x => x.id === later.schemeId);
    click(answer === 'done' ? '[data-act=laterDone]' : '[data-act=laterPlanned]');
    const doneNow = added().filter(x => x.done).length;
    check(`(${answer}) one block for the exercise, no missing-scheme card`, blocksOf().length === 1 && !/Missing exercise or scheme/.test(text()) && !/added in History/.test(text()));
    if (answer === 'done') check('(done) they stay logged, and the block has no more than its scheme left to do', doneNow === 3 && added().filter(x => !x.done).length === Math.max(0, sc.sets - 3));
    else check('(planned) nothing counts until you log it, and the block has its sets to do', doneNow === 0 && added().length === sc.sets, `${doneNow} done of ${added().length}`);
    click('[data-act=finish]');
    if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  };
  run('planned');
  run('done');
});

step('a PR shows a trophy on the set and says what it beat', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  const b = sess.blocks.find(x => st().exercises.find(e => e.id === x.exerciseId)?.metric === 'load_reps' && !st().exercises.find(e => e.id === x.exerciseId)?.bodyweight);
  const ex = st().exercises.find(e => e.id === b.exerciseId);
  // The best so far at 225: 6 reps, and nothing heavier.
  st().sets = st().sets.filter(x => !(x.exerciseId === ex.id && x.done && x.sessionId !== sess.id));
  st().sets.push({ id: 'pr-before', sessionId: 'pr-old', blockId: 'pr-old', exerciseId: ex.id, tier: b.tier, load: 225, reps: 6, done: true, loggedAt: Date.now() - 2 * 864e5 });
  store.save();
  const set = st().sets.find(x => x.blockId === b.id && !x.warmup && !x.done);
  setVal(q(`[data-set="${set.id}"][data-f=load]`), '225');
  setVal(q(`[data-set="${set.id}"][data-f=reps]`), '8');
  click(`[data-act=check][data-id="${set.id}"]`);
  const row = q(`[data-act=check][data-id="${set.id}"]`).closest('.set');
  check('the set gets a trophy', !!row.querySelector('.prtag'), row.outerHTML.slice(0, 300));
  check('and a toast says it: 8 at 225, best was 6', [...document.querySelectorAll('.toast')].some(x => /🏆 Rep PR: 8 at 225 lb \(best was 6\)/.test(x.textContent)));
  check('the record is kept on the set', set.pr === 'reps' && /8 at 225/.test(set.prText));
  click(`[data-act=check][data-id="${set.id}"]`);
  check('un-logging takes it away', !set.pr && !q(`[data-act=check][data-id="${set.id}"]`).closest('.set').querySelector('.prtag'));
  click(`[data-act=check][data-id="${set.id}"]`);
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  check('History shows the trophy with the record', [...document.querySelectorAll('.histex')].some(x => /🏆/.test(x.innerText) && /Rep PR: 8 at 225/.test(x.innerText)));
  click('[data-act=nav][data-tab=today]');
  st().sets = st().sets.filter(x => x.id !== 'pr-before');
  store.save();
});

step('the Timer tab: Tabata 2 × 6 on the bike, run, logged, counted toward conditioning', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=timer]');
  check('the Timer tab shows the presets', /Timer/.test(q('#app h1').innerText) && !!q('[data-act=ivPreset]'));
  click(qa('[data-act=ivPreset]').find(b => /Tabata 2 × 6/.test(b.innerText)));
  check('the preset fills in: 0:20 on, 0:10 off, 2 rounds, 6 sets, 1:00 between', q('#iv-work').value === '0:20' && q('#iv-rest').value === '0:10' && q('#iv-rounds').value === '2' && q('#iv-sets').value === '6' && q('#iv-setRest').value === '1:00');
  check('an exercise for each set, the bike to start', qa('[data-ivex]').length === 6 && q('[data-ivex="0"]').value === 'ex-assault-bike');
  setVal(q('#iv-rounds'), '3'); setVal(q('#iv-rounds'), '2');
  click('[data-act=ivStart]');
  check('it runs: Get ready, then work', !!st().intervalRun && /get ready/i.test(q('#iv-run').innerText) && !!q('#nav button.live[data-tab=timer]'));
  click('[data-act=ivPause]');
  check('pause', !!st().intervalRun.pausedAt && !!q('[data-act=ivResume]'));
  click('[data-act=ivResume]');
  click('[data-act=ivSkip]');
  check('skip goes to round 1', /work/i.test(q('#iv-run').innerText) && /round 1 of 2 · set 1 of 6/.test(q('#iv-run').innerText), q('#iv-run').innerText);
  // Fast-forward to the end.
  st().intervalRun.startedAt -= 10 * 60e3; store.save();
});
await new Promise(r => setTimeout(r, 500)); // the timer ticks every quarter second
step('the Timer tab: the log screen after the run', () => {
  const st = () => store.state;
  {
    check('done: the log screen, 2 rounds in each of 6 sets', /Log it/.test(text()) && qa('[data-ivtotal]').length === 6 && /Log 12 rounds/.test(text()), text().slice(0, 300));
    const before = L.creditWeek(st()).slots.get('sl-cond-bike')?.filled ?? 0;
    [15, 15, 14, 14, 14, 14].forEach((c, i) => setVal(q(`[data-ivtotal="${i + 1}"]`), String(c)));
    click('[data-act=ivLog]');
    const sess = st().sessions.find(x => x.source === 'interval' && x.blocks.length === 6);
    const sets = st().sets.filter(x => x.sessionId === sess?.id);
    check('logged as a workout: 12 conditioning rounds, the calories spread over them', !!sess && sets.length === 12 && sets.every(x => x.tier === 'COND' && x.done) && sets.reduce((t, x) => t + x.reps, 0) === 86, JSON.stringify(sets.map(x => x.reps)));
    check('it counts toward the conditioning goal', (L.creditWeek(st()).slots.get('sl-cond-bike')?.filled ?? 0) >= Math.min(before + 1, st().slots.find(x => x.id === 'sl-cond-bike')?.quota ?? 1));
    check('and shows in History', (click('[data-act=nav][data-tab=week]'), click('[data-act=histOpen]'), /Assault bike/.test(text())));
    st().sessions = st().sessions.filter(x => x.id !== sess.id); st().sets = st().sets.filter(x => x.sessionId !== sess.id);
    store.save();
    click('[data-act=nav][data-tab=today]');
  }
});

step('the THP-style jump plan in Plans: start a day, see its notes, sets count as usual', () => {
  const st = () => store.state;
  THP.addThpPlan(st()); store.save();
  click('[data-act=nav][data-tab=plans]');
  check('Plans shows the THP-style jump plan with its four days', /THP-style jump plan/.test(text()) && qa('.plangroup').length === 4 && /High day A/.test(text()) && /Jump day/.test(text()));
  check('and the daily isos routine', /THP daily isos/.test(text()));
  click('.plangroup [data-act=startPlan][data-id=plan-thp-high-a]');
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('Start opens it on Today with its notes', sess?.planId === 'plan-thp-high-a' && /Today/.test(q('#app h1').innerText) && /pause doubles/.test(q('.plannote')?.textContent ?? ''));
  check('with its exercises: power clean, broad jumps, back squat, hip thrust', ['ex-power-clean', 'ex-broad-jump', 'ex-back-squat', 'ex-hip-thrust'].every(id => sess.blocks.some(b => b.exerciseId === id)));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  st().plans = st().plans.filter(p => !p.group); store.save();
  click('[data-act=nav][data-tab=today]');
});

step('the morning check: energy and pain, then no jumps on a sore morning', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  check('the morning check shows on Today', /Morning check/.test(text()) && !!q('[data-act=mornSave]'), text().slice(0, 300));
  click('[data-act=mornPart][data-p="Knee"]');
  check('the left big toe is tracked from the start (foot strength)', st().morning.parts.includes('Left big toe'));
  check('tracking a part adds its 0-10 row', st().morning.parts.includes('Knee') && qa('[data-act=mornSet][data-m=pain][data-p="Knee"]').length === 11);
  click('[data-act=mornSet][data-m=energy][data-v="4"]');
  click('[data-act=mornSet][data-m=pain][data-p="Knee"][data-v="6"]');
  click('[data-act=mornSave]');
  const e = st().morning.log[0];
  check('saved for today', e?.energy === 4 && e.pain.Knee === 6 && e.day === L.dayKey());
  check('one line, with what it changes', /Morning · Energy 4 · Knee 6/.test(text()) && /No jumps today/.test(text()), text().slice(0, 300));
  check('and the check-in energy follows it', q('[data-act=ci][data-k=energy][data-v="4"]')?.classList.contains('on'));
  onlyAt('loc-basement');
  const jumps = q('[data-ci-jumps]'); if (!jumps.checked) { jumps.checked = true; fire(jumps, 'change'); }
  startSuggested();
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('a suggestion with jumps on has none', !sess.blocks.some(b => b.tier === 'JUMP'));
  check('says why, with the holds in the workout', /No jumps today \(Knee/.test(text()) && (sess.mobility || []).some(it => it.exerciseId === 'mob-spanish-squat-hold'), text().slice(0, 500));
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  const j2 = q('[data-ci-jumps]'); if (j2?.checked) { j2.checked = false; fire(j2, 'change'); }
  click('[data-act=mornEdit]');
  click('[data-act=mornSet][data-m=pain][data-p="Knee"][data-v="1"]');
  click('[data-act=mornSave]');
  check('editing it clears the warning', st().morning.log[0].pain.Knee === 1 && !/no jumps today/.test(text()));
});

step('library: select many, move them to a new category or archive them, with Undo', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=library]');
  check('the lunges have their own category', /Lunges & single-leg/.test(text()) && L.byId(st().exercises, 'ex-bss').familyId === 'fam-lunge');
  click('[data-act=libSelect]');
  check('Select mode: ticks instead of edit buttons, and a bar', qa('[data-act=libTick]').length > 10 && !q('[data-act=catNew]') && /0 selected/.test(text()));
  const card = qa('.card').find(c => /Lunges & single-leg/.test(c.textContent));
  const ticks = [...card.querySelectorAll('[data-act=libTick]')].slice(0, 2).map(b => b.dataset.id);
  for (const id of ticks) click(`[data-act=libTick][data-id="${id}"]`);
  check('ticking counts them', /2 selected/.test(text()));
  click('[data-act=libBulkMove]');
  q('#bulk-new').value = 'Test moves';
  click('#sheet [data-act=libBulkTo][data-id=__new]');
  const nf = st().families.find(f => f.name === 'Test moves');
  check('moved into the new category', !!nf && ticks.every(id => L.byId(st().exercises, id).familyId === nf.id) && /Moved 2 to Test moves/.test(document.body.textContent));
  click(qa('.toast button.link').at(-1));
  check('Undo puts them back, and the new category goes', ticks.every(id => L.byId(st().exercises, id).familyId === 'fam-lunge') && !st().families.some(f => f.name === 'Test moves'));
  click('[data-act=libSelect]');
  click(`[data-act=libTick][data-id="${ticks[0]}"]`);
  click('[data-act=libBulkArchive]');
  check('archive many', L.byId(st().exercises, ticks[0]).archived === true);
  click(qa('.toast button.link').at(-1));
  check('and Undo', !L.byId(st().exercises, ticks[0]).archived);
  for (const t of qa('.toast')) t.remove();
  click('[data-act=nav][data-tab=today]');
});

step('foot strength: the desk part, then the rest, left and right apart, control, the week, and the toe', () => {
  const st = () => store.state;
  const DESKS = ['foot-toe-yoga', 'foot-toe-abduction', 'foot-short-foot', 'foot-toe-press'];
  click('[data-act=nav][data-tab=today]');
  if (q('[data-act=recheck]')) click('[data-act=recheck]');
  const entry = st().morning.log.find(e => e.day === L.dayKey());
  const was = entry?.energy;
  if (entry) { entry.energy = 2; click('[data-act=nav][data-tab=today]'); }
  check('low energy: foot strength notes low energy day', /low energy day/.test(q('[data-footopen] summary')?.textContent ?? ''), `${!!entry} ${q('[data-footopen] summary')?.textContent ?? ''}`);
  if (entry) { entry.energy = was; click('[data-act=nav][data-tab=today]'); }
  check('the check-in has foot strength: this week, Start, the desk part', /Foot strength/.test(text()) && /0\/5 this week/.test(text()) && !!q('[data-act=footStart][data-v=next]') && !!q('[data-act=footStart][data-v=desk]'));
  click('[data-act=footStart][data-v=desk]');
  const m = st().mobility.sessions.filter(x => x.status === 'open').at(-1);
  check('the desk part: toe yoga, abduction, short foot, the press', m?.items.map(it => it.exerciseId).join() === 'foot-toe-yoga,foot-toe-abduction,foot-short-foot,foot-toe-press', m?.items.map(it => it.exerciseId).join());
  check('left and right rows, labelled, with an optional extra left set', qa('.block.mob .set .n.side.L').length >= 4 && /Big toe up/.test(text()) && qa('.block.mob .set.optional').length === 4);
  check('levels to pick, and a control rating', !!q('select[data-mlevel]') && qa('[data-act=mControl]').length === 20);
  const sel = q('select[data-mlevel]'); sel.value = '1'; fire(sel, 'change');
  check('a level is kept on the item', m.items[0].level === 1);
  click(q('[data-act=mControl][data-v="4"]'));
  for (const b of qa('.block.mob .set:not(.optional):not(.done) [data-act=mcheck]')) click(q(`[data-act=mcheck][data-s="${b.dataset.s}"]`));
  check('every row ticked, the extra left sets left alone', m.items.every(it => it.sets.every(x => x.done || x.optional)) && m.items[0].control === 4);
  st().timer = null;
  click('[data-act=mobFinish]');
  check('finishing drops the unticked extra sets', st().mobility.sessions.includes(m) && m.items.every(it => it.sets.every(x => x.done)));
  check('the check-in offers the rest', /Finish it \(\d left\)/.test(q('[data-footopen]')?.textContent ?? ''), q('[data-footopen]')?.textContent?.slice(0, 300) ?? '');
  click('[data-act=footStart][data-v=next]');
  const m2 = st().mobility.sessions.filter(x => x.status === 'open').at(-1);
  check('the rest: big toe mobility, balance (and the calf raise unless calf work today)', m2.items[0].exerciseId === 'foot-toe-mobility' && m2.items.some(it => it.exerciseId === 'foot-balance') && !m2.items.some(it => DESKS.includes(it.exerciseId)), m2.items.map(it => it.exerciseId).join());
  for (const b of qa('.block.mob .set:not(.optional):not(.done) [data-act=mcheck]')) click(q(`[data-act=mcheck][data-s="${b.dataset.s}"]`));
  st().timer = null;
  click('[data-act=mobFinish]');
  check('done in two chunks: the day counts', /1\/5 this week · done today ✓/.test(text()) && /Again/.test(q('[data-act=footStart][data-v=next]')?.textContent ?? ''), text().slice(0, 500));
  click('[data-act=nav][data-tab=week]');
  check('the Week tab counts it', /Foot strength/.test(text()) && /1\/5 days/.test(text()));
  click('[data-act=footProgress]');
  check('progress: each exercise, its level and control', /Toe yoga/.test(q('#sheet')?.textContent ?? '') && /Unassisted/.test(q('#sheet')?.textContent ?? '') && /control 4/.test(q('#sheet')?.textContent ?? ''), q('#sheet')?.textContent.slice(0, 400));
  click('#sheet [data-act=sheetClose]');
  // The toe over 3/10 two mornings running.
  const yday = L.dayKey(Date.now() - 864e5), today = L.dayKey();
  const saved = structuredClone(st().morning.log);
  const mk = (day, v) => { let e = st().morning.log.find(x => x.day === day); if (!e) { e = { id: `mc-${day}`, day, at: Date.now(), energy: null, pain: {} }; st().morning.log.push(e); } e.pain['Left big toe'] = v; };
  mk(today, 5); mk(yday, 4);
  click('[data-act=nav][data-tab=today]');
  check('a warning when the toe is over 3/10 two mornings running', /Left big toe over 3\/10 two mornings running \(5, 4\)/.test(text()), text().slice(0, 300));
  st().morning.log = saved;
  // Leave no foot sessions behind for the steps after.
  st().mobility.sessions = st().mobility.sessions.filter(x => x !== m && x !== m2);
  store.save();
  click('[data-act=nav][data-tab=today]');
});

const Usage = await import('./usage.js');
step('usage: screens and taps recorded on the phone, a sheet backed out of, Settings → Usage, the summary, and off', () => {
  click('[data-act=nav][data-tab=heart]');
  click('[data-act=nav][data-tab=week]');
  click('[data-act=nav][data-tab=today]');
  click('[data-act=footProgress]'); click('#sheet [data-act=sheetClose]');
  const sum = Usage.summarize(Usage.get(), 1);
  check('screens and taps are recorded', ['heart', 'week', 'today:checkin'].every(n => sum.screens.some(x => x.name === n)) && sum.actions.some(x => x.name === 'footProgress'), JSON.stringify(sum.screens.map(x => x.name)));
  check('a sheet closed without doing anything counts as backed out of', sum.backedOut.some(x => x.name === 'footProgress'));
  Usage.flush();
  check('kept apart from the training data', !JSON.stringify(store.state).includes('today:checkin') && !!localStorage.getItem(`${globalThis.AFP_STORAGE_KEY}.usage`));
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=usage]');
  check('Settings → Usage: days, time, screens, most used, backed out of, never used', /days used/.test(text()) && /today:checkin/.test(text()) && /footProgress/.test(text()) && /Opened, then closed/i.test(text()) && /Never used: \d+ screens, \d+ actions/.test(text()), text().slice(0, 600));
  click('[data-act=usageDays][data-v="7"]');
  const realClip = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } });
  click('[data-act=usageCopy]');
  delete navigator.clipboard; void realClip;
  const sw = q('input[data-bind="settings.trackUsage"]'); sw.checked = false; fire(sw, 'change');
  const before = JSON.stringify(Usage.get());
  click('[data-act=nav][data-tab=library]'); click('[data-act=nav][data-tab=more]');
  check('switched off: nothing more is recorded', JSON.stringify(Usage.get()) === before && store.state.settings.trackUsage === false);
  sw.checked = true; fire(q('input[data-bind="settings.trackUsage"]') ?? sw, 'change');
  store.state.settings.trackUsage = true; store.save();
  click('[data-act=nav][data-tab=today]');
});
try {
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=usage]');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } });
  click('[data-act=usageCopy]');
  await new Promise(r => setTimeout(r, 50));
  check('Copy summary: when the clipboard is blocked, a sheet to copy it from', /App usage, last 7 days: used on 1 day,/.test(q('#sheet textarea')?.value ?? '') && /Copy usage/.test(q('#sheet')?.textContent ?? ''), q('#sheet')?.textContent.slice(0, 200));
  delete navigator.clipboard;
  click('#sheet [data-act=sheetClose]');
  click('[data-act=nav][data-tab=today]');
} catch (e) { out.push(['FAIL', `usage copy — ${e.message}`]); }

step('jumps: an optional height, and a record for the best', () => {
  const st = () => store.state;
  onlyAt('loc-basement');
  const jumps = q('[data-ci-jumps]'); if (!jumps.checked) { jumps.checked = true; fire(jumps, 'change'); }
  startSuggested();
  const b = st().sessions.filter(x => x.status === 'open').at(-1)?.blocks.find(x => x.tier === 'JUMP');
  check('a jump block has a height or distance field', !!b && !!q('[data-f=jump]'), text().slice(0, 300));
  if (b) {
    st().sets.push({ id: 'old-jump', sessionId: 'old', blockId: 'old', exerciseId: b.exerciseId, tier: b.tier, reps: 3, jump: 90, done: true, loggedAt: Date.now() - 864e5 * 3 });
    const field = q('[data-f=jump]');
    setVal(field, '95');
    click(`[data-act=check][data-id="${field.dataset.set}"]`);
    check('a new best jump gets a trophy', L.byId(st().sets, field.dataset.set)?.pr === 'jump' && !!q('.prtag'));
    st().sets = st().sets.filter(x => x.id !== 'old-jump');
  }
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  const j2 = q('[data-ci-jumps]'); if (j2?.checked) { j2.checked = false; fire(j2, 'change'); }
});

step('program blocks: set up THP as a block, run a program day, see it in Week, end it with a report', () => {
  const st = () => store.state;
  THP.addThpPlan(st()); store.save();
  click('[data-act=nav][data-tab=plans]');
  click('[data-act=blockSetup]');
  check('setup prefilled from the plans', /Run THP-style jump plan/.test(text()) && q('[data-bsched="1"]').value === 'plan-thp-high-a' && q('[data-bsched="2"]').value === 'plan-thp-general' && q('[data-act=bOwnHalf][data-v=lower]').classList.contains('on') && q('[data-act=bOwnTier][data-v=JUMP]').classList.contains('on'), text().slice(0, 400));
  check('it lists the goals that will pause', /Pauses T1 /.test(text()), text().slice(-300));
  // Today gets a session, whatever day the test runs.
  const wd = new Date().getDay();
  setVal(q(`[data-bsched="${wd}"]`), 'plan-thp-high-a');
  click('[data-act=bStart][data-v=today]');
  click('[data-act=blockGo]');
  check('the block runs', !!st().block && /Running as a block · week 1 of 4/.test(text()), text().slice(0, 300));
  click('[data-act=nav][data-tab=today]');
  check('Today offers the program session', /THP-style jump plan · Week 1\/4/.test(text()) && !!q('[data-act=blockStart]'), text().slice(0, 400));
  click('[data-act=blockStart]');
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('it opens with its banner, the plan, and T3s for the time left', sess?.blockRun === st().block.id && /Week 1 of 4/.test(q('.banner.program')?.innerText ?? '') && sess.planItems.length > 0
    && sess.blocks.slice(0, sess.planItems.length).every((b, i) => b.exerciseId === sess.planItems[i].exerciseId || sess.blocks.some(x => x.exerciseId === sess.planItems[i].exerciseId)), text().slice(0, 300));
  check('extras are T3s only', sess.blocks.filter(b => !sess.planItems.some(i => i.exerciseId === b.exerciseId)).every(b => b.tier === 'T3'));
  for (const x of st().sets.filter(y => y.sessionId === sess.id)) { x.done = true; x.loggedAt = Date.now(); }
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  check('after it, a day off the program', /done today/.test(q('.card.program')?.innerText ?? ''), text().slice(0, 300));
  click('[data-act=nav][data-tab=week]');
  check('Week shows the block and its paused goals', /Week 1\/4 · 1\/\d sessions/.test(text()) && /paused for THP-style jump plan/.test(text()), text().slice(0, 500));
  click('[data-act=nav][data-tab=plans]');
  click('[data-act=blockEnd]');
  click('#sheet [data-act=confirmYes]');
  check('ending it shows the report on Today', !st().block && /THP-style jump plan: done \(ended early\)/.test(text()) && /As written/.test(text()), text().slice(0, 400));
  click('[data-act=blockSeen]');
  check('Back to my goals puts it away', !/: done \(ended early\)/.test(text()) && st().blocks[0].reportSeen === true);
  st().plans = st().plans.filter(p => !p.group); st().blocks = []; store.save();
});

step('History → Progress: tiles, charts, a readout on tap, and tables', () => {
  const st = () => store.state;
  for (let d = 0; d < 3; d++) st().sets.push({ id: `pg${d}`, sessionId: `pgs${d}`, blockId: 'pgb', exerciseId: 'ex-back-squat', tier: 'T1', load: 200 + 10 * d, reps: 3, done: true, loggedAt: Date.now() - (6 - 2 * d) * 864e5 });
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  click('[data-act=histMode][data-v=progress]');
  check('Progress shows the tiles and every chart', /Workouts \/ week/.test(text()) && /Estimated 1-rep max/.test(text()) && /Volume per workout/.test(text()) && /Reps per workout/.test(text()) && /Energy by day/.test(text()) && /by tier/.test(text()) && /Weekly goals hit/.test(text()), text().slice(0, 400));
  check('the e1RM chart draws a line for the lift', !!q('svg[data-chart=e1rm] path') && q('[data-proglift]')?.value === 'ex-back-squat');
  const svg = q('svg[data-chart=e1rm]'), r = svg.getBoundingClientRect();
  svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.right - 2, clientY: r.top + r.height / 2 }));
  const tip = svg.parentElement.querySelector('.charttip');
  check('a tap shows the nearest point', !tip.hidden && /lb/.test(tip.textContent) && /best set 220 × 3/.test(tip.textContent), tip.textContent);
  click('[data-act=progRange][data-v="4w"]');
  check('ranges re-scope the page', q('[data-act=progRange][data-v="4w"]').classList.contains('on') && !!q('svg[data-chart=e1rm] path'), text().slice(0, 400));
  check('each chart has a table view', qa('details.charttable').length >= 4);
  click('[data-act=histMode][data-v=workouts]');
  check('and back to the workout list', !!q('#histq'));
  const hb = document.createElement('button'); hb.dataset.act = 'exHist'; hb.dataset.id = 'ex-back-squat'; q('#app').append(hb); hb.click();
  check('the exercise history sheet has its own charts', !!q('#sheet svg[data-chart=ex-e1rm] path') && !!q('#sheet svg[data-chart=ex-volume]') && /Estimated 1-rep max/.test(sheet()), sheet().slice(0, 300));
  click('#sheet [data-act=exHistRange][data-v="4w"]');
  check('with its own range', q('#sheet [data-act=exHistRange][data-v="4w"]').classList.contains('on') && !!q('#sheet svg[data-chart=ex-e1rm]'));
  click('[data-act=sheetClose]');
  st().sets = st().sets.filter(x => !x.id.startsWith('pg'));
  click('[data-act=histClose]');
});

step('a weekly goal shows its lift\'s 1-rep max, and sets it', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=week]');
  click('[data-act=goalEdit][data-id=sl-t1-squat]');
  const lift = L.byId(st().exercises, L.byId(st().families, 'fam-squat').defaultExerciseId);
  const input = q(`#sheet [data-max="${lift.id}"]`);
  check('the goal sheet has the 1RM of the family\'s usual lift', !!input && q('#sheet').textContent.includes(`1-rep max · ${lift.name}`), q('#sheet').textContent.slice(0, 300));
  setVal(q('#g-reps'), '12', 'input');
  setVal(input, '333');
  check('typing a 1RM saves it as tested today', lift.testedMax?.load === 333 && Date.now() - lift.testedMax.at < 60e3);
  check('and the sheet stays open, with what you typed', !q('#sheet').hidden && q('#g-reps')?.value === '12' && q(`#sheet [data-max="${lift.id}"]`)?.value === '333' && /tested /.test(sheet()), sheet().slice(0, 300));
  setVal(q(`#sheet [data-max="${lift.id}"]`), '');
  check('clearing it goes back to your sets', lift.testedMax == null);
  click('[data-act=sheetClose]');
  click('[data-act=goalEdit][data-id=sl-t2-hams]');
  check('a goal on one exercise shows that exercise\'s max', !!q('#sheet [data-max=ex-deficit-rdl]'));
  click('[data-act=sheetClose]');
});

step('picking an exercise: recent first, body-part chips, search looks everywhere', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  onlyAt('loc-basement');
  startSuggested();
  click('[data-act=addEx]');
  check('opens on your recent exercises, not the whole library', /recent/i.test(sheet()) && qa('#sheet [data-act=addExPick]').length <= 8, sheet().slice(0, 300));
  click('#sheet [data-act=addExPart][data-v="Legs"]');
  const picks = qa('#sheet [data-act=addExPick]').map(b => L.byId(st().exercises, b.dataset.id));
  check('a body part narrows the list to it', picks.length > 3 && picks.every(e => L.bodyPart(st(), e) === 'Legs'), picks.map(e => e.name).join());
  click('#sheet [data-act=addExPart][data-v="Legs"]');
  check('tapping it again clears it', /recent/i.test(sheet()) && !q('#sheet [data-act=addExPart].on'));
  setVal(q('#sheetq'), 'curl', 'input');
  check('search ignores the chips and finds across parts', qa('#sheet [data-act=addExPick]').some(b => /curl/i.test(b.innerText)) && !q('#sheet [data-act=addExPart]'));
  click('[data-act=sheetClose]');
  const b = st().sessions.filter(x => x.status === 'open').at(-1).blocks.find(x => L.byId(st().exercises, x.exerciseId)?.metric === 'load_reps');
  click(`[data-act=swapEx][data-b="${b.id}"]`);
  click('#sheet [data-act=swapAny]');
  const want = L.bodyPart(st(), L.byId(st().exercises, b.exerciseId));
  check('swapping starts on the body part you swap from', q(`#sheet [data-act=addExPart][data-v="${want}"]`)?.classList.contains('on'), want);
  click('[data-act=sheetClose]');
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  click('[data-act=nav][data-tab=library]');
  click('[data-act=libPart][data-v="Calves"]');
  const shown = qa('[data-act=libEdit]').map(x => L.byId(st().exercises, x.dataset.id));
  check('the Library filters by body part too', shown.length > 0 && shown.every(e => L.bodyPart(st(), e) === 'Calves'), shown.map(e => e.name).join());
  click('[data-act=libPart][data-v="Calves"]');
  click('[data-act=nav][data-tab=today]');
});

step('T3 as areas: a switch in Settings; areas have no weekly count on the Week tab', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=more]');
  click('[data-act=setPage][data-p=you]');
  const sw = q('[data-bind="settings.t3Areas"]');
  check('the switch is there, off for a new install', !!sw && !sw.checked && st().settings.t3Areas === false);
  sw.checked = true; fire(sw, 'change');
  check('turning it on saves it', st().settings.t3Areas === true);
  click('[data-act=nav][data-tab=week]');
  const row = q('[data-act=goalEdit][data-id=sl-t3-core]');
  check('T3 rows lose their pips', !!row && !row.querySelector('.pip'), row?.innerHTML.slice(0, 200));
  check('other tiers keep theirs', !!q('[data-act=goalEdit][data-id=sl-t1-squat] .pip'));
  click('[data-act=goalEdit][data-id=sl-t3-core]');
  check('the goal sheet calls it an area: Active or Paused, no times a week', /no weekly count/.test(q('#sheet').textContent) && !!q('#sheet [data-act=goalActive][data-v="0"]') && !q('#sheet [data-act=goalStep]'));
  const quota = L.byId(st().slots, 'sl-t3-core').quota;
  click('#sheet [data-act=goalActive][data-v="0"]');
  click('#sheet [data-act=goalSave]');
  check('pausing an area saves it as paused', L.byId(st().slots, 'sl-t3-core').quota === 0);
  click('[data-act=goalEdit][data-id=sl-t3-core]');
  click('#sheet [data-act=goalActive][data-v="1"]');
  click('#sheet [data-act=goalSave]');
  check('and on again', L.byId(st().slots, 'sl-t3-core').quota >= 1);
  L.byId(st().slots, 'sl-t3-core').quota = quota;
  click('[data-act=nav][data-tab=more]');
  click('[data-act=setPage][data-p=you]');
  const sw2 = q('[data-bind="settings.t3Areas"]'); sw2.checked = false; fire(sw2, 'change');
  check('and off again: counts are back', st().settings.t3Areas === false);
  click('[data-act=nav][data-tab=today]');
});

step('categories: split Arms into Biceps and Triceps, add exercises, pick a category for a new one', () => {
  const st = () => store.state;
  const fam = name => st().families.find(f => f.name === name);
  click('[data-act=nav][data-tab=library]');
  click('[data-act=catNew]');
  check('Library has + Category, and it opens a category sheet', /New category/.test(sheet()) && !!q('#cat-name'));
  setVal(q('#cat-name'), 'Triceps', 'input');
  click('#sheet [data-act=catPart][data-v="Arms"]');
  const tri = qa('#sheet [data-act=catPick]').filter(b => /tricep|french|extension/i.test(b.innerText)).map(b => b.dataset.id);
  check('a body part lists exercises from other categories to move in', tri.length >= 2, sheet().slice(0, 400));
  for (const id of tri) click(`#sheet [data-act=catPick][data-id="${id}"]`);
  check('ticking keeps the name you typed', q('#cat-name').value === 'Triceps' && /move \d+/.test(q('#sheet [data-act=catSave]').innerText));
  q('#cat-new').value = 'Cable pushdown\nSkull crusher\n\nDB curl';
  click('#sheet [data-act=catSave]');
  const t = fam('Triceps');
  check('the category is made with the moved exercises', !!t && tri.every(id => L.byId(st().exercises, id).familyId === t.id));
  const made = st().exercises.filter(e => e.familyId === t?.id && /Cable pushdown|Skull crusher/.test(e.name));
  check('and new ones, one per line (ones you already have are skipped)', made.length === 2 && st().exercises.filter(e => e.name === 'DB curl').length === 1);
  check('they count as Arms in the pickers', made.every(e => L.bodyPart(st(), e) === 'Arms') && t.defaultExerciseId != null);
  click('[data-act=catEdit][data-id=fam-arms]');
  check('a category\'s ✎ opens it with its exercises', /Edit category/.test(sheet()) && q('#cat-name').value === 'Biceps (pump)');
  setVal(q('#cat-name'), 'Biceps', 'input');
  click('#sheet [data-act=catSave]');
  check('renaming it keeps its goals', fam('Biceps')?.id === 'fam-arms' && st().slots.some(sl => sl.familyId === 'fam-arms'));
  click('[data-act=quickAdd]');
  check('the new-exercise form picks a category from a list', !!q('#qa-famsel') && q('#qa-fam').hidden);
  setVal(q('#qa-name'), 'Close-grip push-up', 'input');
  setVal(q('#qa-famsel'), t.id);
  click('[data-act=qaSave]');
  check('and the exercise lands in it', st().exercises.find(e => e.name === 'Close-grip push-up')?.familyId === t.id);
  click('[data-act=quickAdd]');
  setVal(q('#qa-name'), 'Neck curl', 'input');
  setVal(q('#qa-famsel'), '__new');
  check('+ New category asks for its name', !q('#qa-fam').hidden);
  q('#qa-fam').value = 'Neck';
  click('[data-act=qaSave]');
  check('a new category from the form', st().exercises.find(e => e.name === 'Neck curl')?.familyId === fam('Neck')?.id);
  click('[data-act=catNew]');
  setVal(q('#cat-name'), 'Temp', 'input');
  click('#sheet [data-act=catSave]');
  click(`[data-act=catEdit][data-id="${fam('Temp').id}"]`);
  click('#sheet [data-act=catDelete]');
  click('#sheet [data-act=confirmYes]');
  check('an empty category can be deleted', !fam('Temp'));
  click(`[data-act=catEdit][data-id="${fam('Neck').id}"]`);
  click('#sheet [data-act=catDelete]');
  check('one with exercises can\'t, until they move', !!fam('Neck') && !/Delete Neck/.test(sheet()));
  click('[data-act=sheetClose]');
  click('[data-act=nav][data-tab=today]');
});

step('Count it in History: a finished workout\'s exercise fills its goal', () => {
  const st = () => store.state;
  const at = Date.now() - Math.min(3600e3, (Date.now() - L.startOfDay()) / 2); // earlier today, even just after midnight
  // Its own exercise and goal, so nothing logged earlier today fills it first.
  st().exercises.push({ ...L.byId(st().exercises, 'ex-incline-bench'), id: 'ex-ci', name: 'Count-it press' });
  st().slots.push({ id: 'sl-ci', familyId: 'fam-incline', exerciseId: 'ex-ci', tier: 'T2', quota: 1, priority: 1 });
  const block = { id: 'cib', tier: 'T2', slotId: 'sl-ci', exerciseId: 'ex-ci', schemeId: 's-t2-4x6', swaps: [] };
  st().sessions.push({ id: 'cis', day: L.dayKey(at), status: 'done', source: 'suggested', checkinAt: at - 60e3, firstSetAt: at, blocks: [block] });
  st().sets.push(...[3, 3, 5].map((r, i) => ({ id: `ci${i}`, sessionId: 'cis', blockId: 'cib', exerciseId: 'ex-ci', tier: 'T2', schemeId: 's-t2-4x6', load: 135, reps: r, done: true, loggedAt: at + i * 1000 })));
  const met = () => L.creditWeek(st()).slots.get('sl-ci').todayMet;
  const before = met();
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  click('[data-act=histEdit][data-id=cis]');
  const box = q('[data-countgoal=cib]');
  check('History offers Count it on a goal exercise', !!box && /Count it toward T2/.test(box.parentElement.innerText), text().slice(0, 300));
  box.checked = true; fire(box, 'change');
  check('ticking it fills the goal that day (11 reps, 3 of 4 sets)', !before && met());
  st().sessions = st().sessions.filter(x => x.id !== 'cis'); st().sets = st().sets.filter(x => x.sessionId !== 'cis');
  st().slots = st().slots.filter(x => x.id !== 'sl-ci'); st().exercises = st().exercises.filter(x => x.id !== 'ex-ci');
  click('[data-act=histEditDone]'); click('[data-act=histClose]');
  click('[data-act=nav][data-tab=today]');
});

step('plan tomorrow: preview tomorrow\'s workout, save it, start it the next day', () => {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  check('check-in has Plan tomorrow', !!q('[data-act=tomorrowOpen]'));
  click('[data-act=tomorrowOpen]');
  const day = new Date(L.startOfDay() + 864e5 + 7 * 3600e3).toLocaleDateString(undefined, { weekday: 'long' });
  check('it shows tomorrow\'s suggested workout', new RegExp(day).test(text()) && qa('.slotrow').length >= 2, text().slice(0, 300));
  click('[data-act=tomorrowSet][data-k=minutes][data-v="30"]');
  const short = qa('.slotrow').length;
  click('[data-act=tomorrowSet][data-k=minutes][data-v="90"]');
  check('more time, more exercises', qa('.slotrow').length > short);
  click('[data-act=tomorrowSave]');
  check('saved for tomorrow', st().planned?.day === L.dayKey(L.startOfDay() + 864e5 + 3600e3) && st().planned.ci.minutes === 90 && /Check in/.test(text()));
  const want = st().planned.blocks.map(b => b.exerciseId);
  st().planned.day = L.dayKey(); // as if it were tomorrow
  click('[data-act=nav][data-tab=week]'); click('[data-act=nav][data-tab=today]');
  check('the next day the check-in offers it', /Planned last night/.test(text()) && !!q('[data-act=plannedStart]'));
  click('[data-act=plannedStart]');
  const sess = st().sessions.filter(x => x.status === 'open').at(-1);
  check('Start it opens that workout', !!sess && JSON.stringify(sess.blocks.map(b => b.exerciseId)) === JSON.stringify(want) && sess.minutes === 90 && !st().planned);
  click('[data-act=finish]');
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
});

// ---------- heart rate (a fake strap: js/fake-bluetooth.js) ----------
const tick = ms => new Promise(r => setTimeout(r, ms));
try {
  const strap = (await import('./fake-bluetooth.js')).installFakeBluetooth();
  const S = () => store.state;
  const pill = () => q('.hrpill');
  click('[data-act=nav][data-tab=today]');
  if (q('[data-act=recheck]')) click('[data-act=recheck]');
  onlyAt('loc-basement');
  startSuggested();
  check('a workout shows the heart-rate button', /Heart rate/.test(pill()?.textContent ?? ''), pill()?.outerHTML);
  click(pill()); await tick(50);
  check('tapping it connects the strap and remembers it', /connected/.test(document.body.textContent) && S().settings.hrStrap === 'Powr Labs HR' && pill()?.classList.contains('live'));
  strap.beat(128); strap.beat(131);
  check('the live bpm shows on the workout', /♥ 131/.test(pill()?.textContent ?? ''), pill()?.textContent);
  const s = S().sessions.filter(x => x.status === 'open').at(-1);
  check('and goes on the workout as it records', HR_avg(s) >= 128 && HR_avg(s) <= 131, JSON.stringify(s.hr));
  click(q('section.block .set:not(.warm) [data-act=check]'));
  check('the rest bar shows it too', /♥ 131/.test(q('#timer')?.textContent ?? ''), q('#timer')?.textContent);
  strap.drop(); await tick(20);
  check('a dropped strap says so', /Reconnecting/.test(pill()?.textContent ?? ''));
  await tick(1200);
  strap.beat(140);
  check('and comes back by itself', /♥ 140/.test(pill()?.textContent ?? ''), pill()?.textContent);
  click('[data-act=finish]'); await tick(20);
  if (q('#sheet [data-act=finishNow]')) click('#sheet [data-act=finishNow]');
  check('finishing with the strap on shows a summary, and what calories need', /Workout saved/.test(q('#sheet')?.textContent ?? '') && /avg bpm/.test(q('#sheet')?.textContent ?? '') && /For calories, add your [a-z ,]*age and sex in Settings/.test(q('#sheet')?.textContent ?? ''), q('#sheet')?.textContent);
  click('#sheet [data-act=sheetClose]');
  click('[data-act=nav][data-tab=week]');
  click('[data-act=histOpen]');
  check('History shows the workout\'s average heart rate, with ♥ to the rest', /♥ \d+ avg/.test(text()) && !!q('.card.hist [data-act=heartOpen]'), text().slice(0, 300));
  click('[data-act=histMode][data-v=progress]');
  check('Progress points to the Heart tab for heart rate', !!q('[data-act=nav][data-tab=heart].menurow') && !q('svg[data-chart=hr]'));
  click('[data-act=histClose]');
  // The interval timer with no workout open: the readings go with the run, onto the workout it logs.
  click('[data-act=nav][data-tab=timer]');
  click('[data-act=ivStart]');
  strap.beat(150); strap.beat(160);
  check('the interval timer shows it big, with average and peak', /♥ 160/.test(q('#iv-hr')?.textContent ?? '') && /peak 160/.test(q('#iv-hr')?.textContent ?? ''), q('#iv-hr')?.textContent);
  S().intervalRun.startedAt -= 60e3; // a minute in, so a round or two is done
  click('[data-act=ivStop]');
  click('[data-act=ivLog]');
  const logged = S().sessions.filter(x => x.source === 'interval').at(-1);
  check('the logged timer workout keeps the recording', logged?.hr && HR_max(logged) === 160, JSON.stringify(logged?.hr));
  // Zones: a max heart rate in Settings → You, then the 4 × 4 at 80%+ with the clock running only at the target.
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=you]');
  check('Settings offers the highest heart rate seen as your max', !!q('[data-act=hrUseTop][data-v="160"]'), text().slice(0, 400));
  const mx = q('input[data-bind="settings.hrMax"]');
  mx.value = '190'; mx.dispatchEvent(new Event('change', { bubbles: true }));
  check('and lists your zones in bpm', /Aerobic base/.test(text()) && /114-133/.test(text()) && S().settings.hrMax === 190, text().slice(0, 600));
  click('[data-act=nav][data-tab=timer]');
  click('[data-act=ivPreset][data-id=iv-4x4-80]');
  check('the 4 × 4 timer has its heart-rate target, in your bpm', q('#iv-hr')?.value === '80' && /152\+ bpm for you/.test(text()) && q('[data-ivhr=hold]')?.checked, text().slice(0, 500));
  click('[data-act=ivStart]');
  click('[data-act=ivSkip]'); // past the get-ready
  strap.beat(135);
  const el0 = L0(); await tick(1100); strap.beat(136);
  check('below the target the work clock waits', L0() - el0 < 400 && /Below 152 · clock waits for you/.test(q('#iv-hr')?.textContent ?? ''), `${L0() - el0} ms · ${q('#iv-hr')?.textContent}`);
  strap.beat(158);
  const el1 = L0(); await tick(1100); strap.beat(159);
  check('at the target it runs, and says so', L0() - el1 > 700 && /At target/.test(q('#iv-hr')?.textContent ?? '') && /Z4/.test(q('#iv-hr')?.textContent ?? ''), `${L0() - el1} ms · ${q('#iv-hr')?.textContent}`);
  // A round and its rest, as if they'd happened: four minutes, three of them at 152+, then a minute's rest falling to 130.
  const H = await import('./hr.js'), run = S().intervalRun, t1 = Date.now() - 300e3;
  run.hr = null;
  for (let x = 0; x < 300; x += 5) run.hr = H.addSample(run.hr, t1 + x * 1000, x < 60 ? 140 : x < 240 ? 160 : 160 - Math.round((x - 240) / 2));
  run.marks = [{ i: 0, kind: 'prep', set: 1, round: 1, at: t1 - 10e3 }, { i: 1, kind: 'work', set: 1, round: 1, at: t1 }, { i: 2, kind: 'rest', set: 1, round: 1, at: t1 + 240e3 }, { i: 3, kind: 'work', set: 1, round: 2, at: Date.now() - 1 }];
  run.pausedMs = (run.pausedMs || 0) - 300e3; // the clock is five minutes on, so a round is done
  click('[data-act=ivStop]');
  check('after the run: each round\'s time at the target and the drop over the rest', /At 80%\+/.test(text()) && /3:00 of 4:00/.test(text()) && /4:0028$/.test(q('table.hrtable tbody tr')?.textContent ?? ''), q('table.hrtable')?.textContent);
  click('[data-act=ivLog]');
  const lb = S().sessions.filter(x => x.source === 'interval').at(-1);
  check('kept on the logged block', lb?.blocks[0]?.hrRounds?.[0]?.atTarget === 180 && lb.blocks[0].hrTarget?.lo === 80, JSON.stringify(lb?.blocks[0]));
  click('[data-act=nav][data-tab=week]');
  check('the Week tab shows this week\'s zone minutes', /80%\+ \d+ min this week/.test(text()), text().slice(0, 300));
  click('[data-act=histOpen]');
  check('History shows the rounds at the target', /Rounds at 80%\+: 3:00/.test(text()), text().slice(0, 400));
  click('[data-act=histClose]');
  S().sessions = S().sessions.filter(x => x !== lb);
  S().sets = S().sets.filter(x => x.sessionId !== lb?.id);
  // Steady: zone 2 until you stop, time in the zone counted live, a goal for minutes there.
  click('[data-act=nav][data-tab=timer]');
  click('[data-act=ivMode][data-v=steady]');
  check('Steady starts as zone 2 until you stop', q('#iv-hr')?.value === '60-70' && q('#iv-steadyMin')?.value === '' && /Until you stop at 60-70% of max/.test(text()), text().slice(0, 500));
  check('with More options folded away', !!q('details.ivmore:not([open])') && !q('#iv-rest'));
  const goal = q('#iv-goalMin'); goal.value = '1'; goal.dispatchEvent(new Event('change', { bubbles: true }));
  check('a goal for minutes at the target', /aiming for 1 min there/.test(text()));
  click('[data-act=ivStart]');
  click('[data-act=ivSkip]');
  strap.beat(125);
  await tick(1300); strap.beat(126);
  const sr = S().intervalRun;
  check('in zone 2 the time counts up, live', sr.inMs >= 700 && /Zone 2: 0:0[1-2]/.test(q('#iv-run')?.textContent ?? '') && /Steady/.test(q('#iv-run')?.textContent ?? ''), `${sr.inMs} ${q('#iv-run')?.textContent}`);
  strap.beat(150);
  const was = sr.inMs; await tick(800);
  check('above it, it doesn\'t', sr.inMs - was < 300, `${sr.inMs - was}`);
  strap.beat(125); sr.inMs = 59.9e3; await tick(600);
  check('the goal reached: marked, and the run carries on', sr.goalMet && /✓/.test(q('#iv-run')?.textContent ?? '') && !!S().intervalRun, q('#iv-run')?.textContent);
  sr.pausedMs = (sr.pausedMs || 0) - 120e3; // two minutes in
  click('[data-act=ivStop]');
  check('stopping offers to log the time', /Log 2:\d\d/.test(q('[data-act=ivLog]')?.textContent ?? ''), q('[data-act=ivLog]')?.textContent);
  click('[data-act=ivLog]');
  const sl = S().sessions.filter(x => x.source === 'interval').at(-1);
  check('logged as a steady stretch', /^Steady 2 min$/.test(S().schemes.find(x => x.id === sl?.blocks[0]?.schemeId)?.name ?? ''), JSON.stringify(sl?.blocks));
  S().sessions = S().sessions.filter(x => x !== sl);
  S().sets = S().sets.filter(x => x.sessionId !== sl?.id);
  click('[data-act=ivMode][data-v=intervals]');
  check('back to intervals: 4 × 4 minutes on, 1 off', q('#iv-work')?.value === '4:00' && q('#iv-rest')?.value === '1:00' && q('#iv-rounds')?.value === '4');
  // The Heart tab: track a volleyball game, then its graph, zones and drift; analytics and the session list.
  click('[data-act=nav][data-tab=heart]');
  check('the Heart tab: live bpm in its zone, and tracking an activity', /♥ 125/.test(q('#heart-live')?.textContent ?? '') && /Z2/.test(q('#heart-live')?.textContent ?? '') && !!q('[data-act=hrTrackStart]'), text().slice(0, 300));
  click('[data-act=hrActivity][data-v=Volleyball]');
  // A stand-in wake lock: the browser drops it whenever the page is hidden.
  const wl = { held: 0, asked: 0 }, realWL = Object.getOwnPropertyDescriptor(Navigator.prototype, 'wakeLock');
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
    wl.asked++; wl.held++; const s = new EventTarget(); s.release = async () => { wl.held--; s.dispatchEvent(new Event('release')); }; wl.sentinel = s; return s; } } });
  let vis = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
  click('[data-act=hrTrackStart]');
  await tick(50);
  check('tracking keeps the screen on', wl.held === 1, JSON.stringify(wl));
  vis = 'hidden'; await wl.sentinel.release(); document.dispatchEvent(new Event('visibilitychange'));
  vis = 'visible'; document.dispatchEvent(new Event('visibilitychange'));
  await tick(50);
  check('and takes the lock again after you switch to another app and back', wl.held === 1 && wl.asked === 2, JSON.stringify(wl));
  delete document.visibilityState;
  delete navigator.wakeLock;
  if (realWL) void realWL;
  check('tracking: the activity, a clock, and Stop', /Volleyball/.test(q('#heart-live')?.textContent ?? '') && !!q('[data-act=hrTrackStop]') && !!S().hrTrack);
  strap.beat(150);
  check('readings go on the activity, not a workout', HR_max(S().hrTrack) === 150);
  const H2 = await import('./hr.js'), tv = S().hrTrack, ta = Date.now() - 40 * 60e3;
  tv.startedAt = ta; tv.hr = null;
  for (let x = 0; x < 2400; x += 5) tv.hr = H2.addSample(tv.hr, ta + x * 1000, x % 300 < 60 ? 165 : x < 1200 ? 128 : 142);
  S().settings.hrAge = 40; S().settings.hrSex = 'm'; S().settings.bodyweight = 200;
  await tick(1100);
  check('it shows the zones, load and calories so far', /kcal/.test(q('#heart-live')?.textContent ?? '') && /load \d+/.test(q('#heart-live')?.textContent ?? '') && !!q('#heart-live .zbar'), q('#heart-live')?.textContent);
  click('[data-act=hrTrackStop]');
  const vb = S().sessions.find(x => x.source === 'activity');
  check('the session shows its calories, not marked rough', /\d+kcal/.test(q('.tiles')?.textContent ?? '') && !/rough/.test(q('.tiles')?.textContent ?? ''), q('.tiles')?.textContent);
  check('stopping saves it and opens its graph', vb?.activity === 'Volleyball' && !!q('svg[data-chart=hz-session]') && /Time in each zone/.test(text()) && /Drift/.test(text()) && !S().hrTrack, text().slice(0, 300));
  click('[data-act=heartBack]');
  check('Today: calories across the day, the lifting share marked rough', /Today/i.test(text()) && /≈[\d,]+\s*kcal · (\d+|all) from lifting, rough/.test(text()), text().slice(0, 900));
  check('analytics: zone 2 and 80%+ a week, load and calories, zones and load charts, the session list',
    /zone 2 min a week/.test(text()) && /kcal a week/.test(text()) && !!q('svg[data-chart=hz-zones]') && !!q('svg[data-chart=hz-load]') && !!q('[data-act=heartOpen]'), text().slice(0, 600));
  click('[data-act=nav][data-tab=week]'); click('[data-act=histOpen]');
  check('History lists the activity, with its heart rate', /Volleyball/.test(text()) && !!q('.card.hist [data-act=heartOpen]'), text().slice(0, 300));
  check('and calories on every workout with the strap on, ≈ for lifting', /Volleyball[^\n]*♥ \d+ avg · \d+ kcal/.test(text()) && /♥ \d+ avg · ≈\d+ kcal/.test(text()), text().slice(0, 900));
  click(qa('.card.hist').find(c => /Volleyball/.test(c.textContent))?.querySelector('[data-act=heartOpen]'));
  check('and opens its graph from there', ui_tab() === 'heart' && /Volleyball/.test(text()) && !!q('svg[data-chart=hz-session]'), `${ui_tab()} ${text().slice(0, 200)}`);
  click('[data-act=heartDelete]'); click('#sheet [data-act=confirmYes]');
  check('an activity can be deleted', !S().sessions.some(x => x.source === 'activity'));
  S().settings.hrAge = null; S().settings.hrSex = null;
  S().settings.hrMax = null;
  click('[data-act=nav][data-tab=timer]');
  click(pill()); click('#sheet [data-act=confirmYes]');
  check('disconnecting from the pill', pill()?.classList.contains('off') && /Heart rate/.test(pill()?.textContent ?? ''));
  S().sessions = S().sessions.filter(x => x !== logged && x.id !== s.id);
  S().sets = S().sets.filter(x => x.sessionId !== logged?.id && x.sessionId !== s.id);
  store.save();
  click('[data-act=nav][data-tab=today]');
} catch (e) {
  out.push(['FAIL', `heart rate — ${e.message}`]);
}
function ui_tab() { return q('#nav button.on')?.dataset.tab; }
function L0() { const r = store.state.intervalRun; return r ? Date.now() - r.startedAt - (r.pausedMs || 0) : 0; }
function HR_avg(s) { const v = (s?.hr?.v ?? []).filter(x => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; }
function HR_max(s) { return s?.hr?.max ?? 0; }

// ---------- photos behind the timer (js/photos.js) and the sound card ----------
try {
  const S = () => store.state, Ph = await import('./photos.js');
  await Ph.clear();
  click('[data-act=nav][data-tab=timer]');
  check('the Timer has a sound card: loud beeps on, voice off', q('input[data-bind="settings.timer.loud"]')?.checked === true && q('input[data-bind="settings.timer.voice"]')?.checked === false);
  check('and offers photos', /Add photos/.test(text()) && !!q('input[data-photos]'));
  const c = document.createElement('canvas'); c.width = 900; c.height = 1200;
  const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 900, 1200);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'one.jpg', { type: 'image/jpeg' })); dt.items.add(new File([blob], 'two.jpg', { type: 'image/jpeg' }));
  const input = q('input[data-photos]'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  for (let i = 0; i < 40 && !/2 photos on this phone/.test(text()); i++) await tick(100);
  check('picked photos are kept on the phone', /2 photos on this phone/.test(text()) && (await Ph.count()) === 2, text().slice(-400));
  click('[data-act=ivPreset][data-id=iv-tabata]');
  click('[data-act=ivStart]');
  for (let i = 0; i < 30 && !q('#slides .slide.on'); i++) await tick(100);
  check('a running timer plays them behind it', !q('#slides').hidden && !!q('#slides .slide.on img') && document.body.classList.contains('slideshow'));
  check('photos big, the timer small at the bottom, to start with', document.body.classList.contains('photofocus') && /Show the timer bigger/.test(text()));
  click('[data-act=slidesFocus]');
  check('the timer bigger, remembered', !document.body.classList.contains('photofocus') && S().settings.photos.focus === false && /Show the photos bigger/.test(text()));
  click('[data-act=slidesFocus]');
  click('[data-act=nav][data-tab=today]');
  check('leaving the Timer tab stops them', q('#slides').hidden && !document.body.classList.contains('slideshow'));
  click('[data-act=nav][data-tab=timer]');
  click('[data-act=ivStop]');
  click('[data-act=ivDiscard]');
  check('so does stopping the timer', q('#slides').hidden);
  click('[data-act=photosClear]'); click('#sheet [data-act=confirmYes]');
  for (let i = 0; i < 20 && (await Ph.count()); i++) await tick(50);
  check('Remove all photos', (await Ph.count()) === 0 && !/photos on this phone/.test(text()));
  S().intervalRun = null;
  click('[data-act=nav][data-tab=today]');
} catch (e) {
  out.push(['FAIL', `photos — ${e.message}`]);
}

// ---------- backup and data (async: the second copy lives in IndexedDB) ----------
const V = await import('./vault.js');
try {
  const st = () => store.state;
  click('[data-act=nav][data-tab=today]');
  // The reminder: three finished workouts and no backup off the device.
  st().settings.lastExportAt = null; st().settings.backupSnoozeUntil = null;
  while (st().sessions.filter(x => x.status === 'done' && x.firstSetAt).length < 3) st().sessions.push({ id: L.uid(), status: 'done', firstSetAt: Date.now() - 1000, checkinAt: Date.now() - 2000, blocks: [], source: 'suggested' });
  click('[data-act=nav][data-tab=more]'); click('[data-act=nav][data-tab=today]');
  check('the backup reminder shows after 3 workouts', /Save backup/.test(text()) && /Not now/.test(text()), text().slice(0, 300));
  click('[data-act=backupSnooze]');
  check('Not now hides it for 3 days', !/Not now/.test(text()) && st().settings.backupSnoozeUntil > Date.now() + 2.9 * 864e5);

  click('[data-act=nav][data-tab=more]');
  click('[data-act=setPage][data-p=data]');
  await tick(400);
  check('Backup and data shows the three status lines', /Protected from automatic clearing/.test(text()) && /Copy on this device/.test(text()) && /Last backup off this device\s*Never/.test(text()), text().slice(0, 500));
  check('the copy on this device is reported', /Saved (just now|\d+ min ago)/.test(text()) || /Not saved yet/.test(text()), text().slice(0, 400));

  // Snapshots: take one by hand, change something, go back to it, and undo.
  st().settings.bodyweight = 201; store.save();
  await store.snapshotNow('before-import');
  await tick(300);
  st().settings.bodyweight = 250; store.save();
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=data]');
  await tick(500);
  const rows = qa('[data-act=vaultRestore]');
  check('saved copies are listed', rows.length >= 1 && rows.some(r => /before an import/.test(r.innerText)), qa('.menu').map(m => m.innerText).join(' | ').slice(0, 400));
  click(rows.find(r => /before an import/.test(r.innerText)));
  await tick(300);
  check('restoring asks first', /Go back to/.test(sheet()) && /Restore/.test(sheet()), sheet().slice(0, 200));
  click('#sheet [data-act=confirmYes]');
  check('restoring puts that copy back', st().settings.bodyweight === 201);
  const undo = [...document.querySelectorAll('.toast button')].filter(x => x.textContent === 'Undo').at(-1); // the newest toast's
  check('and offers Undo', !!undo);
  undo?.click();
  check('Undo brings back what was there', st().settings.bodyweight === 250);
  await tick(300);
  check('a snapshot was taken before the restore', (await V.list()).some(r => r.reason === 'before-restore'));

  // Save backup: the share sheet when the browser offers one, else a download. Only a finished one counts.
  const canShare = Object.getOwnPropertyDescriptor(navigator, 'canShare'), share = Object.getOwnPropertyDescriptor(navigator, 'share');
  const stub = (k, v) => Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  st().settings.lastExportAt = null;
  stub('canShare', () => true); stub('share', async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); });
  click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=data]');
  click('[data-act=saveBackup]'); await tick(200);
  check('a cancelled share is not a backup', st().settings.lastExportAt == null);
  let shared = null;
  stub('share', async data => { shared = data; });
  click('[data-act=saveBackup]'); await tick(200);
  check('a finished share is a backup, named by date', st().settings.lastExportAt > Date.now() - 5000 && /^fitness-backup-\d{4}-\d\d-\d\d\.json$/.test(shared?.files?.[0]?.name ?? ''), shared?.files?.[0]?.name);
  st().settings.lastExportAt = null;
  stub('canShare', undefined);
  click('[data-act=saveBackup]'); await tick(200);
  check('without a share sheet it downloads, and that counts', st().settings.lastExportAt > Date.now() - 5000);
  for (const [k, d] of [['canShare', canShare], ['share', share]]) { if (d) Object.defineProperty(navigator, k, d); else delete navigator[k]; }
  await store.flushVault();
} catch (e) {
  out.push(['FAIL', `backup and data — ${e.message}`]);
}

// ---------- getting updates ----------
try {
  click('[data-act=nav][data-tab=today]'); click('[data-act=nav][data-tab=more]');
  check('Settings has a way to get the latest version', !!q('[data-act=refreshApp]') && /Get the latest version/.test(text()));
  check('no update banner at first', !q('[data-act=reloadApp]'));
  if (navigator.serviceWorker) {
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'update-ready' } }));
    check('a newer version arriving shows a Reload banner', !!q('[data-act=reloadApp]') && /newer version of the app is ready/.test(text()), text().slice(0, 200));
  }
} catch (e) {
  out.push(['FAIL', `updates — ${e.message}`]);
}

// ---------- the account (the fake Supabase stands in for the server) ----------
const { installFake } = await import('./fake-supabase.js');
const fake = installFake();
try {
  const st = () => store.state;
  const Cloud = await import('./cloud.js');
  const page = async () => { click('[data-act=nav][data-tab=today]'); click('[data-act=nav][data-tab=more]'); click('[data-act=setPage][data-p=data]'); await tick(300); };
  Cloud.reset();
  await page();
  check('the account section offers a password sign-in', /back up to your account/i.test(text()) && !!q('#cloud-email') && !!q('#cloud-password') && !!q('[data-act=cloudPassword][data-m=in]') && !!q('[data-act=cloudPassword][data-m=up]'), text().slice(0, 300));
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'secret12', 'input');
  click('[data-act=cloudPassword][data-m=in]'); await tick(300);
  check('signing in before there is an account says so', /don.t match/.test(text()) && !Cloud.signedIn(), text().slice(0, 300));
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'abc', 'input');
  click('[data-act=cloudPassword][data-m=up]'); await tick(100);
  check('a short password is refused before anything is sent', !Cloud.signedIn() && fake.passwords.size === 0);
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'secret12', 'input');
  click('[data-act=cloudPassword][data-m=up]'); await tick(900);
  check('Create account signs in and the first sync uploads', Cloud.signedIn() && /Signed in as\s*me@example\.com/.test(text()) && fake.row('me@example.com')?.rev === 1, text().slice(0, 300));
  check('the account holds the data', fake.row('me@example.com').data.sets.length === st().sets.length && /Synced\s*(just now|\d+ min ago)/.test(text()), text().slice(0, 400));
  // The emailed link and code still work for anyone who prefers them.
  click('[data-act=cloudSignOut]'); await tick(200);
  click('#sheet [data-act=confirmYes]'); await tick(400);
  click('[data-act=cloudMode][data-m=link]');
  setVal(q('#cloud-email'), 'other@example.com', 'input');
  click('[data-act=cloudSend]'); await tick(300);
  check('the link path shows a code field naming the address', !!q('#cloud-code') && /other@example\.com/.test(text()), text().slice(0, 300));
  setVal(q('#cloud-code'), '000000', 'input');
  click('[data-act=cloudVerify]'); await tick(300);
  check('a wrong code says so', /code didn.t work/.test(text()) && !Cloud.signedIn(), text().slice(0, 300));
  click('[data-act=cloudChange]'); await tick(100); // back to the password form
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'wrong-one', 'input');
  click('[data-act=cloudPassword][data-m=in]'); await tick(300);
  check('a wrong password says so', /don.t match/.test(text()) && !Cloud.signedIn(), text().slice(0, 300));
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'secret12', 'input');
  const sessionsBefore = st().sessions.length;
  click('[data-act=cloudPassword][data-m=in]'); await tick(1200);
  check('signing back in asks what to do with the account\'s backup', /Your account has a backup/.test(sheet()), sheet().slice(0, 200) + text().slice(0, 200));
  click('#sheet [data-act=cloudChoose][data-c=merge]'); await tick(1200);
  check('Merge both finishes and signs in', Cloud.signedIn() && st().sessions.length >= sessionsBefore && !q('#sheet:not([hidden])'));

  // The other device saves: Sync now brings it in.
  const theirs = structuredClone(fake.row('me@example.com').data);
  theirs.sessions.push({ id: 'phone-session', status: 'done', firstSetAt: Date.now(), checkinAt: Date.now(), blocks: [] }); theirs.savedAt = Date.now() + 10;
  fake.putRow('me@example.com', theirs);
  click('[data-act=cloudSync]'); await tick(900);
  check('Sync now brings the other device\'s workout in', st().sessions.some(x => x.id === 'phone-session') && fake.row('me@example.com').rev >= 2, `rev ${fake.row('me@example.com').rev}`);
  check('and says so', [...document.querySelectorAll('.toast')].some(t => /other device/.test(t.textContent)));

  // Signing out keeps the data; signing back in asks before touching anything.
  click('[data-act=cloudSignOut]'); await tick(200);
  click('#sheet [data-act=confirmYes]'); await tick(500);
  check('signing out brings the sign-in form back and keeps the data', !!q('#cloud-email') && !Cloud.signedIn() && st().sessions.some(x => x.id === 'phone-session'));
  setVal(q('#cloud-email'), 'me@example.com', 'input'); setVal(q('#cloud-password'), 'secret12', 'input');
  const sessionsHere = st().sessions.length;
  click('[data-act=cloudPassword][data-m=in]'); await tick(1200);
  check('signing back in asks what to do with the account\'s backup', /Your account has a backup/.test(sheet()) && !!q('#sheet [data-act=cloudChoose][data-c=merge]') && !!q('#sheet [data-act=cloudChoose][data-c=account]') && !!q('#sheet [data-act=cloudChoose][data-c=keep]'), sheet().slice(0, 300));
  check('and changes nothing yet', st().sessions.length === sessionsHere);
  click('#sheet [data-act=cloudChoose][data-c=merge]'); await tick(1200);
  check('Merge both finishes and syncs', !q('#sheet:not([hidden])') && Cloud.record().baseRev >= 3 && !/Choose what to do/.test(text()), `${Cloud.record().baseRev} ${text().slice(0, 200)}`);
  check('a saved copy of the account\'s backup was kept', (await V.list()).some(r => r.reason === 'cloud-copy'));
  click('[data-act=cloudSignOut]'); await tick(200);
  click('#sheet [data-act=confirmYes]'); await tick(400);
} catch (e) {
  out.push(['FAIL', `the account — ${e.message}`]);
} finally {
  fake.restore();
}

step('a workout still going at midnight carries on; one left open since the day before is closed', () => {
  const realNow = Date.now, S = () => store.state;
  try {
    click('[data-act=nav][data-tab=today]');
    if (q('[data-act=recheck]')) click('[data-act=recheck]');
    onlyAt('loc-basement');
    startSuggested();
    click(q('section.block .set:not(.warm) [data-act=check]'));
    const s = S().sessions.filter(x => x.status === 'open').at(-1), day0 = s.day;
    // Five past midnight, an hour into the workout.
    const shift = L.startOfDay(realNow()) + 864e5 + 5 * 60e3 - realNow();
    Date.now = () => realNow() + shift;
    s.checkinAt = Date.now() - 3600e3;
    for (const x of S().sets) if (x.sessionId === s.id && x.done) x.loggedAt = Date.now() - 1800e3;
    click('[data-act=nav][data-tab=today]');
    check('past midnight the workout is still on Today', s.status === 'open' && s.day === L.dayKey() && s.day !== day0 && qa('section.block').length > 0, `${s.status} ${s.day} ${text().slice(0, 120)}`);
    // The next day, nothing logged since: it's closed and kept in History.
    Date.now = () => realNow() + shift + 864e5;
    click('[data-act=nav][data-tab=today]');
    check('a day later it is closed, with its logged set kept', s.status === 'done' && S().sets.some(x => x.sessionId === s.id && x.done) && !!q('[data-act=suggest]'), `${s.status} ${text().slice(0, 120)}`);
    S().sessions = S().sessions.filter(x => x.id !== s.id);
    S().sets = S().sets.filter(x => x.sessionId !== s.id);
    S().timer = null;
  } finally {
    Date.now = realNow;
    store.save();
    click('[data-act=nav][data-tab=today]');
  }
});

const fails = out.filter(r => r[0] === 'FAIL').length;
document.getElementById('summary').textContent = `${out.filter(r => r[0] === 'PASS').length} passed, ${fails} failed`;
document.title = fails ? 'FAIL' : 'PASS';
document.getElementById('out').innerHTML = out.map(([k, n]) => `<div class="${k}">${k}  ${n.replace(/</g, '&lt;')}</div>`).join('');
