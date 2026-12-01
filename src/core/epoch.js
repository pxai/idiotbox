/**
 * When the way we read a page changes, what we read before is suspect.
 *
 * The queue and the seen-ids list both survive an extension reload, which is
 * what they are for: the channel picks up where it left off instead of
 * re-reading the same posts. But it also means a collector bug outlives its
 * fix. Cards scraped under the broken rule sit in the queue — missing their
 * pictures, missing their replies — and because their ids are in the seen
 * list, the corrected collector will not pick those posts up again. You fix
 * the code, reload, and watch exactly the same broken cards.
 *
 * So: bump COLLECTOR_EPOCH whenever a change alters what a collector
 * produces from the same page. On the next start, anything gathered under
 * the old number is dropped and collected again.
 */

/**
 * 1 — the original collectors.
 * 2 — X's `placementTracking` is no longer an ad marker. Filtering on it
 *     dropped most of the timeline and most replies, so queues built before
 *     this are mostly missing pictures and comments.
 * 3 — a post whose video had a blob url and no poster yet came back with an
 *     empty media array even when it had a picture. Also the first epoch
 *     after the player stopped holding on to cards the worker had dropped,
 *     and those held cards are the ones with nothing on them.
 * 4 — X replies can be read at all. Our tab is hidden and X does not draw a
 *     post's replies for a hidden page, so every X card was tried three
 *     times, found "no replies", and marked as done. Those marks are wrong.
 * 5 — X videos play. Cards collected before carry the poster still in their
 *     place, and their ids are in the seen list, so without this they would
 *     never come back as the video.
 */
export const COLLECTOR_EPOCH = 5;

export const EPOCH_KEY = 'collectorEpoch';

/**
 * Whether stored content was gathered by a collector we no longer trust.
 *
 * An absent epoch means an install from before this existed, which is
 * exactly the case that needs clearing — but an empty profile hits the same
 * branch harmlessly, since clearing nothing costs nothing.
 *
 * @param {unknown} stored
 * @param {number} [current]
 * @returns {boolean}
 */
export function needsFlush(stored, current = COLLECTOR_EPOCH) {
  return stored !== current;
}
