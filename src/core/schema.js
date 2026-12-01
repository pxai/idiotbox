/**
 * Unified MediaItem schema. Every collector MUST emit this shape.
 * Pure module: no chrome.* access, so it is unit-testable under `node --test`.
 */

export const PLATFORMS = ['x', 'reddit', 'instagram'];
export const MEDIA_TYPES = ['image', 'video', 'gif', 'none'];

/**
 * @typedef {{type: 'image'|'video'|'gif'|'none', url: string|null, aspectRatio: number|null, poster?: string|null}} Media
 * @typedef {{name: string, handle: string, avatarUrl: string|null}} Author
 * @typedef {{likes: number|null, reposts: number|null, replies: number|null}} Metrics
 * @typedef {{author: Author, text: string, metrics: Metrics, score: number|null}} Reply
 * @typedef {{id: string, platform: string, author: Author, title: string|null,
 *            text: string, media: Media[], replies: Reply[], metrics: Metrics,
 *            publishedAt: string|null, originalUrl: string,
 *            collectedAt: number}} MediaItem
 *
 * `title` is a headline the platform gives the post (Reddit does, X does not).
 * It is rendered as a heading; `text` is the body, which the player justifies.
 * A title alone is enough content — plenty of Reddit posts are just a title.
 */

/**
 * Counts as the platform showed them. Null means "not shown", which is not
 * zero: Reddit has no reposts, and a count the page did not render is not
 * a post nobody liked.
 */
export function makeMetrics(metrics) {
  const count = (value) => (Number.isFinite(value) ? value : null);
  return {
    likes: count(metrics?.likes),
    reposts: count(metrics?.reposts),
    replies: count(metrics?.replies),
  };
}

/** Build a MediaItem, filling in defaults. Does not validate. */
export function makeItem({
  id,
  platform,
  author = {},
  title = null,
  text = '',
  media = [],
  replies = [],
  metrics = {},
  thread = [],
  repliesFetchedAt = null,
  publishedAt = null,
  originalUrl = '',
  collectedAt = Date.now(),
}) {
  return {
    id,
    platform,
    author: {
      name: author.name ?? '',
      handle: author.handle ?? '',
      avatarUrl: author.avatarUrl ?? null,
    },
    title,
    text,
    // The post's own likes, reposts and replies, shown under it.
    metrics: makeMetrics(metrics),
    // The author continuing their own post: pages of this card, not replies
    // to it. Normalized here so a thread from any collector looks the same.
    thread: (Array.isArray(thread) ? thread : []).map((part) => ({
      text: part?.text ?? '',
      media: Array.isArray(part?.media) ? part.media : [],
    })),
    media: media.map((m) => ({
      type: m.type ?? 'none',
      url: m.url ?? null,
      aspectRatio: m.aspectRatio ?? null,
      // A still for a video: shown while it loads, and instead of it if the
      // file will not play. Only present when there is one.
      ...(m.poster ? { poster: m.poster } : {}),
    })),
    replies: replies.map((reply) => ({
      author: {
        name: reply.author?.name ?? '',
        handle: reply.author?.handle ?? '',
        avatarUrl: reply.author?.avatarUrl ?? null,
      },
      text: reply.text ?? '',
      metrics: makeMetrics(reply.metrics),
      // How valued this reply is, for ranking. Null means the platform did
      // not say, which sorts last rather than as zero.
      score: Number.isFinite(reply.score) ? reply.score : null,
    })),
    // When replies were last looked for. Stops a post with no replies being
    // fetched again on every pass.
    repliesFetchedAt,
    publishedAt,
    originalUrl,
    collectedAt,
  };
}

/**
 * @param {any} item
 * @returns {string[]} list of problems; empty means valid
 */
export function validateItem(item) {
  const errors = [];
  if (!item || typeof item !== 'object') return ['item is not an object'];

  if (typeof item.id !== 'string' || !item.id) errors.push('id must be a non-empty string');
  if (!PLATFORMS.includes(item.platform)) errors.push(`platform must be one of ${PLATFORMS}`);
  if (typeof item.text !== 'string') errors.push('text must be a string');
  if (item.title != null && typeof item.title !== 'string') {
    errors.push('title must be a string or null');
  }
  if (typeof item.originalUrl !== 'string') errors.push('originalUrl must be a string');
  if (typeof item.collectedAt !== 'number') errors.push('collectedAt must be a number');

  if (!item.author || typeof item.author !== 'object') {
    errors.push('author must be an object');
  } else if (typeof item.author.name !== 'string') {
    errors.push('author.name must be a string');
  }

  if (!Array.isArray(item.media)) {
    errors.push('media must be an array');
  } else {
    item.media.forEach((m, i) => {
      if (!MEDIA_TYPES.includes(m?.type)) errors.push(`media[${i}].type must be one of ${MEDIA_TYPES}`);
      if (m?.type !== 'none' && !m?.url) errors.push(`media[${i}].url is required for type ${m?.type}`);
    });
  }

  if (item.replies != null && !Array.isArray(item.replies)) {
    errors.push('replies must be an array');
  }

  // Guard the access: scraped junk reaches this function with media missing.
  const hasMedia =
    Array.isArray(item.media) && item.media.some((m) => m?.type && m.type !== 'none');
  if (!item.text && !item.title && !hasMedia) {
    errors.push('item must have a title, text or at least one media entry');
  }

  return errors;
}

export function isValidItem(item) {
  return validateItem(item).length === 0;
}

/** Replies worth rendering: ones that actually have something to say. */
export function usableReplies(item) {
  return (item?.replies ?? []).filter((reply) => reply?.text?.trim());
}

/** Primary media type of an item, used by the player to pick a dwell time. */
export function primaryMediaType(item) {
  const m = item.media?.find((x) => x.type !== 'none');
  return m ? m.type : 'none';
}
