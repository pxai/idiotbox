/**
 * Background orchestrator: finds a logged-in tab for each enabled platform,
 * injects that platform's collector, and appends what comes back to the queue.
 *
 * Deliberately gentle. It collects only when asked, never on a timer, keeps a
 * cooldown between runs, and only scrolls the feed when a first pass found
 * nothing new. Milestone 4 adds the seen-id window and automatic refilling.
 */
import { XCollector } from '../collectors/x-collector.js';
import { createQueueManager } from '../core/queue-manager.js';
import { createDeduplicator } from '../core/deduplicator.js';
import { chromeStorage } from '../storage.js';

const DEFAULT_SOURCES = { x: true, reddit: false, instagram: false };

/** Don't hammer a site: at most one collection run per platform per window. */
const COOLDOWN_MS = 20_000;

/**
 * A nearly-dry player may ask sooner, but not without limit — otherwise an
 * empty feed means a scrape on every card advance.
 */
const URGENT_COOLDOWN_MS = 8_000;

const collectors = { x: () => new XCollector() };
const queue = createQueueManager(chromeStorage);
const dedup = createDeduplicator(chromeStorage);

/** platform -> timestamp of the last run, in memory only. */
const lastRun = new Map();

/** Tabs this extension opened itself, so it can reuse rather than pile up. */
const ownTabs = new Map();

/**
 * The player tab, and whether it is actually on screen. Collection only
 * happens for a watching player: no player, no scraping.
 */
const player = { tabId: null, visible: false };

const playerIsWatching = () => player.tabId !== null && player.visible;

/** Close background tabs we opened; the user never asked for them. */
async function closeOwnTabs() {
  for (const [platform, tabId] of ownTabs) {
    ownTabs.delete(platform);
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // already gone
    }
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const sources = await chromeStorage.get('sources');
  if (!sources) await chromeStorage.set('sources', DEFAULT_SOURCES);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [platform, id] of ownTabs) if (id === tabId) ownTabs.delete(platform);

  if (tabId === player.tabId) {
    player.tabId = null;
    player.visible = false;
    closeOwnTabs();
  }
});

/** Wait for a freshly opened tab to finish loading. */
function waitForLoad(tabId, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    const done = (ok) => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/**
 * An already-open tab is best: it is logged in and costs nothing. Otherwise
 * open one pinned and muted so it stays out of the way.
 */
async function findOrOpenTab(collector) {
  const open = await chrome.tabs.query({ url: collector.urlPatterns });
  if (open.length) return open[0];

  const existingOwn = ownTabs.get(collector.platform);
  if (existingOwn) {
    try {
      return await chrome.tabs.get(existingOwn);
    } catch {
      ownTabs.delete(collector.platform);
    }
  }

  const tab = await chrome.tabs.create({
    url: collector.openUrl,
    pinned: true,
    active: false,
  });
  ownTabs.set(collector.platform, tab.id);
  await waitForLoad(tab.id);
  return tab;
}

/**
 * @returns {Promise<{added: number, reason?: string}>}
 */
/** Filter against the seen window, queue what is left, record it. */
async function enqueueFresh(items) {
  const fresh = await dedup.filterNew(items);
  if (!fresh.length) return 0;

  const result = await queue.append(fresh);
  // Record everything we filtered, not just what queued: an item rejected by
  // validation should not be re-parsed on every pass.
  await dedup.markSeen(fresh);
  return result.added;
}

/**
 * @param {string} platform
 * @param {{urgent?: boolean}} [options] urgent = the player is nearly dry, so
 *   scroll for more instead of settling for what is already on screen.
 */
async function collectFrom(platform, { urgent = false } = {}) {
  const makeCollector = collectors[platform];
  if (!makeCollector) return { added: 0, reason: 'no collector' };

  const since = Date.now() - (lastRun.get(platform) ?? 0);
  if (since < (urgent ? URGENT_COOLDOWN_MS : COOLDOWN_MS)) {
    return { added: 0, reason: 'cooling down' };
  }
  lastRun.set(platform, Date.now());

  const collector = makeCollector();

  try {
    const tab = await findOrOpenTab(collector);
    collector.bindTo(tab.id);

    if (!(await collector.isLoggedIn())) {
      return { added: 0, reason: `not logged in to ${platform}` };
    }

    let added = await enqueueFresh(await collector.extractVisibleItems());

    // Scroll when the visible feed gave nothing new, or when the player is
    // nearly dry and needs more than what happens to be on screen.
    if (added === 0 || urgent) {
      // The slow path: skip it if the player stopped watching meanwhile.
      if (!playerIsWatching()) return { added, reason: 'player not watching' };
      added += await enqueueFresh(await collector.scrollAndLoadMore());
    }

    return { added };
  } catch (error) {
    console.warn(`[${platform}] collection failed:`, error.message);
    return { added: 0, reason: error.message };
  }
}

async function collectAll({ urgent = false } = {}) {
  if (!playerIsWatching()) return { added: 0, reasons: ['player not watching'] };

  const sources = { ...DEFAULT_SOURCES, ...(await chromeStorage.get('sources', {})) };
  const enabled = Object.keys(sources).filter((p) => sources[p] && collectors[p]);

  if (!enabled.length) return { added: 0, reasons: ['no sources enabled'] };

  const results = await Promise.all(enabled.map((p) => collectFrom(p, { urgent })));
  return {
    added: results.reduce((sum, r) => sum + r.added, 0),
    reasons: results.map((r) => r.reason).filter(Boolean),
  };
}

/** Below this many unplayed items, go and scroll rather than wait. */
const URGENT_BELOW = 5;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case 'PING':
      sendResponse({ ok: true });
      return false;

    case 'PLAYER_READY':
      player.tabId = sender.tab?.id ?? null;
      player.visible = true;
      sendResponse({ ok: true });
      return false;

    case 'PLAYER_VISIBILITY':
      if (sender.tab?.id === player.tabId) player.visible = Boolean(message.visible);
      sendResponse({ ok: true });
      return false;

    case 'PLAYER_CLOSED':
      if (sender.tab?.id === player.tabId) {
        player.tabId = null;
        player.visible = false;
        closeOwnTabs();
      }
      sendResponse({ ok: true });
      return false;

    case 'REQUEST_MORE_CONTENT': {
      // Async reply: returning true keeps the channel open.
      const urgent = (message.remaining ?? 0) < URGENT_BELOW;
      collectAll({ urgent }).then((result) => sendResponse({ ok: true, ...result }));
      return true;
    }

    default:
      return false;
  }
});
