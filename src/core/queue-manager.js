/**
 * The playlist: a FIFO of MediaItems backed by a storage adapter.
 *
 * Pure in the sense that matters — it never touches `chrome.*` itself, it is
 * handed a `{ get, set }` adapter, so tests pass a plain object.
 */
import { isValidItem } from './schema.js';

export const QUEUE_KEY = 'queue';

/**
 * Beyond this the oldest items are dropped; a TV channel has no use for a
 * backlog. It was two hundred, which at a dozen seconds a card is forty
 * minutes of queue — long enough that everything reaching the screen had
 * been scraped before the last three fixes landed.
 */
export const MAX_QUEUE = 60;

/** Older than this and a card is yesterday's television. */
export const MAX_AGE_MS = 90 * 60 * 1000;

/**
 * Never evict below this many cards.
 *
 * Only a floor against going dark, not a buffer: the player asks for more
 * as soon as it has fewer than ten unplayed, so a short queue makes the
 * feeder work rather than leaving the screen blank. Kept small on purpose —
 * a large floor is how stale cards stayed on television.
 */
export const MIN_KEEP = 3;

/**
 * Drop cards that have gone off, as fresh ones arrive.
 *
 * Trimming by length alone kept a backlog as long as the feed was quiet,
 * and a queue is not an archive: what is queued is what is about to be on
 * television. Only called when something new has been appended — "as it
 * renews new content, remove the previous ones" — so a quiet feed is left
 * alone, and the floor is counted after the new arrivals so that one lone
 * fresh card does not clear the screen.
 *
 * @param {object[]} queue
 * @param {{now?: number, maxAgeMs?: number, minKeep?: number}} [options]
 */
export function evictStale(
  queue,
  { now = Date.now(), maxAgeMs = MAX_AGE_MS, minKeep = MIN_KEEP } = {},
) {
  const list = Array.isArray(queue) ? queue : [];
  if (list.length <= minKeep) return list;

  const fresh = list.filter((item) => now - (item?.collectedAt ?? 0) < maxAgeMs);
  if (fresh.length >= minKeep) return fresh;

  // Everything is old. Keep the newest few rather than clearing the screen.
  return list.slice(list.length - minKeep);
}

/** How many cards already watched the player keeps, so `back` still works. */
export const PLAYER_HISTORY = 12;

/**
 * The player's copy of the queue, brought back into line with the worker's.
 *
 * The worker drops each card as it is watched and evicts the stale ones, but
 * the player only ever appended — so its array grew for the whole session
 * and went on playing cards the stored queue had long since let go of.
 *
 * That is why the last three fixes changed nothing on screen. A card the
 * worker no longer holds cannot be given replies: `REQUEST_REPLIES` answers
 * "not queued", and because that is not a temporary refusal the player never
 * asks again. And a card that old was scraped by a collector we have since
 * fixed, so it is also a card with no image. No images, no comments, for as
 * long as the player stays open — which for a television is all day.
 *
 * Keeps a short tail of cards that have left the stored queue so `back`
 * still works, and never pulls the card being watched off the screen.
 *
 * @param {object[]} local what the player is holding
 * @param {object[]} incoming the stored queue, which is the authority
 * @param {{keepIds?: string[], history?: number}} [options]
 * @returns {{queue: object[], removed: string[]}}
 */
export function reconcileQueue(
  local,
  incoming,
  { keepIds = [], history = PLAYER_HISTORY } = {},
) {
  const mine = (Array.isArray(local) ? local : []).filter((item) => item?.id);
  const fresh = (Array.isArray(incoming) ? incoming : []).filter((item) => item?.id);

  const freshIds = new Set(fresh.map((item) => item.id));
  const keep = new Set(keepIds ?? []);

  const gone = mine.filter((item) => !freshIds.has(item.id));
  const pinned = gone.filter((item) => keep.has(item.id));
  const watched = gone.filter((item) => !keep.has(item.id));
  const depth = Math.max(history, 0);
  const tail = watched.slice(Math.max(0, watched.length - depth));

  /*
   * Watched cards, then the one on screen, then what is coming up. The
   * order is not cosmetic: the player asks for replies on the few cards
   * that follow the one playing, so putting the stale tail after it would
   * spend every request on cards already watched.
   */
  const queue = [...tail, ...pinned, ...fresh];
  const kept = new Set(queue.map((item) => item.id));

  return {
    queue,
    removed: mine.filter((item) => !kept.has(item.id)).map((item) => item.id),
  };
}

/**
 * @param {{get: (key: string, fallback?: any) => Promise<any>, set: (key: string, value: any) => Promise<void>}} storage
 * @param {{key?: string, max?: number, maxAgeMs?: number, minKeep?: number}} [options]
 */
export function createQueueManager(
  storage,
  { key = QUEUE_KEY, max = MAX_QUEUE, maxAgeMs = MAX_AGE_MS, minKeep = MIN_KEEP } = {},
) {
  const read = async () => {
    const stored = await storage.get(key, []);
    return Array.isArray(stored) ? stored : [];
  };

  return {
    async all() {
      return read();
    },

    async size() {
      return (await read()).length;
    },

    /**
     * Drop cards the viewer has already watched.
     *
     * The queue is what is left to watch, not a history. Keeping played
     * cards in it meant that reopening the player — which cannot remember
     * in a variable what it showed last time — replayed the whole backlog
     * from the top, while the worker saw a queue full of "unplayed" cards
     * and decided it had plenty.
     *
     * @returns {Promise<number>} how many were removed
     */
    async remove(ids) {
      const drop = new Set(ids ?? []);
      if (!drop.size) return 0;

      const queue = await read();
      const kept = queue.filter((item) => !drop.has(item.id));
      if (kept.length === queue.length) return 0;

      await storage.set(key, kept);
      return queue.length - kept.length;
    },

    /**
     * Append items, skipping invalid ones and ids already queued, evict the
     * stale ones, then trim to `max` by dropping from the front.
     *
     * @returns {Promise<{added: number, skipped: number, evicted: number, size: number}>}
     */
    async append(items) {
      const queue = await read();
      const seen = new Set(queue.map((item) => item.id));

      let added = 0;
      let skipped = 0;

      for (const item of items ?? []) {
        if (!isValidItem(item) || seen.has(item.id)) {
          skipped += 1;
          continue;
        }
        seen.add(item.id);
        queue.push(item);
        added += 1;
      }

      // Fresh content arriving is the moment to let the old content go, and
      // it happens after the append so the floor counts what just arrived.
      const kept = added ? evictStale(queue, { maxAgeMs, minKeep }) : queue;
      const evicted = queue.length - kept.length;

      const trimmed = kept.length > max ? kept.slice(kept.length - max) : kept;
      if (added || evicted) await storage.set(key, trimmed);

      return { added, skipped, evicted, size: trimmed.length };
    },

    /**
     * Patch one queued item in place. Used to attach replies to a post that
     * is already in the playlist, without re-collecting it.
     *
     * @returns {Promise<boolean>} false when the id is no longer queued
     */
    async updateItem(id, patch) {
      const queue = await read();
      const index = queue.findIndex((item) => item.id === id);
      if (index === -1) return false;

      queue[index] = { ...queue[index], ...patch };
      await storage.set(key, queue);
      return true;
    },

    async clear() {
      await storage.set(key, []);
    },
  };
}
