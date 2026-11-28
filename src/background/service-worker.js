/**
 * Background orchestrator.
 *
 * Milestone 1 scope: own the defaults and answer the player's handshake.
 * Collection (finding/opening platform tabs, injecting collectors, refilling
 * the queue) lands in Milestone 3 — see TASKS.md.
 */

const DEFAULT_SOURCES = { x: true, reddit: false, instagram: false };

chrome.runtime.onInstalled.addListener(async () => {
  const { sources } = await chrome.storage.local.get('sources');
  if (!sources) await chrome.storage.local.set({ sources: DEFAULT_SOURCES, queue: [] });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message?.type) {
    case 'PING':
      sendResponse({ ok: true });
      return false;

    case 'REQUEST_MORE_CONTENT':
      // TODO(Milestone 3): collect from enabled platform tabs and refill the queue.
      sendResponse({ ok: true, added: 0 });
      return false;

    default:
      return false;
  }
});
