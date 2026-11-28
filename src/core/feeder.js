/**
 * What to do next, and when it is allowed.
 *
 * The channel has to keep filling while it plays — a queue that is topped up
 * only when it runs dry gives you ten posts and then repeats. But "keep
 * filling" cannot mean "keep hitting the site". So the decision is one pure
 * function with two halves:
 *
 *   - **pacing**: a floor between actions and a ceiling per minute, which is
 *     what keeps this a polite visitor rather than a scraper;
 *   - **priority**: what is most worth doing right now, given how much is
 *     left to play and how stale the trends are.
 *
 * It decides; the service worker does. Nothing here touches chrome.* or the
 * network, so the pacing rules are testable without a browser.
 */

export const DEFAULT_FEED_POLICY = {
  /** No two actions closer together than this. */
  minGapMs: 15_000,
  /** Nor more than this many in any rolling minute. */
  maxPerMinute: 3,
  /**
   * Nor this many in an hour. The per-minute ceiling alone would permit 180
   * page loads an hour if the queue never filled; this is the backstop that
   * says no. In normal running the queue reaches `targetQueue` and the feeder
   * idles long before either ceiling matters.
   */
  maxPerHour: 60,
  /** Re-read trends after this long. */
  trendsTtlMs: 15 * 60_000,
  /** Below this many unplayed items, content beats everything else. */
  urgentRemaining: 4,
  /** Stop fetching content once the queue holds this much. */
  targetQueue: 40,
  /** Hard stop: never let the queue grow past this. */
  maxQueue: 200,
};

/** Actions the worker knows how to carry out. */
export const FEED_ACTIONS = ['trends', 'search', 'timeline', 'replies'];

const recentCount = (history, now, windowMs) =>
  (history ?? []).filter((entry) => now - entry.at < windowMs).length;

const lastAt = (history) =>
  (history ?? []).reduce((latest, entry) => Math.max(latest, entry.at), 0);

const lastOfType = (history, type) =>
  (history ?? [])
    .filter((entry) => entry.type === type)
    .reduce((latest, entry) => Math.max(latest, entry.at), 0);

/**
 * @param {object} state
 * @param {number} state.now
 * @param {boolean} state.playerWatching  nobody watching, nothing collected
 * @param {boolean} state.inFlight        one action at a time
 * @param {number} state.remaining        unplayed items left
 * @param {number} state.queueSize
 * @param {{names: string[], fetchedAt: number}} [state.trends]
 * @param {number} [state.trendCursor]    where the rotation got to
 * @param {boolean} [state.needsReplies]  an upcoming card has none yet
 * @param {Array<{type: string, at: number}>} [state.history]
 * @param {object} [policy]
 * @returns {{type: string, trend?: string, nextCursor?: number, reason?: string}|null}
 */
export function planNextAction(state, policy = DEFAULT_FEED_POLICY) {
  const {
    now = Date.now(),
    playerWatching = false,
    inFlight = false,
    remaining = 0,
    queueSize = 0,
    trends = null,
    trendCursor = 0,
    needsReplies = false,
    history = [],
  } = state ?? {};

  const rules = { ...DEFAULT_FEED_POLICY, ...policy };

  // --- pacing -----------------------------------------------------------
  if (!playerWatching) return null;
  if (inFlight) return null;
  if (now - lastAt(history) < rules.minGapMs) return null;
  if (recentCount(history, now, 60_000) >= rules.maxPerMinute) return null;
  if (recentCount(history, now, 3_600_000) >= rules.maxPerHour) return null;
  if (queueSize >= rules.maxQueue) return needsReplies ? { type: 'replies' } : null;

  // --- priority ---------------------------------------------------------
  const trendNames = trends?.names ?? [];
  const trendsStale = !trends?.fetchedAt || now - trends.fetchedAt > rules.trendsTtlMs;
  const hungry = remaining <= rules.urgentRemaining;
  const wantsContent = queueSize < rules.targetQueue;

  const nextTrend = () => {
    const cursor = trendNames.length ? trendCursor % trendNames.length : 0;
    return {
      type: 'search',
      trend: trendNames[cursor],
      nextCursor: cursor + 1,
    };
  };

  // Nearly dry: get something playable now. The timeline is one page load and
  // always has posts; a trend search is the fallback when it was just read.
  if (hungry) {
    const timelineAge = now - lastOfType(history, 'timeline');
    if (timelineAge > rules.minGapMs * 2) return { type: 'timeline', reason: 'running dry' };
    if (trendNames.length) return { ...nextTrend(), reason: 'running dry' };
    return { type: 'timeline', reason: 'running dry' };
  }

  // Trends are what stop the channel circling one timeline, so refresh them
  // before spending actions on more searches.
  if (trendsStale) return { type: 'trends' };

  // Replies matter for cards we are about to show, and the queue is healthy.
  if (needsReplies) return { type: 'replies' };

  if (wantsContent) {
    // Alternate: a trend search for breadth, the timeline for the accounts
    // this person actually follows.
    const searchAge = now - lastOfType(history, 'search');
    const timelineAge = now - lastOfType(history, 'timeline');
    if (trendNames.length && searchAge >= timelineAge) return nextTrend();
    return { type: 'timeline' };
  }

  // Queue is full enough and everything is current: do nothing. Idling is a
  // feature here, not a gap in the logic.
  return null;
}

/** Trim action history to what the pacing rules can still see (an hour). */
export function pruneHistory(history, now = Date.now(), windowMs = 3_600_000) {
  return (history ?? []).filter((entry) => now - entry.at < windowMs);
}
