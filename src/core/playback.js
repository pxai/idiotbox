/**
 * Playback timing and ordering rules.
 *
 * Pure module (no chrome.*, no DOM) so the rules that decide how long a card
 * stays on screen are unit-testable without a browser.
 */
import { primaryMediaType } from './schema.js';

/** Defaults, in milliseconds. Settings will override these in a later milestone. */
export const DEFAULT_TIMING = {
  text: 8_000,
  image: 10_000,
  gif: 10_000,
  videoCap: 60_000,
};

/**
 * How long should this item hold the stage?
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
  const type = primaryMediaType(item);

  if (type === 'video') {
    return { waitForEnd: true, durationMs: null, capMs: timing.videoCap };
  }
  if (type === 'image') {
    return { waitForEnd: false, durationMs: timing.image, capMs: null };
  }
  if (type === 'gif') {
    return { waitForEnd: false, durationMs: timing.gif, capMs: null };
  }
  return { waitForEnd: false, durationMs: timing.text, capMs: null };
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
