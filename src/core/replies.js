/**
 * Ranking replies by how valued they are.
 *
 * Pure. Platforms disagree on what a "like" is called and what they expose,
 * so a collector normalizes whatever it found into `score`; everything
 * downstream only sorts.
 */

/**
 * The value of a reply. Likes carry it, because every platform has some form
 * of them and they are the signal a reader recognizes. A reply the platform
 * gave no numbers for scores `null`, which is not the same as zero — it
 * sorts last rather than pretending to be unpopular.
 */
export function replyScore(reply) {
  if (Number.isFinite(reply?.score)) return reply.score;
  const likes = reply?.metrics?.likes;
  return Number.isFinite(likes) ? likes : null;
}

/**
 * Most valued first. Stable: replies that tie, or that have no numbers at
 * all, keep the order the page gave them, which is the platform's own idea
 * of relevance.
 *
 * @param {Array<object>} replies
 * @returns {object[]} a sorted copy
 */
export function rankReplies(replies) {
  const list = Array.isArray(replies) ? [...replies] : [];

  return list
    .map((reply, index) => ({ reply, index, score: replyScore(reply) }))
    .sort((a, b) => {
      if (a.score === b.score) return a.index - b.index;
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return b.score - a.score;
    })
    .map((entry) => entry.reply);
}

/** "1.2K" / "3,456" / "2M" as a number. Null when it is not a count at all. */
export function parseCount(text) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (typeof text !== 'string') return null;

  const match = /([\d.,]+)\s*([KMB])?/i.exec(text.trim());
  if (!match) return null;

  const digits = match[1].replace(/,/g, '');
  const value = Number.parseFloat(digits);
  if (!Number.isFinite(value)) return null;

  const multiplier = { k: 1e3, m: 1e6, b: 1e9 }[match[2]?.toLowerCase()] ?? 1;
  return Math.round(value * multiplier);
}

/** Short form for display: 1200 -> "1.2K". */
export function formatCount(value) {
  if (!Number.isFinite(value)) return '';
  if (value < 1000) return String(value);
  if (value < 1e6) return `${(value / 1e3).toFixed(value < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(value / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * Which cards to ask for replies about, most urgent first.
 *
 * The card on screen is included, and comes first. It used to be skipped on
 * the grounds that re-rendering it would restart its dwell — but the rails
 * can be refreshed on their own, and skipping it meant the first card of
 * every session, and every card whose fetch had not landed in time, stayed
 * bare for as long as you looked at it.
 *
 * @param {Array<object>} queue
 * @param {number} index the card on screen
 * @param {number} ahead how far forward to look
 * @returns {string[]} ids, nearest first
 */
export function cardsNeedingReplies(queue, index, ahead = 4) {
  if (!Array.isArray(queue)) return [];

  const wants = (item) =>
    item && !item.repliesFetchedAt && !item.replies?.length && Boolean(item.originalUrl);

  const ids = [];
  for (let step = 0; step <= ahead; step += 1) {
    const item = queue[index + step];
    if (!item) break;
    if (wants(item)) ids.push(item.id);
  }

  return ids;
}
