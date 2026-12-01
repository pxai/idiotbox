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
import {
  dwellFor,
  needsRefill,
  nextUnplayedIndex,
  playedToReport,
  progressRatio,
  stepIndex,
  unplayedCount,
} from "../core/playback.js";
import { primaryMediaType, usableReplies } from "../core/schema.js";
import { DEFAULT_LAYOUT, arrangeReplies } from "../core/layout.js";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  resolveSettings,
} from "../core/settings.js";
import {
  cardsNeedingReplies,
  formatCount,
  rankReplies,
} from "../core/replies.js";
import { threadParts } from "../core/thread.js";
import {
  createQueueManager,
  QUEUE_KEY,
  reconcileQueue,
} from "../core/queue-manager.js";
import { planReconnect } from "../core/reconnect.js";
import { chromeStorage } from "../storage.js";
import { MOCK_QUEUE } from "./mock-queue.js";
import { BRAND_ICONS } from "./brand-icons.js";
import { appLogo } from "./app-logo.js";
import { NETWORKS } from "./networks.js";

const HUD_IDLE_MS = 3_000;
/** While the queue is empty, keep asking at this interval. */
const EMPTY_RETRY_MS = 30_000;
/** How many cards ahead to fetch replies for. Each one costs a page load. */
/**
 * How far ahead to ask for replies.
 *
 * A reply is a page load behind a ten second floor, while a card can be off
 * the screen in six. Asking two ahead meant the answer usually arrived after
 * the card had gone.
 */
const REPLY_PREFETCH_AHEAD = 4;
/**
 * How often to let the worker decide whether anything is worth collecting.
 * A tick is not an action: the worker's own pacing rules decide that, and
 * most ticks do nothing. This is what keeps the queue filling while a card
 * plays, instead of only when the channel has already run dry.
 */
const FEED_TICK_MS = 10_000;
/** Marks a reconnect attempt, so a dead extension cannot loop the page. */
const RECONNECT_KEY = "idiotbox:reconnected-at";
const PARAMS = new URLSearchParams(location.search);
const USE_MOCK = PARAMS.has("mock");
/** `?empty` forces the empty state, which is otherwise awkward to reach on purpose. */
const FORCE_EMPTY = PARAMS.has("empty");
/**
 * Whether we are actually running inside the extension.
 *
 * The dev flags exist so this page can be opened from a plain file server
 * while working on it, and that page has no `chrome.*` at all. Checking once
 * here is what lets the layout be worked on without loading the extension.
 */
const IN_EXTENSION =
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);
/** `?replies=left|right|off|both` overrides the stored layout, for development. */
const REPLIES_OVERRIDE = PARAMS.get("replies");

const stage = document.getElementById("stage");
const layers = [...stage.querySelectorAll(".layer")];
const emptyEl = document.getElementById("empty");
const progressFill = document.getElementById("progress-fill");
const positionEl = document.getElementById("position");
const noticeEl = document.getElementById("notice");
const feedEl = document.getElementById("feed-status");
const versionEl = document.getElementById("version");
const brandEl = document.getElementById("brand");
const pausedFlag = document.getElementById("paused-flag");
const mutedFlag = document.getElementById("muted-flag");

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
  layout: { ...DEFAULT_LAYOUT },
  settings: { ...DEFAULT_SETTINGS },
  /** Ids already shown. What "unplayed" means, and the worker acts on it. */
  played: new Set(),
  /** Played ids not yet reported to the worker, which drops them. */
  playedUnreported: [],
  /** Set once the extension has been reloaded out from under this page. */
  contextDead: false,
  lastAction: null,
  /** The card on screen, so late-arriving replies know where to go. */
  currentId: null,
  /** The pages of the card on screen, and which one is up. */
  parts: [],
  part: 0,
  lastWorkerError: null,
  repliesRequested: new Set(),
  feedTimer: null,
};

/* ---- rendering -------------------------------------------------------- */

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function formatWhen(publishedAt) {
  if (!publishedAt) return "";
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** One reply card. */
/**
 * What the number on a reply means, per platform. A heart over Reddit's
 * upvotes would be a small lie, and these are the only two words the player
 * needs to know about any platform.
 */
const METRIC_GLYPH = { x: "\u2665", reddit: "\u25B2" };

function buildReply(reply, platform, rank) {
  const node = el("div", "reply");
  // Which one leaves first when the rail is too full to show every word.
  node.dataset.rank = String(rank);

  const head = el("div", "reply-head");
  const who = reply.author?.handle || reply.author?.name;
  if (who) head.append(el("span", "reply-author", who));

  // Say why this one earned its place on screen.
  const likes = reply.metrics?.likes ?? reply.score;
  if (Number.isFinite(likes) && likes > 0) {
    const glyph = METRIC_GLYPH[platform] ?? METRIC_GLYPH.x;
    head.append(el("span", "reply-likes", `${glyph} ${formatCount(likes)}`));
  }
  node.append(head);

  node.append(el("p", "reply-text", reply.text));
  return node;
}

/** Fill a rail, keeping empty ring slots as gaps so the rest stay in place. */
function fillRail(rail, slots, around, platform, ranks) {
  for (const slot of slots) {
    if (slot) {
      rail.append(buildReply(slot, platform, ranks.get(slot) ?? 0));
    } else if (around) {
      rail.append(el("div", "reply-gap"));
    }
  }
  return slots.filter(Boolean).length;
}

/**
 * Build the card for an item: content in the middle, replies in the rails.
 * Returns the fragment, the rails actually used, and the <video> if there is
 * one, so the caller can wire playback to it.
 */
/**
 * The person, as a circle.
 *
 * Always something: platforms do not reliably hand over an avatar — Reddit
 * never does, and X's markup moves — so a missing or dead image leaves the
 * initial rather than an empty space where a face should be.
 */
function buildAvatar(author) {
  const avatar = el("div", "avatar");
  const named = (author.name || author.handle || "").replace(
    /^(@|u\/|r\/)/,
    "",
  );
  avatar.textContent = named.charAt(0).toUpperCase() || "\u2022";

  if (author.avatarUrl) {
    const img = el("img");
    img.src = author.avatarUrl;
    img.alt = "";
    // A url that will not load falls back to the initial underneath.
    img.addEventListener("error", () => img.remove());
    avatar.append(img);
  }

  return avatar;
}

/** Line icons, drawn rather than emoji so they take the text colour. */
const ICON_PATHS = {
  like: ["M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"],
  upvote: ["M12 19V5", "M5 12l7-7 7 7"],
  repost: ["M17 1l4 4-4 4", "M3 11V9a4 4 0 0 1 4-4h14", "M7 23l-4-4 4-4", "M21 13v2a4 4 0 0 1-4 4H3"],
  reply: ["M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z"],
};

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/**
 * The post's likes, reposts and replies. A count the platform did not show
 * is left out rather than shown as zero; Reddit has no reposts, and its
 * "likes" are net upvotes, so they get an arrow, not a heart.
 */
function buildPostMetrics(item) {
  const metrics = item.metrics ?? {};
  const entries = [
    [item.platform === "reddit" ? "upvote" : "like", metrics.likes, "likes"],
    ["repost", metrics.reposts, "reposts"],
    ["reply", metrics.replies, "replies"],
  ].filter(([, value]) => Number.isFinite(value));
  if (!entries.length) return null;

  const row = el("span", "post-metrics");
  for (const [name, value, label] of entries) {
    const metric = el("span", "metric");
    metric.setAttribute("aria-label", `${value} ${label}`);
    metric.append(icon(name), el("span", null, formatCount(value)));
    row.append(metric);
  }
  return row;
}

/** The person and their handle, as one block. */
function buildAuthor(item) {
  const author = el("div", "author");
  author.append(buildAvatar(item.author));

  const names = el("div", "author-names");
  names.append(el("div", "author-name", item.author.name));
  if (item.author.handle)
    names.append(el("div", "author-handle", item.author.handle));
  author.append(names);

  return author;
}

/**
 * The two rails for an item, built on their own so replies arriving after
 * the card is already on screen can be dropped in without rebuilding it.
 */
function buildRails(item) {
  // Most valued first, then placed: rank 1 and 2 land level with the post.
  const ranked = rankReplies(usableReplies(item));
  const { left, right, around } = arrangeReplies(ranked, state.layout);
  const ranks = new Map(ranked.map((reply, index) => [reply, index]));

  const leftRail = el("aside", `rail rail-left${around ? " is-around" : ""}`);
  const rightRail = el("aside", `rail rail-right${around ? " is-around" : ""}`);

  return {
    leftRail,
    rightRail,
    // A rail with nothing in it collapses, so a card without replies is not
    // squeezed into the middle third of the screen for no reason.
    showLeft: fillRail(leftRail, left, around, item.platform, ranks) > 0,
    showRight: fillRail(rightRail, right, around, item.platform, ranks) > 0,
  };
}

/**
 * Put replies on the card that is already showing.
 *
 * Replies arrive seconds after the card does — a page load behind a pacing
 * floor — so a card built once and never touched again is a card you watch
 * with empty rails. Only the rails are replaced: the media keeps playing,
 * the Ken Burns pan does not jump, and the dwell timer is not restarted.
 */
function refreshRails(item) {
  const layer = layers[state.activeLayer];
  if (!layer || !layer.querySelector(".rail-left")) return;

  const { leftRail, rightRail, showLeft, showRight } = buildRails(item);
  layer.querySelector(".rail-left").replaceWith(leftRail);
  layer.querySelector(".rail-right").replaceWith(rightRail);
  layer.classList.toggle("has-left", showLeft);
  layer.classList.toggle("has-right", showRight);
  fitCard(layer);
}

/* ---- fitting every word on screen ------------------------------------ */

/** Smallest the type is allowed to go, as a fraction of its normal size. */
const MIN_FIT = 0.6;
const FIT_STEP = 0.05;

const overflows = (node) => node.scrollHeight > node.clientHeight + 1;

/**
 * Set `--fit` on `node` as large as it can be, at most 1, while `tooBig`
 * says false. Returns whether it fits at all.
 */
function shrinkToFit(node, tooBig) {
  let fit = 1;
  node.style.setProperty("--fit", "1");
  while (tooBig() && fit - FIT_STEP >= MIN_FIT - 1e-9) {
    fit -= FIT_STEP;
    node.style.setProperty("--fit", fit.toFixed(2));
  }
  return !tooBig();
}

/**
 * Show every word of the replies on a rail.
 *
 * Replies used to be cut at six lines, which on X is most of a long reply.
 * Now the rail's type gets smaller until all of them fit; past the smallest
 * size worth reading from a sofa, the lowest-ranked reply leaves the rail
 * whole and the rest get another go. A reply is shown in full or not at all.
 */
function fitRail(rail) {
  while (!shrinkToFit(rail, () => overflows(rail))) {
    const replies = [...rail.querySelectorAll(".reply")];
    if (replies.length <= 1) break;
    const last = replies.reduce((a, b) =>
      Number(b.dataset.rank) > Number(a.dataset.rank) ? b : a,
    );
    // In the ring an empty slot keeps the others where they are.
    if (rail.classList.contains("is-around")) {
      last.replaceWith(el("div", "reply-gap"));
    } else {
      last.remove();
    }
  }
}

/**
 * Show every word of the post.
 *
 * The body is no longer clamped. The media gives way first — its row is the
 * flexible one — but never below a third of the card, and after that the
 * words get smaller.
 */
function fitCard(layer) {
  if (!layer) return;

  // The post first: while it overflows it stretches the row the rails sit
  // in, and a rail fitted to that taller row overflows once the post fits.
  const content = layer.querySelector(".content");
  const body = layer.querySelector(".content-body");
  if (content && body) {
    const media = content.querySelector(".media");
    shrinkToFit(
      body,
      () =>
        overflows(content) ||
        overflows(body) ||
        (media ? media.clientHeight < content.clientHeight / 3 : false),
    );
  }

  for (const rail of layer.querySelectorAll(".rail")) fitRail(rail);
}

function buildCard(item) {
  // Pages of a thread differ only in what is written and shown; the author,
  // the rails and the badge belong to the card.
  const page = state.parts[state.part] ?? item;
  const shown = {
    ...item,
    title: page.title,
    text: page.text,
    media: page.media,
  };
  const type = primaryMediaType(shown);
  const fragment = document.createDocumentFragment();
  let video = null;

  const { leftRail, rightRail, showLeft, showRight } = buildRails(item);
  fragment.append(leftRail);

  const content = el(
    "div",
    `content${state.layout.justifyBody ? " justify-body" : ""}`,
  );

  if (type !== "none") {
    const media = el("div", "media");
    const source = shown.media.find((m) => m.type !== "none");

    // X's GIFs are short silent mp4s: looped, on a picture's timer.
    const loopingGif = type === "gif" && /\.mp4(\?|$)/i.test(source.url);

    if (type === "video" || loopingGif) {
      video = el("video");
      video.src = source.url;
      if (source.poster) video.poster = source.poster;
      video.autoplay = true;
      video.muted = loopingGif || state.muted;
      video.loop = loopingGif;
      video.playsInline = true;
      video.preload = "auto";
      media.append(video);
    } else {
      const img = el("img");
      img.src = source.url;
      img.alt = shown.text || shown.title || "post image";
      if (type === "image") img.classList.add("ken-burns");
      media.append(img);
    }
    content.append(media);
  }

  // The person sits with the words, not stranded at the top of the column:
  // you read who wrote it as you start reading what they wrote.
  const body = el("div", "content-body");
  body.append(buildAuthor(item));
  if (shown.title) body.append(el("h1", "post-title", shown.title));
  if (shown.text) body.append(el("p", "post-text", shown.text));

  // Where in the thread you are, under the words it belongs to.
  if (state.parts.length > 1) {
    body.append(
      el("p", "thread-count", `${state.part + 1}/${state.parts.length}`),
    );
  }
  content.append(body);

  const meta = el("div", "meta");
  const badge = el("span", "badge", item.platform);
  badge.dataset.platform = item.platform;
  meta.append(badge);
  const when = formatWhen(item.publishedAt);
  if (when) meta.append(el("span", null, when));
  const metrics = buildPostMetrics(item);
  if (metrics) meta.append(metrics);
  content.append(meta);

  fragment.append(content);
  fragment.append(rightRail);

  const poster = shown.media.find((m) => m.type !== "none")?.poster ?? null;
  return { fragment, isTextOnly: type === "none", video, poster, showLeft, showRight };
}

/* ---- the loop --------------------------------------------------------- */

function currentVideo() {
  return layers[state.activeLayer].querySelector("video");
}

/**
 * Show a card, or one page of it.
 *
 * A thread is the author continuing their own post, and showing only the
 * first part shows the setup without the point. Each part is a page of the
 * same card: same author, same rails, its own reading time.
 */
function show(index, part = 0) {
  const item = queue[index];
  if (!item) return;

  state.currentId = item.id;
  state.parts = threadParts(item);
  state.part = Math.min(Math.max(part, 0), state.parts.length - 1);

  if (!state.played.has(item.id)) {
    state.played.add(item.id);
    // The worker drops these from the stored queue, so reopening the player
    // does not start the same backlog again from the top.
    if (!USE_MOCK) state.playedUnreported.push(item.id);
  }

  const next = (state.activeLayer + 1) % layers.length;
  const incoming = layers[next];
  const outgoing = layers[state.activeLayer];

  const { fragment, isTextOnly, video, poster, showLeft, showRight } =
    buildCard(item);
  incoming.replaceChildren(fragment);
  incoming.classList.toggle("is-text", isTextOnly);
  incoming.classList.toggle("has-left", showLeft);
  incoming.classList.toggle("has-right", showRight);
  fitCard(incoming);

  incoming.classList.add("is-active");
  outgoing.classList.remove("is-active");
  // Stop the outgoing video so it cannot keep playing audio under the new card.
  const leaving = outgoing.querySelector("video");
  if (leaving) leaving.pause();

  state.activeLayer = next;
  state.index = index;
  state.dwell = dwellFor(shownPage(item), state.settings.timing);
  state.elapsedBefore = 0;
  state.startedAt = performance.now();

  if (video) {
    video.addEventListener("ended", () => {
      if (state.index === index) advance(1);
    });
    // A video that cannot load must not stall the channel. With a poster
    // the card stays, as the still it would have been before we could play
    // X's videos at all; without one it is skipped.
    video.addEventListener("error", () => {
      if (state.index !== index) return;
      if (!poster) return advance(1);

      const img = el("img");
      img.src = poster;
      img.alt = item.text || "post image";
      img.classList.add("ken-burns");
      video.replaceWith(img);
      state.dwell = dwellFor(
        { ...shownPage(item), media: [{ type: "image", url: poster }] },
        state.settings.timing,
      );
      state.elapsedBefore = 0;
      state.startedAt = performance.now();
    });
    video.play().catch(() => {
      /* autoplay refused; the cap timer in tick() still advances us */
    });
  }

  refreshPosition();
  if (state.paused) pause(true);

  // Ask for more while there is still something left to play.
  if (needsRefill(unplayed())) requestMore();
  prefetchReplies(index);
}

/**
 * How many queued cards this player has never shown.
 *
 * Not `length - index`: the channel wraps, and on wrapping that sum jumps
 * back up as though a pile of fresh posts had arrived. The worker decides
 * whether to collect from this number, so getting it wrong means a channel
 * that replays the same cards and sees no reason to fetch more.
 */
function unplayed() {
  return unplayedCount(queue, state.played);
}

/**
 * Hand over the ids watched since the last tick.
 *
 * Cleared optimistically: a tick lost to a sleeping worker costs one repeat
 * of one card, where holding them until an acknowledgement would mean
 * keeping a growing list that the next worker restart loses anyway.
 */
function reportPlayed() {
  const { report, hold } = playedToReport(state.playedUnreported, state.currentId);
  state.playedUnreported = hold;
  return report;
}

/** The ids coming up, so the worker fetches replies for cards you will see. */
function upcomingIds(count = 4) {
  const ids = [];
  for (let step = 1; step <= count; step += 1) {
    const item = queue[state.index + step];
    if (!item) break;
    ids.push(item.id);
  }
  return ids;
}

/**
 * Forward means the next card you have not seen, if there is one.
 * Going back is literal: it is how you re-read what just went past.
 */
function advance(step) {
  if (step > 0) {
    const fresh = nextUnplayedIndex(queue, state.index, state.played);
    if (fresh >= 0) return show(fresh);
  }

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
    const total = video?.duration
      ? Math.min(video.duration * 1000, capMs)
      : capMs;
    const position = video?.duration ? video.currentTime * 1000 : spent;
    progressFill.style.width = `${progressRatio(position, total) * 100}%`;
    if (spent >= capMs) nextPage();
    return;
  }

  progressFill.style.width = `${progressRatio(spent, durationMs) * 100}%`;
  if (spent >= durationMs) nextPage();
}

/** The next page of this thread, or the next card once it is finished. */
function nextPage() {
  if (state.part + 1 < state.parts.length)
    return show(state.index, state.part + 1);
  advance(1);
}

/** The page being shown, for anything that needs its words or its media. */
function shownPage(item) {
  const page = state.parts[state.part];
  return page
    ? { ...item, title: page.title, text: page.text, media: page.media }
    : item;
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
  for (const img of stage.querySelectorAll("img.ken-burns")) {
    img.style.animationPlayState = paused ? "paused" : "running";
  }
}

function toggleMute() {
  state.muted = !state.muted;
  mutedFlag.hidden = !state.muted;
  for (const video of stage.querySelectorAll("video"))
    video.muted = state.muted;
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
  if (item?.originalUrl) window.open(item.originalUrl, "_blank", "noopener");
}

function showHud() {
  document.body.classList.add("show-hud");
  clearTimeout(state.hudTimer);
  state.hudTimer = setTimeout(
    () => document.body.classList.remove("show-hud"),
    HUD_IDLE_MS,
  );
}

const KEYS = {
  // Paging through a thread first: skipping from part two of four to the
  // next card is not what "forward" means while you are reading one.
  ArrowRight: () => nextPage(),
  ArrowLeft: () =>
    state.part > 0 ? show(state.index, state.part - 1) : advance(-1),
  " ": () => pause(),
  m: toggleMute,
  f: toggleFullscreen,
  o: openOriginal,
};

document.addEventListener("keydown", (event) => {
  const action = KEYS[event.key] ?? KEYS[event.key.toLowerCase?.()];
  if (!action) return;
  event.preventDefault();
  showHud();
  action();
});

document.addEventListener("mousemove", showHud);

/* ---- queue ------------------------------------------------------------ */

/**
 * Bring the player's queue into line with the stored one.
 *
 * This used to only ever append: cards the worker had dropped — watched,
 * or evicted as stale — stayed in this array for the life of the page, and
 * the channel went on playing them. That is the bug behind "no images, no
 * comments, nothing I fix ever shows up":
 *
 *  - a card the worker no longer holds cannot be given replies. It answers
 *    "not queued", which is not a temporary refusal, so the card is never
 *    asked about again and its rails stay empty for good;
 *  - a card that old was read by a collector that has since been fixed, so
 *    it is also a card with no picture.
 *
 * Items are refreshed in place where they survive, because the worker
 * attaches replies to posts that are already queued.
 */
function syncQueue(items) {
  const before = new Map(queue.map((item) => [item.id, item]));
  const { queue: next, removed } = reconcileQueue(queue, items, {
    keepIds: state.currentId ? [state.currentId] : [],
  });

  let added = 0;
  for (const item of next) {
    const had = before.get(item.id);
    if (!had) {
      added += 1;
      continue;
    }
    // The replies for this card have just landed, and it is the card being
    // watched: put them on screen rather than making them wait for the
    // next one, which is what "I do not see comments" looked like.
    if (
      item.id === state.currentId &&
      usableReplies(item).length > usableReplies(had).length
    ) {
      refreshRails(item);
    }
  }

  queue.length = 0;
  queue.push(...next);

  // A card that has left the queue is askable again if it ever comes back.
  for (const id of removed) state.repliesRequested.delete(id);

  // Follow the card on screen: the array under it has just been rebuilt.
  const at = queue.findIndex((item) => item.id === state.currentId);
  state.index =
    at >= 0 ? at : Math.min(state.index, Math.max(queue.length - 1, 0));

  refreshPosition();
  return added;
}

/** Ask for replies on the card showing and the ones coming up. */
function prefetchReplies(fromIndex) {
  if (USE_MOCK || FORCE_EMPTY || !IN_EXTENSION) return;

  for (const id of cardsNeedingReplies(
    queue,
    fromIndex,
    REPLY_PREFETCH_AHEAD,
  )) {
    if (state.repliesRequested.has(id)) continue;

    state.repliesRequested.add(id);
    sendToWorker({ type: "REQUEST_REPLIES", id }).then((reply) => {
      // A card the worker does not hold is a card that can never have
      // replies, and it used to fail in silence. If this appears, the two
      // copies of the queue have drifted apart again.
      if (reply?.reason === "not queued") {
        console.warn(
          `[idiotbox] ${id} is not in the worker's queue, so it cannot get replies`,
        );
      }
      // Anything temporary — busy, cooling down, not rendered yet — must
      // leave the card askable again, or it stays bare for good.
      if (reply?.retry || !reply) state.repliesRequested.delete(id);
    });
  }
}

function refreshPosition() {
  positionEl.textContent = queue.length
    ? `${state.index + 1} / ${queue.length}`
    : "";

  // What the channel is doing, where someone can see it without devtools.
  // "It is not renewing" and "it is renewing and you cannot tell" look the
  // same from the sofa, and only one of them is a bug.
  if (!IN_EXTENSION || USE_MOCK) return;
  const fresh = unplayed();
  const last = state.lastAction
    ? `${state.lastAction.type}${state.lastAction.added ? ` +${state.lastAction.added}` : ""} ${Math.round((Date.now() - state.lastAction.at) / 1000)}s ago`
    : "nothing yet";
  feedEl.textContent = `${fresh} fresh · ${last}`;
}

/** Ask the background worker to go and collect. One request at a time. */
async function requestMore() {
  if (USE_MOCK || !IN_EXTENSION || state.refillPending) return;
  state.refillPending = true;
  try {
    const reply = await sendToWorker({
      type: "REQUEST_MORE_CONTENT",
      remaining: unplayed(),
    });
    if (reply?.reasons?.length)
      console.info("[idiotbox] collector:", reply.reasons.join("; "));
    if (!reply?.added) showEmptyIfIdle(reply);
  } catch (error) {
    console.warn(
      "[idiotbox] could not reach the background worker:",
      error.message,
    );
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
  const logo = document.getElementById("empty-logo");
  if (logo && !logo.children.length) logo.append(appLogo(""));

  const list = document.getElementById("networks");
  if (!list || list.children.length) return;

  for (const network of NETWORKS) {
    const icon = BRAND_ICONS[network.platform];
    if (!icon) continue;

    const item = el("li", `network${network.collector ? "" : " is-soon"}`);

    const button = document.createElement("button");
    button.type = "button";
    button.style.setProperty("--brand", network.brandColor ?? icon.hex);
    button.title = network.collector
      ? `Open ${icon.title} to sign in`
      : `${icon.title} is not supported yet`;
    button.setAttribute("aria-label", button.title);
    button.disabled = !network.collector;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", icon.path);
    svg.append(path);
    button.append(svg);

    if (network.collector) {
      button.addEventListener("click", () => {
        window.open(network.url, "_blank", "noopener");
      });
    }

    item.append(button, el("span", "network-name", icon.title));
    list.append(item);
  }
}

const EMPTY_HINTS = {
  "not logged in to x":
    "Open x.com in another tab and sign in, then leave it open.",
  "no sources enabled":
    "No sources are turned on. Open the Idiotbox popup and enable one.",
  "player not watching":
    "Keep this tab visible — Idiotbox only collects while you are watching.",
};

function showEmptyIfIdle(reply) {
  if (queue.length) return;

  renderNetworks();
  emptyEl.hidden = false;
  const reason = reply?.reasons?.[0];
  if (reason) {
    document.getElementById("empty-hint").textContent =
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

/**
 * Keep the worker thinking about the queue while the channel plays.
 * Ticks stop when the tab is hidden — the worker refuses to collect then
 * anyway, and there is no point waking it to be told so.
 */
/**
 * One beat of the feed loop.
 *
 * Hoisted out of `startFeeding` so coming back to the tab can beat it
 * immediately: the worker only collects for a player it can see, so after
 * a spell in the background there is nothing in hand, and waiting out the
 * full interval before even asking makes the channel look broken.
 */
function feedTick() {
  if (USE_MOCK || FORCE_EMPTY || !IN_EXTENSION) return;
  if (document.hidden) return;
  // `visible` rides along: the worker's presence is a heartbeat, and this
  // is the heartbeat. `upcoming` tells it which cards are worth replies.
  sendToWorker({
    type: "FEED_TICK",
    remaining: unplayed(),
    upcoming: upcomingIds(),
    played: reportPlayed(),
    visible: true,
  }).then((reply) => {
    if (!reply) return;
    if (reply.action) {
      state.lastAction = {
        type: reply.action,
        at: Date.now(),
        added: reply.added ?? null,
      };
      console.info(
        `[idiotbox] fed: ${reply.action}`,
        reply.added ?? reply.topics ?? "",
      );
    }
    refreshPosition();
  });
}

function startFeeding() {
  if (USE_MOCK || FORCE_EMPTY || !IN_EXTENSION || state.feedTimer) return;

  state.feedTimer = setInterval(feedTick, FEED_TICK_MS);
  feedTick();
}

/**
 * Is this page still attached to a living extension?
 *
 * Reloading the extension — which is what you do to pick up a change —
 * permanently invalidates the context of every page already open. The
 * `chrome` object survives, but `chrome.runtime.id` goes undefined and every
 * call throws "Extension context invalidated".
 */
function contextAlive() {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Every message to the worker goes through here.
 *
 * The rejection used to be swallowed as "worker asleep, the next tick will
 * wake it". That is true of a sleeping worker and false of a dead context:
 * nothing wakes it, the ticks stop arriving, storage events stop firing, and
 * the player happily replays whatever is already in memory for ever while
 * the worker shows as inactive. That looks exactly like a channel that will
 * not renew, and it is the state this page is left in every time the
 * extension is reloaded underneath it.
 */
function sendToWorker(message) {
  if (!contextAlive()) {
    handleDeadContext();
    return Promise.resolve(null);
  }

  return chrome.runtime.sendMessage(message).catch((error) => {
    if (!contextAlive()) handleDeadContext();
    else state.lastWorkerError = error?.message ?? String(error);
    return null;
  });
}

/**
 * Recover from the extension being reloaded: say so, then reconnect by
 * reloading the page, which is the only way back to a live context.
 * Once only — if it happens again straight away the extension is gone
 * rather than restarting, and a reload loop helps nobody.
 */
function handleDeadContext() {
  if (state.contextDead) return;
  state.contextDead = true;
  clearInterval(state.feedTimer);
  state.feedTimer = null;

  let lastAttemptAt = null;
  try {
    lastAttemptAt = sessionStorage.getItem(RECONNECT_KEY);
  } catch {
    /* private window: treat it as a first attempt */
  }

  const plan = planReconnect({ lastAttemptAt });
  announce(plan.message);
  if (plan.action !== "reload") return;

  try {
    sessionStorage.setItem(RECONNECT_KEY, String(Date.now()));
  } catch {
    /* one reconnect attempt is still better than none */
  }
  setTimeout(() => location.reload(), 1200);
}

/** A line the viewer can actually see, since nobody watches with devtools open. */
function announce(text) {
  noticeEl.textContent = text;
  noticeEl.hidden = false;
  showHud();
}

/** Let the worker know whether anybody is actually watching. */
function reportPresence() {
  if (USE_MOCK || !IN_EXTENSION) return;
  sendToWorker({ type: "PLAYER_READY" });

  document.addEventListener("visibilitychange", () => {
    sendToWorker({ type: "PLAYER_VISIBILITY", visible: !document.hidden });
    // Back on screen: ask now. Nothing was collected while it was hidden.
    if (!document.hidden) feedTick();
  });

  window.addEventListener("pagehide", () => {
    clearInterval(state.feedTimer);
    state.feedTimer = null;
    sendToWorker({ type: "PLAYER_CLOSED" });
  });
}

/** Layout comes from storage; the URL override exists for development. */
async function loadSettings() {
  let stored = null;
  if (!USE_MOCK) {
    try {
      stored = await chromeStorage.get(SETTINGS_KEY, null);
    } catch {
      // no extension context; defaults are fine
    }
  }
  applySettings(resolveSettings(stored));
}

/** Adopt a settings record: layout for the next card, timing for the one after. */
function applySettings(settings) {
  state.settings = settings;
  state.layout = { ...settings.layout };
  // A dev flag beats the stored setting, so a layout can be tried without
  // changing what the channel is actually set to.
  if (REPLIES_OVERRIDE) state.layout.replies = REPLIES_OVERRIDE;
}

async function main() {
  mutedFlag.hidden = !state.muted;
  reportPresence();

  // What fits depends on the window. Rebuilding the rails brings back any
  // reply a smaller window had no room for; refreshRails refits the card.
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const item = queue[state.index];
      if (item) refreshRails(item);
    }, 150);
  });
  await loadSettings();

  const stored = IN_EXTENSION ? await queueManager.all() : [];
  const initial = FORCE_EMPTY ? [] : USE_MOCK ? MOCK_QUEUE : stored;
  syncQueue(initial);

  if (!USE_MOCK && IN_EXTENSION) {
    // The worker writes straight to storage, so new items show up here
    // without the player having to poll.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;

      // Settings apply to the next card rather than interrupting this one.
      if (changes[SETTINGS_KEY])
        applySettings(resolveSettings(changes[SETTINGS_KEY].newValue));

      if (!changes[QUEUE_KEY]) return;
      const added = syncQueue(changes[QUEUE_KEY].newValue ?? []);
      if (added && emptyEl.hidden === false) {
        emptyEl.hidden = true;
        if (state.index < 0) show(0);
      }
    });
  }

  // Which build is on screen. Three rounds of "it is fixed" against an
  // extension that may or may not have picked the change up is three rounds
  // too many: the version is now visible from the sofa.
  if (IN_EXTENSION) {
    const { version } = chrome.runtime.getManifest();
    versionEl.textContent = `v${version}`;
    console.info(`[idiotbox] player v${version}`);
  }

  // The channel bug, drawn from the same artwork as the toolbar icon.
  brandEl.append(appLogo(""));

  showHud();
  startFeeding();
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

/*
 * A door into the player for the mock page only.
 *
 * Replies arriving after their card is on screen is the behaviour that was
 * broken, and it cannot be seen in a unit test or triggered by hand: it
 * needs a card rendered bare and then updated. The mock page is the
 * development harness, so it carries the handle. Nothing is exposed in the
 * extension itself.
 */
if (USE_MOCK) {
  window.__idiotbox = { state, queue, show, syncQueue, refreshRails };
}
