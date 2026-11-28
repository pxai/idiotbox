/**
 * What to do when the page finds itself talking to a dead extension.
 *
 * Reloading the extension — which is exactly what you do to pick up a change
 * — permanently invalidates the context of every page already open. The page
 * keeps running, `chrome.runtime.id` goes undefined, and every message
 * throws. A player in that state replays its in-memory queue for ever while
 * the worker shows as inactive, which looks precisely like a channel that
 * refuses to renew.
 *
 * Reloading the page is the only way back to a live context, so the first
 * time this happens the player reconnects itself. A second time in quick
 * succession means the extension is gone rather than restarting, and a page
 * that reloads itself in a loop helps nobody.
 */

/** How long after a reconnect a second failure counts as "it is really gone". */
export const RECONNECT_WINDOW_MS = 30_000;

export const RECONNECTING = 'Idiotbox was reloaded. Reconnecting…';
export const GONE = 'Idiotbox was reloaded or removed. Close this tab and launch it again.';

/**
 * @param {{lastAttemptAt?: number|null, now?: number, windowMs?: number}} state
 * @returns {{action: 'reload'|'wait', message: string}}
 */
export function planReconnect({ lastAttemptAt = null, now = Date.now(), windowMs = RECONNECT_WINDOW_MS } = {}) {
  const tried = Number(lastAttemptAt);
  const recently = Number.isFinite(tried) && tried > 0 && now - tried < windowMs;

  return recently ? { action: 'wait', message: GONE } : { action: 'reload', message: RECONNECTING };
}
