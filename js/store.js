// Local persistence. The whole app state is one JSON blob so a backend can replace this later.
// Schema migrations live in js/migrations.js.
import { seed } from './seed.js';
import { migrate, CURRENT_VERSION } from './migrations.js';
import * as Vault from './vault.js';
import { resample } from './hr.js';

export { migrate, CURRENT_VERSION };

// Test pages set their own key so they never touch real data.
const KEY = globalThis.AFP_STORAGE_KEY ?? 'afp.v1';

// Set when saved data exists but couldn't be opened. Saving stays off until you choose what to do,
// so a bug in an upgrade step can never overwrite your only copy.
export let loadProblem = null;
// True when this page load found no saved data (a first run, or the browser cleared it): see recover().
export let loadedFromSeed = false;
// Why the most recent save failed, or null once a save succeeds again.
export let lastSaveError = null;
let saveFailHandler = null;
export const onSaveFail = fn => { saveFailHandler = fn; };

export let state = load();

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch (e) {
    loadProblem = { message: 'This browser is blocking storage, so nothing can be saved here.', raw: null };
    return seed();
  }
  if (!raw) { loadedFromSeed = true; return seed(); }
  try {
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.error('Could not open saved data', e);
    loadProblem = { message: `Your saved data couldn't be opened (${e.message}). Nothing will be saved until you choose what to do.`, raw };
    return seed();
  }
}

// Memoized JSON serialization for the most recent save(), reused by flushVault() and snapshotNow()
// so a single mutation doesn't call JSON.stringify(state) 3-4 times.
let _cachedJson = null, _cachedAt = null;
const serializeState = () => {
  if (_cachedJson && _cachedAt === state.savedAt && state.savedAt != null) return _cachedJson;
  const json = JSON.stringify(state);
  _cachedJson = json;
  _cachedAt = state.savedAt;
  return json;
};
export const stateJson = serializeState;

// Returns false when nothing was written: storage full or blocked, or saving paused after a load problem.
// Each save also schedules the second copy in IndexedDB, even when localStorage failed: then it holds the only newest copy.
export function save() {
  if (loadProblem) return false;
  state.savedAt = Date.now();
  _cachedJson = null;
  _cachedAt = null;
  const json = serializeState();
  scheduleVault();
  for (const fn of saveListeners) { try { fn(); } catch (e) { console.warn(e); } }
  try {
    localStorage.setItem(KEY, json);
    lastSaveError = null;
    return true;
  } catch (e) {
    console.warn('Could not save', e);
    lastSaveError = e.name === 'QuotaExceededError' ? 'storage is full' : e.message;
    saveFailHandler?.(e);
    return false;
  }
}

// Called after every save (the cloud sync schedules itself from this).
const saveListeners = [];
export const onSave = fn => { saveListeners.push(fn); };

// ---------- the second copy and snapshots (js/vault.js) ----------

let vaultTimer = null;
function scheduleVault() {
  if (!Vault.available()) return;
  clearTimeout(vaultTimer);
  vaultTimer = setTimeout(flushVault, 2000);
}

// Writes the second copy now (also on the first save of a day with logged sets: a daily snapshot). Never throws.
export async function flushVault() {
  clearTimeout(vaultTimer);
  vaultTimer = null;
  if (loadProblem) return false;
  const json = serializeState();
  const ok = await Vault.put(json);
  if (ok && Vault.needsDaily(await Vault.list(), state)) await Vault.snapshot(json, 'daily', Vault.summaryOf(state));
  return ok;
}

if (typeof document !== 'undefined') {
  // Leaving the page: don't wait out the 2 second delay.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && vaultTimer) flushVault(); });
  addEventListener('pagehide', () => { if (vaultTimer) flushVault(); });
}

// A snapshot of what's here right now, taken before something replaces it. The data is captured at once; the write
// finishes a moment later. Resolves the snapshot's time, or null. Skipped while saving is paused (the data isn't real).
export function snapshotNow(reason) {
  if (loadProblem) return Promise.resolve(null);
  return Vault.snapshot(serializeState(), reason, Vault.summaryOf(state));
}

// The vault's copy when it holds data this page didn't load: { at, json, summary }. See recover().
let recoveryCopy = null;
export const getRecoveryCopy = () => recoveryCopy;

// Run once at startup, before the first save. Resolves { kind, at }:
// - 'restored': nothing was saved here (the browser cleared it) but the second copy has your data: it's loaded back.
// - 'newer': the second copy is newer than what was saved here (a save to localStorage failed): offered, not applied.
// - 'offer': what's saved here can't be opened and the second copy can: offered on the load-problem banner.
// - 'none': nothing to do (also when IndexedDB is unavailable or slow: it gives up after `timeout` ms).
export async function recover({ timeout = 2500 } = {}) {
  const fresh = loadedFromSeed; // only the first run can say "nothing was saved here"
  loadedFromSeed = false;
  const work = (async () => {
    const v = await Vault.get();
    if (!v) return { kind: 'none' };
    let theirs;
    try { theirs = migrate(JSON.parse(v.json)); } catch { return { kind: 'none' }; }
    const worth = theirs.sets.length > 0 || theirs.sessions.length > 0 || theirs.settings.onboarded;
    const at = theirs.savedAt ?? v.at;
    const summary = Vault.summaryOf(theirs);
    if (loadProblem) {
      if (!loadProblem.raw || !worth) return { kind: 'none' };
      recoveryCopy = { at, json: v.json, summary };
      return { kind: 'offer', at };
    }
    if (fresh) {
      if (!worth) return { kind: 'none' };
      state = theirs;
      save();
      return { kind: 'restored', at, summary };
    }
    if (worth && (theirs.savedAt ?? 0) > (state.savedAt ?? 0) + 1000) {
      recoveryCopy = { at, json: v.json, summary };
      await Vault.snapshot(v.json, 'recovered', summary); // keep it whatever you choose: the next save replaces the second copy
      return { kind: 'newer', at, summary };
    }
    return { kind: 'none' };
  })();
  return Promise.race([work, new Promise(r => setTimeout(() => r({ kind: 'none' }), timeout))]);
}

// Takes the second copy over what's here (after a snapshot of what's here, unless that was unreadable). True when done.
export function useRecoveryCopy() {
  if (!recoveryCopy) return false;
  const copy = recoveryCopy;
  snapshotNow('before-restore');
  recoveryCopy = null;
  replaceState(JSON.parse(copy.json));
  return true;
}
export function dismissRecoveryCopy() { recoveryCopy = null; }

// Asks the browser not to clear this site's data on its own (storage.persist). Remembers the answer in
// settings.storagePersisted: true, false, or 'unsupported'. Resolves that value.
export async function requestPersist() {
  let result = 'unsupported';
  try {
    if (navigator.storage?.persist) result = !!((await navigator.storage.persisted?.()) || (await navigator.storage.persist()));
  } catch { result = false; }
  if (state.settings.storagePersisted !== result) { state.settings.storagePersisted = result; save(); }
  return result;
}

// After a load problem: start using the app's normal saving again (the unreadable data is replaced).
export function resolveLoadProblem() {
  loadProblem = null;
}

export function replaceState(next) {
  state = migrate(next);
  loadProblem = null;
  return save();
}

export function resetState() {
  state = seed();
  loadProblem = null;
  return save();
}

// Keeps the saved data small as workouts pile up (the browser allows about 5 MB). A finished workout doesn't need the
// builder's working: the scores and reasons behind "Why this session" go at once (the labels, ticks and hold notes stay
// for the weekly review), and after SLIM_AFTER_WEEKS the whole explanation goes. Sets, blocks and swaps are never touched.
// Returns whether anything changed.
export const SLIM_AFTER_WEEKS = 8;
const SLIM_SET_KEYS = ['time', 'distance', 'refMax', 'load', 'restPlan', 'restSec'];
export function slimHistory(s, now = Date.now()) {
  let changed = false;
  const cutoff = now - SLIM_AFTER_WEEKS * 7 * 864e5;
  const doneSessions = new Set();
  for (const x of s.sessions || []) {
    if (x.status !== 'done') continue;
    doneSessions.add(x.id);
    // A heart-rate recording: every 15 seconds once the workout is over (every 5 while it runs).
    if (x.hr && (x.hr.n || x.hr.step < 15)) { const r = resample(x.hr); if (r) x.hr = r; else delete x.hr; changed = true; }
    if ((x.firstSetAt ?? x.checkinAt ?? 0) < cutoff) {
      for (const k of ['why', 'focusNotes', 'ready', 'goalMinutes']) if (k in x) { delete x[k]; changed = true; }
    } else for (const w of x.why || []) if ('score' in w || 'why' in w) { delete w.score; delete w.why; changed = true; }
  }
  // Drop null/empty optional fields (and zero restSec) from sets in finished workouts.
  if (doneSessions.size) {
    for (const set of s.sets || []) {
      if (!set.done || !doneSessions.has(set.sessionId)) continue;
      for (const k of SLIM_SET_KEYS) {
        if (k in set && (set[k] == null || (k === 'restSec' && set[k] === 0))) {
          delete set[k];
          changed = true;
        }
      }
    }
  }
  return changed;
}

// Named side copies, e.g. a snapshot taken just before an import so it can be undone.
const copyKey = name => `${KEY}.${name}`;
export function keepCopy(name, data = state) {
  try { localStorage.setItem(copyKey(name), JSON.stringify(data)); return true; } catch { return false; }
}
export function readCopy(name) {
  try { const raw = localStorage.getItem(copyKey(name)); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function hasCopy(name) {
  try { return localStorage.getItem(copyKey(name)) != null; } catch { return false; }
}
export function dropCopy(name) {
  try { localStorage.removeItem(copyKey(name)); } catch { /* nothing to drop */ }
}
