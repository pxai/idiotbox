/**
 * Playback timing and ordering rules.
 *
 * Pure module (no chrome.*, no DOM) so the rules that decide how long a card
 * stays on screen are unit-testable without a browser.
 */
import { primaryMediaType } from './schema.js';

/** Defaults, in milliseconds. Settings will override these in a later milestone. */
export const DEFAULT_TIMING = {
  /** Floor for a card with almost no words on it. */
  text: 6_000,
  /** Ceiling, so one long post cannot stall the channel. */
  textCap: 24_000,
  image: 10_000,
  gif: 10_000,
  videoCap: 60_000,
  /**
   * Reading speed, in words per minute. Deliberately slower than the ~250 a
   * person manages on a page: this is read from a sofa, often in passing, and
   * a card that leaves before you have finished is worse than one that
   * lingers a moment.
   */
  wordsPerMinute: 160,
  /** Time to notice the card and find the start of the text. */
  settleMs: 2_000,
};

/** Words in a string, for timing purposes. */
export function wordCount(text) {
  if (typeof text !== 'string') return 0;
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}

/**
 * How long this much text needs on screen.
 *
 * A short phrase and a four-paragraph thread are both "text", and showing
 * them for the same eight seconds means one drags while the other is gone
 * before you have finished reading. Title and body both count: the title is
 * read too.
 */
export function readingTimeMs(item, timing = DEFAULT_TIMING) {
  const rules = { ...DEFAULT_TIMING, ...timing };
  const words = wordCount(item?.title) + wordCount(item?.text);
  const readMs = (words / rules.wordsPerMinute) * 60_000;
  return clamp(rules.settleMs + readMs, rules.text, rules.textCap);
}

function clamp(value, min, max) {
  return Math.min(Math.max(Math.round(value), min), max);
}

/**
 * How long should this item hold the stage?
 *
 * Text is timed by how much there is to read — a one-line post and a long
 * one are both "text", and giving them the same time means one drags while
 * the other leaves before you have finished.
 *
 * Videos return `{ waitForEnd: true, capMs }`: the player advances on the
 * `ended` event, but never waits longer than the cap (a stalled or very long
 * video must not freeze the channel).
 *
 * @param {object} item
 * @param {object} [timing]
 * @returns {{waitForEnd: boolean, durationMs: number|null, capMs: number|null}}
 */
export function dwellFor(item, timing = DEFAULT_TIMING) {
  const rules = { ...DEFAULT_TIMING, ...timing };
  const type = primaryMediaType(item);
  const reading = readingTimeMs(item, rules);

  if (type === 'video') {
    return { waitForEnd: true, durationMs: null, capMs: rules.videoCap };
  }
  // A picture with a caption needs long enough for both: the base time to
  // look at it, or the time to read it, whichever is longer.
  if (type === 'image') {
    return { waitForEnd: false, durationMs: Math.max(rules.image, reading), capMs: null };
  }
  if (type === 'gif') {
    return { waitForEnd: false, durationMs: Math.max(rules.gif, reading), capMs: null };
  }
  return { waitForEnd: false, durationMs: reading, capMs: null };
}

/**
 * The next card the viewer has not seen, or -1 if there is none.
 *
 * The channel wraps, so without this it walks back over cards it has just
 * shown while fresh ones sit further down the queue. Pure, because "have I
 * shown you this already" is the whole difference between a channel and a
 * loop.
 *
 * @param {Array<{id: string}>} queue
 * @param {number} index where the player is now
 * @param {Set<string>|{has: Function}} played ids already shown
 * @returns {number} index of the next unplayed card, or -1
 */
export function nextUnplayedIndex(queue, index, played) {
  if (!Array.isArray(queue) || !queue.length) return -1;
  const seen = played ?? new Set();

  // Ahead first, so the channel keeps moving forward through the queue.
  for (let at = index + 1; at < queue.length; at += 1) {
    if (!seen.has(queue[at]?.id)) return at;
  }
  // Then anything missed behind — appended items can land before the
  // playhead once older ones are trimmed off the front.
  for (let at = 0; at <= index && at < queue.length; at += 1) {
    if (!seen.has(queue[at]?.id)) return at;
  }

  return -1;
}

/**
 * Split played-card ids into the ones to report and the one to hold.
 *
 * A card is marked played the moment it is shown, and the worker drops
 * played cards from the queue. But the replies for that card are still on
 * their way — a page load behind a pacing floor — and they cannot be
 * attached to a card that is no longer queued. So the card on screen is
 * held back until the channel moves on, or the card you are actually
 * watching is the one card that can never have comments.
 *
 * @param {string[]} pending ids played since the last report
 * @param {string|null} onScreenId the card being watched
 * @returns {{report: string[], hold: string[]}}
 */
export function playedToReport(pending, onScreenId) {
  const report = [];
  const hold = [];

  for (const id of pending ?? []) {
    if (id && id === onScreenId) hold.push(id);
    else if (id) report.push(id);
  }

  return { report, hold };
}

/** How many queued cards have never been shown. */
export function unplayedCount(queue, played) {
  if (!Array.isArray(queue)) return 0;
  const seen = played ?? new Set();
  return queue.reduce((count, item) => count + (seen.has(item?.id) ? 0 : 1), 0);
}

/**
 * Index of the next/previous card. Wraps in both directions so the channel
 * never dead-ends while the queue is still refilling.
 *
 * @param {number} index current index
 * @param {number} length queue length
 * @param {1|-1} step +1 for next, -1 for previous
 * @returns {number} the new index, or -1 for an empty queue
 */
export function stepIndex(index, length, step) {
  if (!Number.isInteger(length) || length <= 0) return -1;
  return (((index + step) % length) + length) % length;
}

/**
 * Progress through the current card, 0..1, for the bottom bar.
 * Returns 0 when there is nothing to measure (e.g. a video with no duration yet).
 *
 * @param {number} elapsedMs time already spent on this card, minus pauses
 * @param {number|null} totalMs the card's dwell time
 */
export function progressRatio(elapsedMs, totalMs) {
  if (!totalMs || totalMs <= 0) return 0;
  return Math.min(1, Math.max(0, elapsedMs / totalMs));
}

/** True when the queue is low enough that the player should ask for more. */
export function needsRefill(remaining, threshold = 10) {
  return remaining < threshold;
}
