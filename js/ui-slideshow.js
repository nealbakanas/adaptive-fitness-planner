// Photos behind the running interval timer (js/photos.js): crossfading slideshow and settings card.
import { state } from './store.js';
import * as Ph from './photos.js';

const slidesEl = Object.assign(document.createElement('div'), { id: 'slides', hidden: true });
slidesEl.setAttribute('aria-hidden', 'true');
document.body.prepend(slidesEl);

const slides = { on: false, order: [], i: 0, timer: null };

export const photoFocus = () => state.settings.photos?.focus !== false;
export const slidesOn = ui => !!state.intervalRun && ui.tab === 'timer' && !ui.onboard && state.settings.photos?.on !== false && (ui.photoCount ?? 0) > 0;

export function photosCard(ui, { frow, switchIn, numIn }) {
  const n = ui.photoCount ?? 0, ph = state.settings.photos ?? {};
  return `<div class="label">Photos behind the timer</div><div class="menu">
      ${n ? frow('Play behind the timer', switchIn('settings.photos.on', ph.on !== false), `${n} photo${n === 1 ? '' : 's'} on this phone`) : ''}
      ${n ? frow('Change every (seconds)', numIn('settings.photos.every', ph.every ?? 10)) : ''}
      <label class="menurow"><input type="file" accept="image/*" multiple hidden data-photos>
        <span class="grow"><span class="name">${ui.photoBusy ? 'Adding photos…' : n ? 'Add more photos' : 'Add photos'}</span><span class="meta">gallery or Google Photos · kept on this phone</span></span></label>
      ${n ? '<button class="menurow" data-act="photosClear"><span class="grow"><span class="name">Remove all photos</span></span></button>' : ''}</div>`;
}

export async function syncSlides(ui) {
  const want = slidesOn(ui);
  document.body.classList.toggle('slideshow', want);
  document.body.classList.toggle('photofocus', want && photoFocus());
  if (want === slides.on) return;
  slides.on = want;
  clearTimeout(slides.timer);
  if (!want) {
    for (const l of slidesEl.children) URL.revokeObjectURL(l.dataset.url);
    slidesEl.replaceChildren();
    slidesEl.hidden = true;
    return;
  }
  slides.order = Ph.shuffle(await Ph.ids());
  slides.i = 0;
  slidesEl.hidden = false;
  nextSlide();
}

async function nextSlide() {
  if (!slides.on || !slides.order.length) return;
  const blob = await Ph.get(slides.order[slides.i++ % slides.order.length]);
  if (blob && slides.on) {
    const url = URL.createObjectURL(blob);
    const layer = document.createElement('div');
    layer.className = 'slide';
    layer.dataset.url = url;
    layer.style.setProperty('--u', `url("${url}")`);
    const img = new Image();
    img.alt = '';
    img.src = url;
    layer.append(img);
    slidesEl.append(layer);
    await img.decode().catch(() => {});
    requestAnimationFrame(() => layer.classList.add('on'));
    setTimeout(() => { while (slidesEl.children.length > 1 && slidesEl.firstElementChild !== layer) { URL.revokeObjectURL(slidesEl.firstElementChild.dataset.url); slidesEl.firstElementChild.remove(); } }, 1600);
  }
  if (slides.on) slides.timer = setTimeout(nextSlide, Math.max(3, Number(state.settings.photos?.every) || 10) * 1000);
}
