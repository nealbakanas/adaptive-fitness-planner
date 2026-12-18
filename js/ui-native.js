// The Android app (Capacitor): notifications, reminders, foreground service, back button, APK update check, and PiP pop-out.
// Extracted from js/app.js so native platform concerns stay isolated behind a clean initNative(ctx) bridge.
import { state, save, flushVault, onSave } from './store.js';
import * as L from './logic.js';
import * as I from './interval.js';
import * as HR from './hr.js';
import * as Ft from './foot.js';
import * as U from './usage.js';
import { esc, safeHref, toast } from './ui-core.js';

export const NATIVE = !!globalThis.Capacitor?.isNativePlatform?.();
export const Nat = () => globalThis.AFPNative ?? null;
export const Pip = () => (Nat()?.Pip && Nat().Capacitor?.isPluginAvailable?.('Pip') ? Nat().Pip : null);
let backupPlugin = null;
export const NativeBackup = () => {
  const cap = Nat()?.Capacitor ?? globalThis.Capacitor;
  if (!cap?.isPluginAvailable?.('Backup')) return null;
  return Nat()?.Backup ?? cap.Plugins?.Backup ?? (backupPlugin ??= cap.registerPlugin?.('Backup') ?? null);
};
export const UPDATE_KEY = `${globalThis.AFP_STORAGE_KEY ?? 'afp.v1'}.appUpdate`;

const RELEASE_API = 'https://api.github.com/repos/nealbakanas/adaptive-fitness-planner/releases/tags/android';
// Notification IDs: 7001 rest over; 7010-7059 interval phases; 7101-7107 morning check; 7111-7117 foot strength; 7201 the toe; 7300 recording.
const N = { rest: 7001, phases: 7010, morning: 7101, foot: 7111, toe: 7201, recording: 7300 };
const REMIND = [['morning', 'Morning check', 'Energy and your left big toe: 10 seconds.'], ['foot', 'Foot strength', '12-15 minutes, barefoot. Or the desk part.']];

let ctx = null;
let nativeAway = false;
let remindTimer = null;
let recording = false;
let updateCheckedAt = 0;
let pipOn = false;
let pipAuto = null;

export const isNativeAway = () => nativeAway;
export const pipBtn = () => (Pip() ? '<button class="pipbtn" data-act="pipGo" aria-label="Pop out over other apps">⧉</button>' : '');

const pipEl = Object.assign(document.createElement('div'), { id: 'pip', hidden: true });
document.body.append(pipEl);

const notif = () => Nat()?.LocalNotifications;
const cancelIds = ids => notif()?.cancel({ notifications: ids.map(id => ({ id })) }).catch(() => {});
const range = (a, n) => Array.from({ length: n }, (_, i) => a + i);

async function notifyAt(list) {
  if (!list.length || !notif()) return;
  try { await notif().schedule({ notifications: list.map(x => ({ channelId: x.id < N.morning ? 'timers' : 'reminders', ...x, smallIcon: 'ic_stat_afp', schedule: x.at ? { at: new Date(x.at), allowWhileIdle: true } : x.schedule, at: undefined })) }); }
  catch (e) { console.warn('notification', e); }
}

// Load Capacitor plugin bundle only in the Android app (browser version never fetches it).
export async function loadNative() {
  if (NATIVE && !globalThis.AFPNative) {
    try { await import('../vendor/capacitor/native.js'); } catch (e) { console.warn('Native plugins not loaded', e); }
  }
}

export function initNative(appCtx) {
  ctx = appCtx;
}

// With the app in the background: schedule notifications for rest timer end and upcoming interval phases.
export async function nativeTimerAlerts(hidden) {
  await cancelIds([N.rest, ...range(N.phases, 50)]);
  if (!hidden) return;
  const t = state.timer, now = Date.now();
  if (t && t.kind !== 'work' && t.endsAt > now) await notifyAt([{ id: N.rest, title: 'Rest over', body: t.next ? `Next: ${t.next}` : 'Time for your next set', at: t.endsAt }]);
  const run = state.intervalRun;
  if (run && !run.pausedAt && !(run.cfg.hr?.hold && HR.live.status !== 'off')) {
    const list = I.phases(run.cfg), ms = I.elapsed(run), at = I.phaseAt(list, ms);
    if (at) {
      const out = [];
      let start = now + (I.phaseStart(list, at.i + 1) - ms);
      for (let i = at.i + 1; i <= list.length && out.length < 50; i++) {
        const p = list[i];
        out.push({ id: N.phases + out.length, title: p ? ctx.phaseName(run.cfg, p) : 'Done', body: p?.cue ?? run.cfg.name, at: start });
        if (!p) break;
        start += p.secs * 1000;
      }
      await notifyAt(out);
    }
  }
}

function remindDone(k, day) {
  if (k === 'morning') return (state.morning?.log ?? []).some(e => e.day === L.dayKey(day));
  const b = L.weekBounds(state, day);
  return !!Ft.week(state, b.start, b.end, day)?.doneToday;
}

export function scheduleReminders() {
  clearTimeout(remindTimer);
  remindTimer = setTimeout(async () => {
    if (!notif()) return;
    const r = state.settings.reminders ?? {}, out = [];
    for (const [k, title, body] of REMIND) {
      const base = N[k];
      await cancelIds(range(base, 7));
      const m = /^(\d{1,2}):(\d{2})$/.exec(r[k] ?? '');
      if (!m) continue;
      for (let d = 0; d < 7; d++) {
        const at = new Date(); at.setDate(at.getDate() + d); at.setHours(Number(m[1]), Number(m[2]), 0, 0);
        if (at.getTime() <= Date.now() || (d === 0 && remindDone(k, Date.now()))) continue;
        out.push({ id: base + d, title, body, at: at.getTime() });
      }
    }
    await notifyAt(out);
  }, 1500);
}

export function toeNotify() {
  const w = Ft.toeWarning(state);
  if (!w || !notif() || state.settings.toeNotified === L.dayKey()) return;
  state.settings.toeNotified = L.dayKey(); save();
  notifyAt([{ id: N.toe, title: `${Ft.PAIN_PART} over ${Ft.PAIN_LIMIT}/10 two mornings`, body: `${w.join(', ')}. Ease off: easier levels, skip calf raises; get it checked if it keeps up.`, at: Date.now() + 1000 }]);
}

export function syncRecording() {
  const fs = Nat()?.ForegroundService;
  if (!fs) return;
  const want = HR.live.status !== 'off' && !!(state.hrTrack || state.intervalRun || ctx.currentSession());
  if (want === recording) return;
  recording = want;
  const what = state.hrTrack?.activity ?? (state.intervalRun ? state.intervalRun.cfg.name : 'Workout');
  (want ? fs.startForegroundService({ id: N.recording, title: 'Recording heart rate', body: what, smallIcon: 'ic_stat_afp', serviceType: 16, silent: true })
    : fs.stopForegroundService()).catch(e => { recording = !want; console.warn('foreground service', e); });
}

const pipAutoOn = () => ctx.timerCfg().pip !== false && !!(state.intervalRun || state.timer || state.hrTrack);

export function syncPipAuto() {
  const p = Pip(), want = pipAutoOn();
  if (!p || want === pipAuto) return;
  pipAuto = want;
  p.setAuto({ on: want }).catch(() => {});
}

function nativeBack() {
  const { ui } = ctx;
  if (ui.sheet) return ctx.closeSheet();
  const back = [[() => ui.heart?.detail, () => { ui.heart.detail = null; }], [() => ui.setPage, () => { ui.setPage = null; }], [() => ui.history, () => { ui.history = null; }],
    [() => ui.tomorrow, () => { ui.tomorrow = null; }], [() => ui.program, () => { ui.program = null; }], [() => ui.plan, () => { ui.plan = null; }], [() => ui.mobRoutine, () => { ui.mobRoutine = null; }],
    [() => ui.tab !== 'today', () => { ui.tab = 'today'; }]].find(([is]) => is());
  if (back) { back[1](); ctx.render(); window.scrollTo(0, 0); return; }
  if (Pip() && pipAutoOn()) return Pip().enter().catch(() => Nat().App.minimizeApp().catch(() => {}));
  Nat().App.minimizeApp().catch(() => {});
}

export async function checkAppUpdate(force = false) {
  const app = Nat()?.App;
  if (!app?.getInfo || (!force && Date.now() - updateCheckedAt < 6 * 3600e3)) return;
  updateCheckedAt = Date.now();
  try {
    const [info, res] = await Promise.all([app.getInfo(), fetch(RELEASE_API, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } })]);
    if (!res.ok) throw new Error(`release ${res.status}`);
    const rel = await res.json();
    ctx.ui.appUpdate = {
      installed: Number(info.build) || 0, latest: Number(/Build (\d+)/.exec(rel.body ?? '')?.[1]) || 0,
      url: rel.assets?.find(a => /\.apk$/.test(a.name))?.browser_download_url ?? rel.html_url,
    };
  } catch { if (force) toast('Couldn’t check: are you online?'); updateCheckedAt = 0; return; }
  ctx.render();
  if (force && !updateDue()) toast('The app is up to date');
}

export const updateDue = () => { const u = ctx?.ui.appUpdate; return !!u && u.latest > u.installed; };
export const updateLink = (label, cls = 'link') => `<a class="${esc(cls)}" href="${esc(safeHref(ctx.ui.appUpdate.url))}">${label}</a>`;

function pipInner() {
  const run = state.intervalRun, t = state.timer, tr = state.hrTrack;
  let phase = '', big = '', sub = '', kind = '';
  if (run) {
    const list = I.phases(run.cfg), ms = I.elapsed(run), at = I.phaseAt(list, ms);
    if (at) {
      kind = at.phase.kind;
      phase = `${ctx.phaseName(run.cfg, at.phase)}${run.pausedAt ? ' · paused' : ''}`;
      big = ctx.clock(at.phase.open ? Math.floor((ms - I.phaseStart(list, at.i)) / 1000) : at.rem);
      sub = at.next ? `Next: ${ctx.phaseName(run.cfg, at.next)}` : '';
    } else { phase = run.cfg.name; big = 'Done'; }
  } else if (t?.kind === 'work') {
    const ph = ctx.workPhase(t);
    if (ph) { kind = ph.p.hold ? 'work' : 'prep'; phase = ph.p.label; big = ctx.clock(ph.rem); }
  } else if (t) {
    const rem = Math.round((t.endsAt - Date.now()) / 1000);
    kind = rem <= 0 ? 'work' : 'rest'; phase = rem <= 0 ? 'Go' : 'Rest'; big = rem <= 0 ? `+${ctx.clock(-rem)}` : ctx.clock(rem); sub = t.next ? `Next: ${t.next}` : '';
  } else if (tr) { phase = tr.activity; big = ctx.clock(Math.floor((Date.now() - tr.startedAt) / 1000)); }
  const b = ctx.hrBasis(), bpm = HR.fresh() ? HR.live.bpm : null, z = HR.zoneOf(b, bpm);
  const hr = bpm ? `<div class="piphr ${z ? `z${z}` : ''}">♥ ${esc(bpm)}${b ? `<small>${esc(Math.round(HR.pctOf(b, bpm)))}%</small>` : ''}</div>`
    : HR.live.status !== 'off' ? '<div class="piphr">♥ …</div>' : '';
  if (!big && !hr) return '<div class="pipin"><div class="pipphase">Nothing running</div></div>';
  return `<div class="pipin ${esc(kind)} ${big ? '' : 'hronly'}">${phase ? `<div class="pipphase">${esc(phase)}</div>` : ''}${big ? `<div class="pipclock">${esc(big)}</div>` : ''}${hr}${sub ? `<div class="pipsub">${esc(sub)}</div>` : ''}</div>`;
}

function showPip(on) {
  pipOn = on;
  document.body.classList.toggle('pip', on);
  pipEl.hidden = !on;
  pipEl.innerHTML = on ? pipInner() : '';
}

setInterval(() => { if (pipOn && ctx) pipEl.innerHTML = pipInner(); }, 250);

function setAway(v) {
  if (nativeAway === v) return;
  nativeAway = v;
  ctx.syncTimerToWorker(true);
  if (!v) { ctx.tickTimer(); ctx.render(); }
}

export async function startNative() {
  await loadNative();
  const n = Nat();
  if (!n) return;
  n.App.addListener('backButton', nativeBack);
  n.App.addListener('pause', async () => {
    U.pause(); flushVault();
    const st = await Pip()?.status().catch(() => null);
    if (!st?.pip) setAway(true);
  });
  n.App.addListener('resume', () => { showPip(false); setAway(false); U.resume(); ctx.tickTimer(); ctx.render(); checkAppUpdate(); });
  Pip()?.addListener('pipChange', async ({ on }) => {
    showPip(!!on);
    if (on) return setAway(false);
    const st = await Pip().status().catch(() => null);
    if (st && !st.resumed && !st.pip) setAway(true);
  });
  try { if ((await n.LocalNotifications.checkPermissions()).display === 'prompt') await n.LocalNotifications.requestPermissions(); } catch { /* asked later */ }
  try {
    await n.LocalNotifications.createChannel({ id: 'timers', name: 'Rest and interval timers', description: 'Rest over, and each interval phase, while the app is in the background', importance: 5, visibility: 1, vibration: true });
    await n.LocalNotifications.createChannel({ id: 'reminders', name: 'Reminders', description: 'The morning check and foot strength', importance: 4, visibility: 1, vibration: true });
  } catch (e) { console.warn('notification channels', e); }
  onSave(scheduleReminders);
  HR.onChange(syncRecording);
  scheduleReminders();
  toeNotify();
  checkAppUpdate();
}
