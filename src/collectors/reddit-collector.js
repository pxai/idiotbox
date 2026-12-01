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
 * Reddit has no trends page. Subreddits are the equivalent — a fixed list we
 * already know, costing no page load to "discover". These are the defaults;
 * the settings page will let people choose their own.
 */
export const DEFAULT_SUBREDDITS = [
  'popular',
  'todayilearned',
  'science',
  'videos',
  'pics',
  'askreddit',
];

/**
 * Where to collect a subreddit's best posts.
 *
 * `/top/?t=day` rather than the subreddit's default sort, for the same reason
 * X searches ask for Top: the channel wants what people engaged with, and a
 * post with engagement is a post with replies worth showing.
 */
export function subredditUrl(name) {
  const clean = typeof name === 'string' ? name.trim().replace(/^\/?r\//i, '') : '';
  if (!clean || !/^[a-z0-9_]+$/i.test(clean)) return null;
  return `https://www.reddit.com/r/${clean}/top/?t=day`;
}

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
        score: post.getAttribute('score'),
        commentCount: post.getAttribute('comment-count'),
      });
    } catch {
      // One malformed card must not kill the batch.
    }
  }

  return posts;
}

/**
 * Injected, on a post page: the post's own body text.
 *
 * A listing shows a headline; the self-text only exists on the post page.
 * We are already here for the comments, so we may as well bring it back.
 */
function extractBody() {
  const post = document.querySelector('shreddit-post');
  const body = post?.querySelector('[slot="text-body"]');
  return body ? body.innerText : '';
}

/** Injected, on a post page: have the comments rendered yet? */
/** Injected: a listing is ready when at least one post is drawn. */
/** Post-shaped things on the page, before any of our own filtering. */
function countCards() {
  return document.querySelectorAll('shreddit-post').length;
}

function isListReady() {
  return Boolean(document.querySelector('shreddit-post'));
}

function isReady() {
  return Boolean(document.querySelector('shreddit-comment'));
}

/**
 * Injected, on a post page: top-level comments.
 *
 * `shreddit-comment` carries author, score and depth as attributes, which is
 * the same gift `shreddit-post` is. Only depth 0 is taken: a reply to a reply
 * reads as a non-sequitur without the comment it answers.
 */
function extractReplies() {
  const replies = [];

  for (const comment of document.querySelectorAll('shreddit-comment[depth="0"]')) {
    try {
      if (comment.hasAttribute('is-ad')) continue;

      const body = comment.querySelector('[slot="comment"]');

      replies.push({
        author: comment.getAttribute('author'),
        score: comment.getAttribute('score'),
        text: body ? body.innerText : '',
      });
    } catch {
      // One odd comment must not cost us the thread.
    }
  }

  return replies;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif)(\?|$)/i;

/** Absolute url from Reddit's relative permalinks. */
export function absoluteUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  return `https://www.reddit.com${path.startsWith('/') ? path : `/${path}`}`;
}

/** An attribute as an integer, or null when it is missing or not a number. */
function toInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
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
  // it as one. The body only exists on the post page, so it arrives later,
  // with the comments.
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
    text: (raw.body ?? '').trim(),
    media,
    // Net upvotes stand in for likes; Reddit has no reposts.
    metrics: {
      likes: toInt(raw.score),
      reposts: null,
      replies: toInt(raw.commentCount),
    },
    publishedAt: raw.createdAt ?? null,
    originalUrl: permalink,
    collectedAt: now,
  });
}

/**
 * A scraped comment → the reply shape the player ranks.
 *
 * Reddit's score is a net of up and down votes, so it can be negative. That
 * is worth keeping rather than clamping: a heavily downvoted comment should
 * sort below a silent one, and `rankReplies` puts nulls last for exactly the
 * case where we know nothing.
 */
export function normalizeRedditReply(raw) {
  const text = (raw?.text ?? '').trim();
  if (!text) return null;

  const parsed = Number.parseInt(raw?.score, 10);
  const score = Number.isFinite(parsed) ? parsed : null;

  return {
    author: {
      name: raw.author ? `u/${raw.author}` : '',
      handle: raw.author ? `u/${raw.author}` : '',
      avatarUrl: null,
    },
    text,
    metrics: { likes: score, reposts: null, replies: null },
    score,
  };
}

export class RedditCollector extends BaseCollector {
  constructor() {
    super({
      platform: 'reddit',
      urlPatterns: REDDIT_URL_PATTERNS,
      openUrl: 'https://www.reddit.com/',
      page: {
        isLoggedIn,
        extractVisibleItems,
        extractReplies,
        extractBody,
        isReady,
        isListReady,
        countCards,
      },
    });
  }

  normalize(raw, now = Date.now()) {
    return normalizeRedditPost(raw, now);
  }

  normalizeReply(raw) {
    return normalizeRedditReply(raw);
  }

  staticTopics() {
    return DEFAULT_SUBREDDITS;
  }

  topicUrl(topic) {
    return subredditUrl(topic);
  }
}
