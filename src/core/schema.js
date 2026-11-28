/**
 * Unified MediaItem schema. Every collector MUST emit this shape.
 * Pure module: no chrome.* access, so it is unit-testable under `node --test`.
 */

export const PLATFORMS = ['x', 'reddit', 'instagram'];
export const MEDIA_TYPES = ['image', 'video', 'gif', 'none'];

/**
 * @typedef {{type: 'image'|'video'|'gif'|'none', url: string|null, aspectRatio: number|null}} Media
 * @typedef {{name: string, handle: string, avatarUrl: string|null}} Author
 * @typedef {{id: string, platform: string, author: Author, text: string,
 *            media: Media[], publishedAt: string|null, originalUrl: string,
 *            collectedAt: number}} MediaItem
 */

/** Build a MediaItem, filling in defaults. Does not validate. */
export function makeItem({
  id,
  platform,
  author = {},
  text = '',
  media = [],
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
    text,
    media: media.map((m) => ({
      type: m.type ?? 'none',
      url: m.url ?? null,
      aspectRatio: m.aspectRatio ?? null,
    })),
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

  // Guard the access: scraped junk reaches this function with media missing.
  const hasMedia =
    Array.isArray(item.media) && item.media.some((m) => m?.type && m.type !== 'none');
  if (!item.text && !hasMedia) {
    errors.push('item must have text or at least one media entry');
  }

  return errors;
}

export function isValidItem(item) {
  return validateItem(item).length === 0;
}

/** Primary media type of an item, used by the player to pick a dwell time. */
export function primaryMediaType(item) {
  const m = item.media?.find((x) => x.type !== 'none');
  return m ? m.type : 'none';
}
