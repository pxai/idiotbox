/**
 * Keeps the channel from repeating itself.
 *
 * A rolling window of the last N post ids, persisted through an injected
 * storage adapter (so this module stays pure and testable). The window is
 * deliberately finite: a feed that has not been seen in a thousand posts is
 * fair game again, and an unbounded set would grow forever in local storage.
 */

export const SEEN_KEY = 'seenIds';
export const MAX_SEEN = 1000;

/**
 * @param {{get: Function, set: Function}} storage
 * @param {{key?: string, max?: number}} [options]
 */
export function createDeduplicator(storage, { key = SEEN_KEY, max = MAX_SEEN } = {}) {
  const read = async () => {
    const stored = await storage.get(key, []);
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  };

  return {
    async seenIds() {
      return read();
    },

    async size() {
      return (await read()).length;
    },

    async has(id) {
      return (await read()).includes(id);
    },

    /**
     * Items whose ids are neither in the window nor repeated earlier in this
     * same batch. Does not record anything — call `markSeen` once the caller
     * has decided what to do with them.
     */
    async filterNew(items) {
      const seen = new Set(await read());
      const fresh = [];

      for (const item of items ?? []) {
        const id = item?.id;
        if (typeof id !== 'string' || seen.has(id)) continue;
        seen.add(id);
        fresh.push(item);
      }

      return fresh;
    },

    /**
     * Record ids, newest last, and evict the oldest beyond `max`.
     * Accepts items or bare id strings.
     */
    async markSeen(entries) {
      const incoming = (entries ?? [])
        .map((entry) => (typeof entry === 'string' ? entry : entry?.id))
        .filter((id) => typeof id === 'string');

      if (!incoming.length) return { recorded: 0, size: await this.size() };

      const window = await read();
      const known = new Set(window);
      let recorded = 0;

      for (const id of incoming) {
        if (known.has(id)) continue;
        known.add(id);
        window.push(id);
        recorded += 1;
      }

      const trimmed = window.length > max ? window.slice(window.length - max) : window;
      if (recorded) await storage.set(key, trimmed);

      return { recorded, size: trimmed.length };
    },

    /** The common path: filter, record what survived, return it. */
    async filterAndMark(items) {
      const fresh = await this.filterNew(items);
      await this.markSeen(fresh);
      return fresh;
    },

    async clear() {
      await storage.set(key, []);
    },
  };
}
