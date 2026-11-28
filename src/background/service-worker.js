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
import { chromeStorage } from '../storage.js';

const DEFAULT_SOURCES = { x: true, reddit: false, instagram: false };

/** Don't hammer a site: at most one collection run per platform per window. */
const COOLDOWN_MS = 20_000;

const collectors = { x: () => new XCollector() };
const queue = createQueueManager(chromeStorage);

/** platform -> timestamp of the last run, in memory only. */
const lastRun = new Map();

/** Tabs this extension opened itself, so it can reuse rather than pile up. */
const ownTabs = new Map();

chrome.runtime.onInstalled.addListener(async () => {
  const sources = await chromeStorage.get('sources');
  if (!sources) await chromeStorage.set('sources', DEFAULT_SOURCES);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [platform, id] of ownTabs) if (id === tabId) ownTabs.delete(platform);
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
async function collectFrom(platform) {
  const makeCollector = collectors[platform];
  if (!makeCollector) return { added: 0, reason: 'no collector' };

  const since = Date.now() - (lastRun.get(platform) ?? 0);
  if (since < COOLDOWN_MS) return { added: 0, reason: 'cooling down' };
  lastRun.set(platform, Date.now());

  const collector = makeCollector();

  try {
    const tab = await findOrOpenTab(collector);
    collector.bindTo(tab.id);

    if (!(await collector.isLoggedIn())) {
      return { added: 0, reason: `not logged in to ${platform}` };
    }

    let items = await collector.extractVisibleItems();
    let result = await queue.append(items);

    // Everything on screen was already queued, so go get more.
    if (result.added === 0) {
      items = await collector.scrollAndLoadMore();
      result = await queue.append(items);
    }

    return { added: result.added };
  } catch (error) {
    console.warn(`[${platform}] collection failed:`, error.message);
    return { added: 0, reason: error.message };
  }
}

async function collectAll() {
  const sources = { ...DEFAULT_SOURCES, ...(await chromeStorage.get('sources', {})) };
  const enabled = Object.keys(sources).filter((p) => sources[p] && collectors[p]);

  if (!enabled.length) return { added: 0, reasons: ['no sources enabled'] };

  const results = await Promise.all(enabled.map(collectFrom));
  return {
    added: results.reduce((sum, r) => sum + r.added, 0),
    reasons: results.map((r) => r.reason).filter(Boolean),
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message?.type) {
    case 'PING':
      sendResponse({ ok: true });
      return false;

    case 'REQUEST_MORE_CONTENT':
      // Async reply: returning true keeps the channel open.
      collectAll().then((result) => sendResponse({ ok: true, ...result }));
      return true;

    default:
      return false;
  }
});
