/**
 * Reddit collector.
 *
 * Reddit's current front end renders each post as a `<shreddit-post>` custom
 * element whose attributes carry everything we need — no class names, no
 * guessing at text nodes. That makes it the most stable surface on the page.
 */
import { BaseCollector } from './base-collector.js';
import { makeItem } from '../core/schema.js';

export const REDDIT_URL_PATTERNS = ['https://www.reddit.com/*', 'https://reddit.com/*'];

/**
 * Injected.
 *
 * Note the name is inherited from the contract: what it really answers is
 * "can this page give us a feed?". Reddit serves one to signed-out visitors
 * too, so refusing to collect without a session would be wrong — a rendered
 * post is reason enough.
 */
function isLoggedIn() {
  const app = document.querySelector('shreddit-app');
  if (app && app.getAttribute('user-logged-in') === 'true') return true;
  return Boolean(document.querySelector('shreddit-post'));
}

/** Injected: read every rendered post element into a plain object. */
function extractVisibleItems() {
  const posts = [];

  for (const post of document.querySelectorAll('shreddit-post')) {
    try {
      // Promoted posts carry this attribute; skip them.
      if (post.hasAttribute('promoted')) continue;

      const image = post.querySelector('img[src*="redd.it"], img[src*="redditmedia"]');

      posts.push({
        id: post.getAttribute('id'),
        title: post.getAttribute('post-title'),
        author: post.getAttribute('author'),
        subreddit: post.getAttribute('subreddit-prefixed-name'),
        permalink: post.getAttribute('permalink'),
        contentHref: post.getAttribute('content-href'),
        postType: post.getAttribute('post-type'),
        createdAt: post.getAttribute('created-timestamp'),
        thumbnail: image ? image.src : null,
      });
    } catch {
      // One malformed card must not kill the batch.
    }
  }

  return posts;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif)(\?|$)/i;

/** Absolute url from Reddit's relative permalinks. */
export function absoluteUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  return `https://www.reddit.com${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Raw scrape → MediaItem. Pure; returns null for anything not worth queueing.
 */
export function normalizeRedditPost(raw, now = Date.now()) {
  const permalink = absoluteUrl(raw?.permalink);
  if (!permalink) return null;

  // `t3_abc123` is Reddit's own stable fullname; fall back to the permalink.
  const id = raw.id || permalink;

  const media = [];
  const href = raw.contentHref ?? '';
  const isGif = /\.gif(\?|$)/i.test(href);

  if (raw.postType === 'image' && IMAGE_EXTENSIONS.test(href)) {
    media.push({ type: isGif ? 'gif' : 'image', url: href, aspectRatio: null });
  } else if (raw.postType === 'video' || /v\.redd\.it/.test(href)) {
    // v.redd.it serves DASH/HLS, which a plain <video> cannot play, and
    // bundling a player is not worth it. Show the thumbnail instead.
    if (raw.thumbnail) media.push({ type: 'image', url: raw.thumbnail, aspectRatio: null });
  } else if (IMAGE_EXTENSIONS.test(href)) {
    media.push({ type: isGif ? 'gif' : 'image', url: href, aspectRatio: null });
  } else if (raw.thumbnail) {
    media.push({ type: 'image', url: raw.thumbnail, aspectRatio: null });
  }

  // Reddit gives a real headline, so it goes in `title` and the player renders
  // it as one. Self-text is not collected yet — see TASKS.md.
  const title = (raw.title ?? '').trim();
  if (!title && !media.length) return null;

  return makeItem({
    id: `reddit_${id}`,
    platform: 'reddit',
    author: {
      // The subreddit reads better than the username on a 10-foot screen,
      // so it takes the headline slot and the user goes underneath.
      name: raw.subreddit ?? '',
      handle: raw.author ? `u/${raw.author}` : '',
      avatarUrl: null,
    },
    title,
    text: '',
    media,
    publishedAt: raw.createdAt ?? null,
    originalUrl: permalink,
    collectedAt: now,
  });
}

export class RedditCollector extends BaseCollector {
  constructor() {
    super({
      platform: 'reddit',
      urlPatterns: REDDIT_URL_PATTERNS,
      openUrl: 'https://www.reddit.com/',
      page: { isLoggedIn, extractVisibleItems },
    });
  }

  normalize(raw, now = Date.now()) {
    return normalizeRedditPost(raw, now);
  }
}
