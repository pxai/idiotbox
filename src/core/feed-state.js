/**
 * The worker's state, kept somewhere it survives.
 *
 * An MV3 service worker is terminated after roughly 30 seconds of inactivity
 * and restarted on the next event, with every module-level variable reset.
 * So anything the worker must still know a minute from now cannot live in a
 * `let`. This is what that was costing:
 *
 *   - presence was a latch set once by PLAYER_READY, so after the first
 *     restart the worker believed nobody was watching and refused to collect
 *     anything, for good. The channel stopped after its first few cards.
 *   - the pacing history reset on every restart, so the per-minute and
 *     per-hour ceilings never actually applied.
 *   - the topic cursor reset, so the rotation began at the first topic again
 *     and again, re-reading posts it had already seen.
 *   - the tabs the worker opened were forgotten, so it opened more.
 *
 * Presence is now a heartbeat rather than a latch: the player ticks while it
 * is on screen, each tick refreshes it, and it goes stale on its own if the
 * ticks stop. A restarted worker picks it up again within one tick.
 *
 * Pure: storage is injected, so none of this needs a browser to test.
 */

export const FEED_STATE_KEY = 'feedState';

/**
 * How long presence survives without a tick. The player ticks every 10s, so
 * this is three missed ticks — long enough to ride out a slow turn, short
 * enough that a closed player stops collection promptly.
 */
export const PRESENCE_TTL_MS = 35_000;

/** Keep history for an hour: the longest window the pacing rules look back. */
const HISTORY_WINDOW_MS = 3_600_000;

const EMPTY = {
  presence: { tabId: null, visible: false, at: 0 },
  history: [],
  topicCursor: 0,
  lastRun: {},
  ownTabs: {},
};

/**
 * @param {{get: Function, set: Function}} storage injected adapter
 */
export function createFeedState(storage, { key = FEED_STATE_KEY } = {}) {
  const read = async () => ({ ...EMPTY, ...((await storage.get(key, null)) ?? {}) });
  const write = (state) => storage.set(key, state);

  return {
    async all() {
      return read();
    },

    /** The player says it is on screen. Called on ready and on every tick. */
    async markWatching(tabId, visible, now = Date.now()) {
      const state = await read();
      state.presence = { tabId: tabId ?? state.presence.tabId, visible, at: now };
      await write(state);
      return state.presence;
    },

    /** The player has gone. */
    async markClosed(tabId = null, now = Date.now()) {
      const state = await read();
      if (tabId !== null && state.presence.tabId !== null && state.presence.tabId !== tabId) {
        // A different tab closed; the one we are watching is still there.
        return false;
      }
      state.presence = { tabId: null, visible: false, at: now };
      await write(state);
      return true;
    },

    /**
     * Is somebody watching right now?
     * Stale presence counts as nobody: better to stop collecting than to keep
     * scraping for a player that has gone away.
     */
    async isWatching(now = Date.now()) {
      const { presence } = await read();
      if (!presence.visible || presence.tabId === null) return false;
      return now - presence.at < PRESENCE_TTL_MS;
    },

    /** Everything the pacing rules need, in one read. */
    async feedView(now = Date.now()) {
      const state = await read();
      return {
        history: state.history.filter((entry) => now - entry.at < HISTORY_WINDOW_MS),
        topicCursor: state.topicCursor,
      };
    },

    /** Record an action against the pacing ceilings, and move the rotation on. */
    async recordAction(type, { now = Date.now(), cursor = null } = {}) {
      const state = await read();
      state.history = [
        ...state.history.filter((entry) => now - entry.at < HISTORY_WINDOW_MS),
        { type, at: now },
      ];
      if (cursor !== null) state.topicCursor = cursor;
      await write(state);
    },

    /** Per-platform cooldown, which also has to outlive a restart. */
    async cooledDown(platform, windowMs, now = Date.now()) {
      const { lastRun } = await read();
      return now - (lastRun[platform] ?? 0) >= windowMs;
    },

    async markRun(platform, now = Date.now()) {
      const state = await read();
      state.lastRun = { ...state.lastRun, [platform]: now };
      await write(state);
    },

    /** Tabs the worker opened, so a restarted worker reuses them. */
    async getOwnTab(name) {
      return (await read()).ownTabs[name] ?? null;
    },

    async setOwnTab(name, tabId) {
      const state = await read();
      state.ownTabs = { ...state.ownTabs, [name]: tabId };
      await write(state);
    },

    async forgetOwnTab(name) {
      const state = await read();
      const { [name]: _gone, ...rest } = state.ownTabs;
      state.ownTabs = rest;
      await write(state);
      return _gone ?? null;
    },

    async forgetTabId(tabId) {
      const state = await read();
      const entries = Object.entries(state.ownTabs).filter(([, id]) => id !== tabId);
      state.ownTabs = Object.fromEntries(entries);
      await write(state);
    },

    async takeOwnTabs() {
      const state = await read();
      const ids = Object.values(state.ownTabs);
      state.ownTabs = {};
      await write(state);
      return ids;
    },
  };
}
