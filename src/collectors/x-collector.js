/**
 * X (twitter.com) collector.
 *
 * Selectors are semantic `data-testid` attributes, never generated class
 * names — see AGENTS.md. The page functions below are injected and so must
 * stay self-contained.
 */
import { BaseCollector } from './base-collector.js';
import { makeItem } from '../core/schema.js';
import { parseCount } from '../core/replies.js';

export const X_URL_PATTERNS = ['https://x.com/*', 'https://twitter.com/*'];

export const X_TRENDS_URL = 'https://x.com/explore/tabs/trending';

/**
 * Search, sorted by Top rather than Latest: the point of searching a trend is
 * the posts people actually engaged with, not the newest thing posted.
 */
export function trendSearchUrl(trend) {
  const query = typeof trend === 'string' ? trend.trim() : '';
  if (!query) return null;
  return `https://x.com/search?q=${encodeURIComponent(query)}&f=top`;
}

/**
 * Trend labels as scraped, cleaned up.
 *
 * The cell text arrives as several lines and only one of them is a search
 * term. Read live off the trending page, a cell looks like:
 *
 *     ["1", "·", "Sports · Trending", "Alavés", "Trending with Madrid"]
 *
 * The rank comes first, which is why this has to drop it: taking the first
 * surviving line meant the channel searched X for "1", "2", "3" and so on,
 * and trends — the whole mechanism for finding posts beyond one timeline —
 * brought back nothing worth playing.
 */
export function cleanTrendName(lines) {
  const candidates = (lines ?? [])
    .map((line) => (typeof line === 'string' ? line.trim() : ''))
    .filter(Boolean)
    // "4,215 posts" / "182K posts"
    .filter((line) => !/^\d[\d.,]*\s*[KMB]?\s+(posts?|tweets?)$/i.test(line))
    // The position in the list: "1", "2", "3".
    .filter((line) => !/^\d+$/.test(line))
    // The separator between rank and category, on its own line.
    .filter((line) => !/^[·•|\-–—]+$/.test(line))
    // "Trending in Technology", "Sports · Trending", "Trending with ..."
    .filter((line) => !/trending/i.test(line))
    .filter((line) => !/^live$/i.test(line))
    // A bare category label on its own line.
    .filter(
      (line) =>
        !/^(entertainment|sports|politics|music|gaming|technology|business|news|only on x)$/i.test(
          line,
        ),
    );

  return candidates[0] ?? null;
}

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
      /*
       * An ad is a post with no timestamp.
       *
       * The `placementTracking` testid used to mark promoted posts, and
       * was used here to skip them. It does not mean that any more — X
       * puts it on ordinary posts, around the video player among other
       * things — so the filter was deleting the timeline instead of the
       * adverts. Counted live: six articles, five of them real posts,
       * five skipped.
       *
       * What a promoted post still lacks is a timestamp linking to its
       * own status, and that is also exactly what this collector needs,
       * so one check does both jobs.
       */
      const timeEl = article.querySelector('time[datetime]');
      if (!timeEl) continue;
      const link = timeEl ? timeEl.closest('a[href*="/status/"]') : null;

      const nameEl = article.querySelector('[data-testid="User-Name"]');
      const nameLines = nameEl ? nameEl.innerText.split('\n').filter(Boolean) : [];

      const avatarEl =
        article.querySelector('[data-testid="Tweet-User-Avatar"] img') ||
        article.querySelector('img[src*="profile_images"]');

      // The picture is not always a `tweetPhoto`. A post whose body is a
      // link shows its image as a preview card — which reads as "a tweet
      // with text and a picture" to anyone watching, and was being dropped.
      // Counted on a live timeline: the old lookup found 4 of 6 posts with
      // media, this finds 6.
      const photoEl =
        article.querySelector('[data-testid="tweetPhoto"] img') ||
        article.querySelector('[data-testid^="card.layout"] img') ||
        [...article.querySelectorAll('img')].find((img) => {
          try {
            const url = new URL(img.src);
            return url.hostname === 'pbs.twimg.com' && !url.pathname.includes('profile_images');
          } catch {
            return false;
          }
        }) ||
        null;

      const videoEl = article.querySelector('video');
      const textEl = article.querySelector('[data-testid="tweetText"]');

      // Same source as a reply's counts: the action bar's aria-label, e.g.
      // "12 replies, 3 reposts, 45 likes, 7890 views".
      const group = article.querySelector('[role="group"][aria-label]');
      const likeButton = article.querySelector('[data-testid="like"], [data-testid="unlike"]');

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
        metricsLabel: group ? group.getAttribute('aria-label') : '',
        likeLabel: likeButton ? likeButton.getAttribute('aria-label') || '' : '',
      });
    } catch {
      // One malformed card must not kill the batch.
    }
  }

  return posts;
}

/**
 * Injected **in the page's own world**: the playable video behind each post.
 *
 * X plays timeline video from a `blob:` url — a MediaSource only the page
 * that made it can use — so the `<video>` element is no help. But the page
 * keeps the whole tweet in memory, and its React props carry the same
 * `video_info.variants` list X's own player picks from: plain mp4 files on
 * video.twimg.com, at several sizes. Measured on a live home timeline, every
 * post with a video had them (4 of 4); the two that did not were adverts,
 * which the collector drops anyway.
 *
 * Read only: this walks props the page already holds and changes nothing.
 * React's fiber is an expando on the DOM node, invisible from an isolated
 * content script, which is why this one runs in the page's world.
 *
 * @returns {Record<string, {variants: {url: string, bitrate: number|null}[],
 *           aspectRatio: number|null, poster: string|null, gif: boolean}>}
 *          keyed by status id
 */
function extractMediaSources() {
  const tweetOf = (article) => {
    const key = Object.keys(article).find((name) => name.startsWith('__reactFiber$'));
    let fiber = key ? article[key] : null;
    for (let depth = 0; fiber && depth < 40; depth += 1, fiber = fiber.return) {
      const tweet = fiber.memoizedProps?.tweet;
      if (tweet && typeof tweet === 'object') return tweet;
    }
    return null;
  };

  const sources = {};
  for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
    try {
      const link = article.querySelector('time[datetime]')?.closest('a[href*="/status/"]');
      const id = /\/status\/(\d+)/.exec(link?.href ?? '')?.[1];
      if (!id) continue;

      const tweet = tweetOf(article);
      if (!tweet) continue;

      // The video may belong to what this post reposts or quotes.
      const holders = [
        tweet,
        tweet.legacy,
        tweet.retweeted_status,
        tweet.retweeted_status?.legacy,
        tweet.quoted_status,
        tweet.quoted_status?.legacy,
      ].filter((holder) => holder && typeof holder === 'object');

      const media = holders
        .flatMap((holder) => holder.extended_entities?.media ?? [])
        .find((entry) => entry?.type === 'video' || entry?.type === 'animated_gif');
      if (!media) continue;

      const variants = (media.video_info?.variants ?? [])
        .filter((variant) => variant?.content_type === 'video/mp4' && typeof variant.url === 'string')
        .map((variant) => ({
          url: variant.url,
          bitrate: Number.isFinite(variant.bitrate) ? variant.bitrate : null,
        }));
      if (!variants.length) continue;

      const [width, height] = media.video_info?.aspect_ratio ?? [];
      sources[id] = {
        variants,
        aspectRatio: width > 0 && height > 0 ? width / height : null,
        poster: typeof media.media_url_https === 'string' ? media.media_url_https : null,
        gif: media.type === 'animated_gif',
      };
    } catch {
      // One odd post must not cost us the others' videos.
    }
  }

  return sources;
}

/**
 * Injected, on a post page: have the replies rendered yet?
 *
 * More than one article means the page has drawn something beyond the post
 * itself. X renders the post first and the thread a moment later, so asking
 * too early reads an empty thread.
 */
function isReady() {
  // Articles left over from the page we navigated away from are marked, and
  // do not count: otherwise the timeline we just left answers "ready".
  return (
    document.querySelectorAll('article[data-testid="tweet"]:not([data-idiotbox-stale])').length > 1
  );
}

/**
 * Injected, on a timeline or search page: has the feed drawn anything?
 *
 * `load` fires on the shell, not the feed. Measured on a cold search page,
 * the page reported complete with the account chrome rendered, logged in
 * and ready — and zero posts, which did not appear for another 660ms. A
 * collector that reads at that moment reads an empty page.
 */
/** Post-shaped things on the page, before any of our own filtering. */
function countCards() {
  return document.querySelectorAll('article[data-testid="tweet"]:not([data-idiotbox-stale])').length;
}

function isListReady() {
  return document.querySelectorAll('article[data-testid="tweet"]').length > 0;
}

/** Injected, on the trending page: every trend cell's text. */
function extractTopics() {
  const cells = document.querySelectorAll('[data-testid="trend"]');
  const trends = [];

  for (const cell of cells) {
    try {
      trends.push(cell.innerText.split('\n').filter(Boolean));
    } catch {
      // One odd cell must not cost us the rest.
    }
  }

  return trends;
}

/**
 * Injected, on a post page: the author's own continuations.
 *
 * A thread on X is the author replying to themselves, and the post page
 * lists those first, before everyone else. So the run of articles directly
 * under the post with the same handle is the rest of the post, and it ends
 * at the first other voice.
 */
function extractThread() {
  const handleOf = (article) => {
    const nameEl = article.querySelector('[data-testid="User-Name"]');
    const lines = nameEl ? nameEl.innerText.split('\n').filter(Boolean) : [];
    return lines.find((line) => line.startsWith('@')) || '';
  };

  const articles = [
    ...document.querySelectorAll('article[data-testid="tweet"]:not([data-idiotbox-stale])'),
  ];
  const author = articles.length ? handleOf(articles[0]) : '';
  if (!author) return [];

  const parts = [];
  for (const article of articles.slice(1)) {
    // An article with no handle at all is a separator or a placeholder, not
    // the end of the thread: stopping there would truncate it.
    const handle = handleOf(article);
    if (!handle) continue;
    if (handle !== author) break;

    try {
      const textEl = article.querySelector('[data-testid="tweetText"]');
      // Same three-step lookup as the timeline: a part of a thread can be a
      // link with a preview card just as a post can.
      const photoEl =
        article.querySelector('[data-testid="tweetPhoto"] img') ||
        article.querySelector('[data-testid^="card.layout"] img') ||
        [...article.querySelectorAll('img')].find((img) => {
          try {
            const url = new URL(img.src);
            return url.hostname === 'pbs.twimg.com' && !url.pathname.includes('profile_images');
          } catch {
            return false;
          }
        }) ||
        null;
      const videoEl = article.querySelector('video');

      parts.push({
        text: textEl ? textEl.innerText : '',
        imageUrl: photoEl ? photoEl.src : null,
        videoPoster: videoEl ? videoEl.poster : null,
      });
    } catch {
      // One malformed part must not cost us the rest of the thread.
    }
  }

  return parts;
}

/**
 * Injected, on a post page (`/<handle>/status/<id>`).
 *
 * The replies are the same `article[data-testid="tweet"]` elements as a
 * timeline, minus the first one, which is the post itself, and minus the
 * author's own continuations, which are the thread rather than replies to
 * it — they are shown as pages of the card instead.
 */
function extractReplies() {
  const handleOf = (article) => {
    const nameEl = article.querySelector('[data-testid="User-Name"]');
    const lines = nameEl ? nameEl.innerText.split('\n').filter(Boolean) : [];
    return lines.find((line) => line.startsWith('@')) || '';
  };

  const articles = [
    ...document.querySelectorAll('article[data-testid="tweet"]:not([data-idiotbox-stale])'),
  ];
  const author = articles.length ? handleOf(articles[0]) : '';
  const replies = [];

  // Skip index 0: that is the post being replied to.
  let stillInThread = Boolean(author);
  for (const article of articles.slice(1)) {
    if (stillInThread) {
      const handle = handleOf(article);
      if (handle && handle !== author) stillInThread = false;
      else if (handle) continue;
    }

    try {
      // Same story as the timeline: that testid is not an ad marker any
      // more, and filtering on it was dropping most replies — three of
      // four on a live post page, every one a real reply that happened to
      // contain a video. A missing timestamp still means "advert".
      if (!article.querySelector('time[datetime]')) continue;

      const textEl = article.querySelector('[data-testid="tweetText"]');
      if (!textEl) continue;

      const nameEl = article.querySelector('[data-testid="User-Name"]');
      const nameLines = nameEl ? nameEl.innerText.split('\n').filter(Boolean) : [];
      // One testid is a single point of failure. Every X avatar is served
      // from /profile_images/, which is the part that does not change.
      const avatarEl =
        article.querySelector('[data-testid="Tweet-User-Avatar"] img') ||
        article.querySelector('img[src*="profile_images"]');

      // The action bar's aria-label carries the counts in one string, e.g.
      // "12 replies, 3 reposts, 45 likes, 7890 views". Reading it beats
      // scraping each button's rendered text, which is abbreviated.
      const group = article.querySelector('[role="group"][aria-label]');
      const likeButton = article.querySelector('[data-testid="like"], [data-testid="unlike"]');

      replies.push({
        text: textEl.innerText,
        name: nameLines[0] || '',
        handle: nameLines.find((line) => line.startsWith('@')) || '',
        avatarUrl: avatarEl ? avatarEl.src : null,
        metricsLabel: group ? group.getAttribute('aria-label') : '',
        likeLabel: likeButton ? likeButton.getAttribute('aria-label') || '' : '',
      });
    } catch {
      // One malformed reply must not kill the rest.
    }
  }

  return replies;
}

/**
 * Pull one count out of an aria-label such as
 * "12 replies, 3 reposts, 45 likes, 7890 views".
 */
export function countFromLabel(label, word) {
  if (typeof label !== 'string') return null;
  const match = new RegExp(`([\\d.,]+[KMB]?)\\s+${word}`, 'i').exec(label);
  return match ? parseCount(match[1]) : null;
}

/**
 * Raw scraped thread parts → the pages the player shows. Pure.
 *
 * X serves timeline video as blobs that are useless outside the page, so a
 * part with video falls back to its poster, exactly as a post does.
 */
export function normalizeXThread(raw) {
  return (raw ?? [])
    .map((part) => {
      const media = [];
      if (part?.imageUrl) media.push({ type: 'image', url: part.imageUrl, aspectRatio: null });
      else if (part?.videoPoster) media.push({ type: 'image', url: part.videoPoster, aspectRatio: null });

      return { text: (part?.text ?? '').trim(), media };
    })
    .filter((part) => part.text || part.media.length);
}

/**
 * Likes, reposts and replies out of the action bar's labels. Pure.
 *
 * The group label carries all three; the like button's own label is the
 * fallback, because X leaves zero counts out of the group label.
 */
export function metricsFromLabels(metricsLabel, likeLabel) {
  const label = metricsLabel ?? '';
  return {
    likes: countFromLabel(label, 'likes?') ?? countFromLabel(likeLabel, 'likes?'),
    reposts: countFromLabel(label, 'reposts?'),
    replies: countFromLabel(label, 'repl(?:y|ies)'),
  };
}

/** Raw scraped reply → the shape the player's rails render. Pure. */
export function normalizeXReply(raw) {
  const text = (raw?.text ?? '').trim();
  if (!text) return null;

  const metrics = metricsFromLabels(raw.metricsLabel, raw.likeLabel);

  return {
    author: {
      name: raw.name ?? '',
      handle: raw.handle ?? '',
      avatarUrl: raw.avatarUrl ?? null,
    },
    text,
    metrics,
    // Likes are the signal a reader recognizes, and the one X always shows.
    score: metrics.likes,
  };
}

/**
 * Biggest file worth streaming to a television that never stops. 1080p on X
 * runs at about 10 Mbit/s; 720p at about 2 Mbit/s and looks fine from a sofa.
 */
export const MAX_VIDEO_BITRATE = 2_500_000;

/** Only X's own video host, over https: nothing else is played. */
function isXVideoUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'video.twimg.com';
  } catch {
    return false;
  }
}

/**
 * The mp4 to play out of X's variant list. Pure.
 *
 * The best one under the bitrate ceiling, or the smallest if every one is
 * over it. Null when there is nothing playable.
 */
export function pickVideoVariant(variants, maxBitrate = MAX_VIDEO_BITRATE) {
  const playable = (Array.isArray(variants) ? variants : [])
    .filter((variant) => isXVideoUrl(variant?.url))
    .map((variant) => ({ url: variant.url, bitrate: Number.isFinite(variant.bitrate) ? variant.bitrate : 0 }))
    .sort((a, b) => a.bitrate - b.bitrate);
  if (!playable.length) return null;

  const fits = playable.filter((variant) => variant.bitrate <= maxBitrate);
  return (fits.length ? fits[fits.length - 1] : playable[0]).url;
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
  // X serves timeline video as MediaSource blobs, which are useless outside
  // the page that made them. Anything else we found — the photo, or the
  // video's own poster frame — is a still we can show.
  //
  // This used to branch on "is there a video here" first, and a post whose
  // video had a blob url and no poster yet fell out of every branch with an
  // empty media array, picture and all. A post is never left with nothing
  // to show while there is a url in hand.
  const playableVideo = raw.videoUrl && !raw.videoUrl.startsWith('blob:');
  // The mp4 the page keeps behind its blob, when we could read it. Played
  // with its poster as a fallback should the file ever refuse to load.
  const source = raw.mediaSource;
  const mp4 = source ? pickVideoVariant(source.variants) : null;
  if (mp4) {
    media.push({
      // A GIF on X is a short silent mp4. It loops for a picture's time
      // rather than ending the card after two seconds.
      type: source.gif ? 'gif' : 'video',
      url: mp4,
      aspectRatio: Number.isFinite(source.aspectRatio) ? source.aspectRatio : null,
      poster: source.poster ?? raw.videoPoster ?? null,
    });
  } else if (playableVideo) {
    media.push({ type: 'video', url: raw.videoUrl, aspectRatio: null });
  } else if (raw.imageUrl) {
    media.push({ type: 'image', url: raw.imageUrl, aspectRatio: null });
  } else if (raw.videoPoster) {
    media.push({ type: 'image', url: raw.videoPoster, aspectRatio: null });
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
    metrics: metricsFromLabels(raw.metricsLabel, raw.likeLabel),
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
      // X draws a post's replies only for a page someone is looking at, and
      // our tab is never looked at. See `pageWake` in the base collector.
      drawsLazily: true,
      page: {
        isLoggedIn,
        extractVisibleItems,
        extractReplies,
        extractThread,
        extractTopics,
        isReady,
        isListReady,
        countCards,
        extractMediaSources,
      },
    });
  }

  /** Attach the video the page holds for this post, if it holds one. */
  enrich(raw, sources) {
    const id = statusIdFrom(raw?.permalink);
    const source = id && sources ? sources[id] : null;
    return source ? { ...raw, mediaSource: source } : raw;
  }

  normalize(raw, now = Date.now()) {
    return normalizeXPost(raw, now);
  }

  normalizeReply(raw) {
    return normalizeXReply(raw);
  }

  normalizeThread(raw) {
    return normalizeXThread(raw);
  }

  get topicsUrl() {
    return X_TRENDS_URL;
  }

  topicUrl(topic) {
    return trendSearchUrl(topic);
  }

  normalizeTopic(lines) {
    return cleanTrendName(lines);
  }
}
