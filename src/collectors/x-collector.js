/**
 * X (twitter.com) collector.
 *
 * Selectors are semantic `data-testid` attributes, never generated class
 * names — see AGENTS.md. The page functions below are injected and so must
 * stay self-contained.
 */
import { BaseCollector } from './base-collector.js';
import { makeItem } from '../core/schema.js';

export const X_URL_PATTERNS = ['https://x.com/*', 'https://twitter.com/*'];

/** Injected: a composer only exists for a signed-in session. */
function isLoggedIn() {
  return Boolean(
    document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]') ||
      document.querySelector('[data-testid="tweetButtonInline"]') ||
      document.querySelector('[data-testid="AppTabBar_Home_Link"]'),
  );
}

/** Injected: read the rendered timeline into plain objects. */
function extractVisibleItems() {
  const posts = [];

  for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
    try {
      // Promoted posts are ads: skip rather than broadcast them.
      if (article.querySelector('[data-testid="placementTracking"]')) continue;

      const timeEl = article.querySelector('time[datetime]');
      const link = timeEl ? timeEl.closest('a[href*="/status/"]') : null;

      const nameEl = article.querySelector('[data-testid="User-Name"]');
      const nameLines = nameEl ? nameEl.innerText.split('\n').filter(Boolean) : [];

      const avatarEl =
        article.querySelector('[data-testid="Tweet-User-Avatar"] img') ||
        article.querySelector('img[src*="profile_images"]');

      const photoEl = article.querySelector('[data-testid="tweetPhoto"] img');
      const videoEl = article.querySelector('video');
      const textEl = article.querySelector('[data-testid="tweetText"]');

      posts.push({
        permalink: link ? link.href : null,
        text: textEl ? textEl.innerText : '',
        publishedAt: timeEl ? timeEl.getAttribute('datetime') : null,
        name: nameLines[0] || '',
        handle: nameLines.find((line) => line.startsWith('@')) || '',
        avatarUrl: avatarEl ? avatarEl.src : null,
        imageUrl: photoEl ? photoEl.src : null,
        videoUrl: videoEl ? videoEl.currentSrc || videoEl.src : null,
        videoPoster: videoEl ? videoEl.poster : null,
      });
    } catch {
      // One malformed card must not kill the batch.
    }
  }

  return posts;
}

/** Status id out of a permalink; this is what makes ids stable for dedup. */
export function statusIdFrom(permalink) {
  const match = /\/status\/(\d+)/.exec(permalink ?? '');
  return match ? match[1] : null;
}

/**
 * Raw scrape → MediaItem. Pure, and where the awkward cases are handled.
 * Returns null for anything not worth queueing.
 */
export function normalizeXPost(raw, now = Date.now()) {
  const statusId = statusIdFrom(raw?.permalink);
  // No permalink means no stable id, so dedup could not work. Drop it.
  if (!statusId) return null;

  const media = [];
  if (raw.videoUrl || raw.videoPoster) {
    // X serves timeline video as MediaSource blobs, which are useless outside
    // that page. Fall back to the poster so the card still shows something.
    const playable = raw.videoUrl && !raw.videoUrl.startsWith('blob:');
    if (playable) {
      media.push({ type: 'video', url: raw.videoUrl, aspectRatio: null });
    } else if (raw.videoPoster) {
      media.push({ type: 'image', url: raw.videoPoster, aspectRatio: null });
    }
  } else if (raw.imageUrl) {
    media.push({ type: 'image', url: raw.imageUrl, aspectRatio: null });
  }

  const text = (raw.text ?? '').trim();
  if (!text && !media.length) return null;

  return makeItem({
    id: `x_${statusId}`,
    platform: 'x',
    author: {
      name: raw.name ?? '',
      handle: raw.handle ?? '',
      avatarUrl: raw.avatarUrl ?? null,
    },
    text,
    media,
    publishedAt: raw.publishedAt ?? null,
    originalUrl: raw.permalink,
    collectedAt: now,
  });
}

export class XCollector extends BaseCollector {
  constructor() {
    super({
      platform: 'x',
      urlPatterns: X_URL_PATTERNS,
      openUrl: 'https://x.com/home',
      page: { isLoggedIn, extractVisibleItems },
    });
  }

  normalize(raw, now = Date.now()) {
    return normalizeXPost(raw, now);
  }
}
