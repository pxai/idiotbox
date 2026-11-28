/**
 * Idiotbox player: the lean-back loop.
 *
 * Plays the queue the service worker fills, and asks for more before running
 * dry. Open `player.html?mock=1` to play the hardcoded mock queue instead,
 * which is how the UI can be worked on without an extension context.
 *
 * Timing rules live in src/core/playback.js (pure, unit-tested); this file
 * only does DOM, timers and input.
 */
import { dwellFor, needsRefill, progressRatio, stepIndex } from '../core/playback.js';
import { primaryMediaType } from '../core/schema.js';
import { createQueueManager, QUEUE_KEY } from '../core/queue-manager.js';
import { chromeStorage } from '../storage.js';
import { MOCK_QUEUE } from './mock-queue.js';
import { BRAND_ICONS } from './brand-icons.js';
import { NETWORKS } from './networks.js';

const HUD_IDLE_MS = 3_000;
/** While the queue is empty, keep asking at this interval. */
const EMPTY_RETRY_MS = 30_000;
const PARAMS = new URLSearchParams(location.search);
const USE_MOCK = PARAMS.has('mock');
/** `?empty` forces the empty state, which is otherwise awkward to reach on purpose. */
const FORCE_EMPTY = PARAMS.has('empty');

const stage = document.getElementById('stage');
const layers = [...stage.querySelectorAll('.layer')];
const emptyEl = document.getElementById('empty');
const progressFill = document.getElementById('progress-fill');
const positionEl = document.getElementById('position');
const pausedFlag = document.getElementById('paused-flag');
const mutedFlag = document.getElementById('muted-flag');

/** The live playlist. Replaced in place so indexes stay valid as it grows. */
const queue = [];
const queueManager = USE_MOCK ? null : createQueueManager(chromeStorage);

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
  refillPending: false,
  emptyRetry: null,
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

  refreshPosition();
  if (state.paused) pause(true);

  // Ask for more while there is still something left to play.
  if (needsRefill(queue.length - (index + 1))) requestMore();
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

/* ---- queue ------------------------------------------------------------ */

/** Append items we do not already hold, keeping the current index valid. */
function mergeIntoQueue(items) {
  const known = new Set(queue.map((item) => item.id));
  let added = 0;
  for (const item of items) {
    if (known.has(item.id)) continue;
    known.add(item.id);
    queue.push(item);
    added += 1;
  }
  if (added) refreshPosition();
  return added;
}

function refreshPosition() {
  positionEl.textContent = queue.length ? `${state.index + 1} / ${queue.length}` : '';
}

/** Ask the background worker to go and collect. One request at a time. */
async function requestMore() {
  if (USE_MOCK || state.refillPending) return;
  state.refillPending = true;
  try {
    const remaining = Math.max(0, queue.length - (state.index + 1));
    const reply = await chrome.runtime.sendMessage({ type: 'REQUEST_MORE_CONTENT', remaining });
    if (reply?.reasons?.length) console.info('[idiotbox] collector:', reply.reasons.join('; '));
    if (!reply?.added) showEmptyIfIdle(reply);
  } catch (error) {
    console.warn('[idiotbox] could not reach the background worker:', error.message);
  } finally {
    state.refillPending = false;
  }
}

/* ---- network picker --------------------------------------------------- */

/**
 * The empty state doubles as the way in: each supported network is a button
 * that opens its feed, so signing in is one click from here. Platforms
 * without a collector are shown but marked, rather than quietly missing.
 */
function renderNetworks() {
  const list = document.getElementById('networks');
  if (!list || list.children.length) return;

  for (const network of NETWORKS) {
    const icon = BRAND_ICONS[network.platform];
    if (!icon) continue;

    const item = el('li', `network${network.collector ? '' : ' is-soon'}`);

    const button = document.createElement('button');
    button.type = 'button';
    button.style.setProperty('--brand', network.brandColor ?? icon.hex);
    button.title = network.collector
      ? `Open ${icon.title} to sign in`
      : `${icon.title} is not supported yet`;
    button.setAttribute('aria-label', button.title);
    button.disabled = !network.collector;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', icon.path);
    svg.append(path);
    button.append(svg);

    if (network.collector) {
      button.addEventListener('click', () => {
        window.open(network.url, '_blank', 'noopener');
      });
    }

    item.append(button, el('span', 'network-name', icon.title));
    list.append(item);
  }
}

const EMPTY_HINTS = {
  'not logged in to x': 'Open x.com in another tab and sign in, then leave it open.',
  'no sources enabled': 'No sources are turned on. Open the Idiotbox popup and enable one.',
  'player not watching': 'Keep this tab visible — Idiotbox only collects while you are watching.',
};

function showEmptyIfIdle(reply) {
  if (queue.length) return;

  renderNetworks();
  emptyEl.hidden = false;
  const reason = reply?.reasons?.[0];
  if (reason) {
    document.getElementById('empty-hint').textContent =
      EMPTY_HINTS[reason] ?? `Nothing collected yet (${reason}).`;
  }

  // Keep trying: the user may sign in, or open a feed, while this sits here.
  if (!USE_MOCK && !FORCE_EMPTY && !state.emptyRetry) {
    state.emptyRetry = setInterval(() => {
      if (queue.length) {
        clearInterval(state.emptyRetry);
        state.emptyRetry = null;
        return;
      }
      requestMore();
    }, EMPTY_RETRY_MS);
  }
}

/* ---- start ------------------------------------------------------------ */

/** Let the worker know whether anybody is actually watching. */
function reportPresence() {
  if (USE_MOCK) return;
  chrome.runtime.sendMessage({ type: 'PLAYER_READY' }).catch(() => {});

  document.addEventListener('visibilitychange', () => {
    chrome.runtime
      .sendMessage({ type: 'PLAYER_VISIBILITY', visible: !document.hidden })
      .catch(() => {});
  });

  window.addEventListener('pagehide', () => {
    chrome.runtime.sendMessage({ type: 'PLAYER_CLOSED' }).catch(() => {});
  });
}

async function main() {
  mutedFlag.hidden = !state.muted;
  reportPresence();

  const initial = FORCE_EMPTY ? [] : USE_MOCK ? MOCK_QUEUE : await queueManager.all();
  mergeIntoQueue(initial);

  if (!USE_MOCK) {
    // The worker writes straight to storage, so new items show up here
    // without the player having to poll.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[QUEUE_KEY]) return;
      const added = mergeIntoQueue(changes[QUEUE_KEY].newValue ?? []);
      if (added && emptyEl.hidden === false) {
        emptyEl.hidden = true;
        if (state.index < 0) show(0);
      }
    });
  }

  showHud();
  // Start the loop even on an empty queue: tick() idles until a card is up,
  // so items arriving later start playing instead of freezing on card one.
  state.frame = requestAnimationFrame(tick);

  if (!queue.length) {
    showEmptyIfIdle();
    if (!FORCE_EMPTY) requestMore();
    return;
  }

  show(0);
}

main();
