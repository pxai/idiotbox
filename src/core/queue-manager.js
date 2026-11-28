/**
 * The playlist: a FIFO of MediaItems backed by a storage adapter.
 *
 * Pure in the sense that matters — it never touches `chrome.*` itself, it is
 * handed a `{ get, set }` adapter, so tests pass a plain object.
 */
import { isValidItem } from './schema.js';

export const QUEUE_KEY = 'queue';

/** Beyond this the oldest items are dropped; a TV channel has no use for a backlog. */
export const MAX_QUEUE = 200;

/**
 * @param {{get: (key: string, fallback?: any) => Promise<any>, set: (key: string, value: any) => Promise<void>}} storage
 * @param {{key?: string, max?: number}} [options]
 */
export function createQueueManager(storage, { key = QUEUE_KEY, max = MAX_QUEUE } = {}) {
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
     * Append items, skipping invalid ones and ids already queued, then trim to
     * `max` by dropping from the front.
     *
     * @returns {Promise<{added: number, skipped: number, size: number}>}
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

      const trimmed = queue.length > max ? queue.slice(queue.length - max) : queue;
      if (added) await storage.set(key, trimmed);

      return { added, skipped, size: trimmed.length };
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
