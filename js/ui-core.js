// Shared UI primitives, constants, and escaping/toast helpers. Zero dependency on app.js.

export const TABS = [['today', 'Today'], ['week', 'Week'], ['timer', 'Timer'], ['heart', 'Heart'], ['library', 'Library'], ['plans', 'Plans'], ['more', 'Settings']];
export const INTENTS = [['auto', 'You pick'], ['heavy', 'Heavy'], ['sweat', 'Sweat'], ['easy', 'Easy']];
export const LEANS = [['either', 'Either'], ['upper', 'Upper body'], ['lower', 'Lower body']];
export const TIMES = [10, 15, 20, 30, 45, 60, 90];
export const REASONS = ['Equipment busy', 'Preference', 'Variety', 'Time'];
export const METRICS = [['load_reps', 'Load × reps'], ['reps', 'Reps only'], ['time', 'Time'], ['distance', 'Distance'], ['none', 'None']];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeHref = url => (/^https:\/\//i.test(String(url ?? '').trim()) ? String(url).trim() : '#');
export const round = x => Math.round(x);
export const opts = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(t)}</option>`).join('');

export function toast(msg, undo = null) {
  for (const old of document.querySelectorAll('.toast')) old.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  if (undo) {
    const b = document.createElement('button');
    b.className = 'link';
    b.textContent = 'Undo';
    b.onclick = () => { t.remove(); undo(); };
    t.append(' ', b);
  }
  document.body.appendChild(t);
  setTimeout(() => t.remove(), undo ? 5000 : 2200);
}
