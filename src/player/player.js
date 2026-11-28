/**
 * Idiotbox player: the lean-back loop.
 *
 * Milestone 2 plays a hardcoded mock queue. Milestone 3 swaps MOCK_QUEUE for
 * the real queue and asks the service worker to refill it.
 *
 * Timing rules live in src/core/playback.js (pure, unit-tested); this file
 * only does DOM, timers and input.
 */
import { dwellFor, progressRatio, stepIndex } from '../core/playback.js';
import { primaryMediaType } from '../core/schema.js';
import { MOCK_QUEUE } from './mock-queue.js';

const HUD_IDLE_MS = 3_000;

const stage = document.getElementById('stage');
const layers = [...stage.querySelectorAll('.layer')];
const emptyEl = document.getElementById('empty');
const progressFill = document.getElementById('progress-fill');
const positionEl = document.getElementById('position');
const pausedFlag = document.getElementById('paused-flag');
const mutedFlag = document.getElementById('muted-flag');

const queue = MOCK_QUEUE;

const state = {
  index: -1,
  activeLayer: 0,
  paused: false,
  // Videos start muted: Chrome blocks autoplay with sound, and a TV channel
  // that silently refuses to play is worse than a silent one. `M` unmutes.
  muted: true,
  dwell: null,
  elapsedBefore: 0,
  startedAt: 0,
  frame: null,
  hudTimer: null,
};

/* ---- rendering -------------------------------------------------------- */

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function formatWhen(publishedAt) {
  if (!publishedAt) return '';
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Build the card for an item. Returns the element plus its <video>, if any. */
function buildCard(item) {
  const type = primaryMediaType(item);
  const fragment = document.createDocumentFragment();
  let video = null;

  if (type !== 'none') {
    const media = el('div', 'media');
    const source = item.media.find((m) => m.type !== 'none');

    if (type === 'video') {
      video = el('video');
      video.src = source.url;
      video.autoplay = true;
      video.muted = state.muted;
      video.playsInline = true;
      video.preload = 'auto';
      media.append(video);
    } else {
      const img = el('img');
      img.src = source.url;
      img.alt = item.text || 'post image';
      if (type === 'image') img.classList.add('ken-burns');
      media.append(img);
    }
    fragment.append(media);
  }

  const panel = el('div', 'panel');

  const author = el('div', 'author');
  if (item.author.avatarUrl) {
    const avatar = el('img');
    avatar.src = item.author.avatarUrl;
    avatar.alt = '';
    author.append(avatar);
  }
  const names = el('div', 'author-names');
  names.append(el('div', 'author-name', item.author.name));
  if (item.author.handle) names.append(el('div', 'author-handle', item.author.handle));
  author.append(names);
  panel.append(author);

  if (item.text) panel.append(el('p', 'post-text', item.text));

  const meta = el('div', 'meta');
  const badge = el('span', 'badge', item.platform);
  badge.dataset.platform = item.platform;
  meta.append(badge);
  const when = formatWhen(item.publishedAt);
  if (when) meta.append(el('span', null, when));
  panel.append(meta);

  fragment.append(panel);
  return { fragment, isTextOnly: type === 'none', video };
}

/* ---- the loop --------------------------------------------------------- */

function currentVideo() {
  return layers[state.activeLayer].querySelector('video');
}

function show(index) {
  const item = queue[index];
  if (!item) return;

  const next = (state.activeLayer + 1) % layers.length;
  const incoming = layers[next];
  const outgoing = layers[state.activeLayer];

  const { fragment, isTextOnly, video } = buildCard(item);
  incoming.replaceChildren(fragment);
  incoming.classList.toggle('is-text', isTextOnly);

  incoming.classList.add('is-active');
  outgoing.classList.remove('is-active');
  // Stop the outgoing video so it cannot keep playing audio under the new card.
  const leaving = outgoing.querySelector('video');
  if (leaving) leaving.pause();

  state.activeLayer = next;
  state.index = index;
  state.dwell = dwellFor(item);
  state.elapsedBefore = 0;
  state.startedAt = performance.now();

  if (video) {
    video.addEventListener('ended', () => {
      if (state.index === index) advance(1);
    });
    // A video that cannot load must not stall the channel.
    video.addEventListener('error', () => {
      if (state.index === index) advance(1);
    });
    video.play().catch(() => {
      /* autoplay refused; the cap timer in tick() still advances us */
    });
  }

  positionEl.textContent = `${index + 1} / ${queue.length}`;
  if (state.paused) pause(true);
}

function advance(step) {
  const index = stepIndex(state.index, queue.length, step);
  if (index < 0) return;
  show(index);
}

/** Elapsed time on the current card, excluding paused stretches. */
function elapsed() {
  if (state.paused) return state.elapsedBefore;
  return state.elapsedBefore + (performance.now() - state.startedAt);
}

function tick() {
  state.frame = requestAnimationFrame(tick);
  if (!state.dwell) return;

  const spent = elapsed();
  const { waitForEnd, durationMs, capMs } = state.dwell;

  if (waitForEnd) {
    const video = currentVideo();
    // Prefer the video's own clock for the bar; fall back to the cap.
    const total = video?.duration ? Math.min(video.duration * 1000, capMs) : capMs;
    const position = video?.duration ? video.currentTime * 1000 : spent;
    progressFill.style.width = `${progressRatio(position, total) * 100}%`;
    if (spent >= capMs) advance(1);
    return;
  }

  progressFill.style.width = `${progressRatio(spent, durationMs) * 100}%`;
  if (spent >= durationMs) advance(1);
}

/* ---- controls --------------------------------------------------------- */

function pause(force) {
  const paused = force ?? !state.paused;
  if (paused === state.paused && force === undefined) return;

  if (paused && !state.paused) state.elapsedBefore = elapsed();
  if (!paused) state.startedAt = performance.now();

  state.paused = paused;
  pausedFlag.hidden = !paused;

  const video = currentVideo();
  if (video) {
    if (paused) video.pause();
    else video.play().catch(() => {});
  }
  // Freeze the Ken Burns zoom too, so the whole card stops.
  for (const img of stage.querySelectorAll('img.ken-burns')) {
    img.style.animationPlayState = paused ? 'paused' : 'running';
  }
}

function toggleMute() {
  state.muted = !state.muted;
  mutedFlag.hidden = !state.muted;
  for (const video of stage.querySelectorAll('video')) video.muted = state.muted;
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* the user can still press F11 */
  }
}

function openOriginal() {
  const item = queue[state.index];
  if (item?.originalUrl) window.open(item.originalUrl, '_blank', 'noopener');
}

function showHud() {
  document.body.classList.add('show-hud');
  clearTimeout(state.hudTimer);
  state.hudTimer = setTimeout(() => document.body.classList.remove('show-hud'), HUD_IDLE_MS);
}

const KEYS = {
  ArrowRight: () => advance(1),
  ArrowLeft: () => advance(-1),
  ' ': () => pause(),
  m: toggleMute,
  f: toggleFullscreen,
  o: openOriginal,
};

document.addEventListener('keydown', (event) => {
  const action = KEYS[event.key] ?? KEYS[event.key.toLowerCase?.()];
  if (!action) return;
  event.preventDefault();
  showHud();
  action();
});

document.addEventListener('mousemove', showHud);

/* ---- start ------------------------------------------------------------ */

function main() {
  if (!queue.length) {
    emptyEl.hidden = false;
    return;
  }
  mutedFlag.hidden = !state.muted;
  show(0);
  showHud();
  state.frame = requestAnimationFrame(tick);
}

main();
