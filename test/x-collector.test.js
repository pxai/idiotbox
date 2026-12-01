import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidItem } from '../src/core/schema.js';
import {
  XCollector,
  cleanTrendName,
  normalizeXPost,
  normalizeXReply,
  normalizeXThread,
  statusIdFrom,
  trendSearchUrl,
} from '../src/collectors/x-collector.js';

const raw = {
  permalink: 'https://x.com/ada/status/1892347928374',
  text: '  hello from the timeline  ',
  publishedAt: '2026-11-28T15:00:00.000Z',
  name: 'Ada Lovelace',
  handle: '@ada',
  avatarUrl: 'https://pbs.twimg.com/profile_images/1.jpg',
  imageUrl: null,
  videoUrl: null,
  videoPoster: null,
};

test('statusIdFrom pulls the id out of a permalink', () => {
  assert.equal(statusIdFrom('https://x.com/ada/status/123'), '123');
  assert.equal(statusIdFrom('https://x.com/ada/status/123/photo/1'), '123');
  assert.equal(statusIdFrom('https://x.com/ada'), null);
  assert.equal(statusIdFrom(null), null);
  assert.equal(statusIdFrom(undefined), null);
});

test('a text post normalizes to a valid MediaItem', () => {
  const item = normalizeXPost(raw, 1795878000000);
  assert.equal(item.id, 'x_1892347928374');
  assert.equal(item.platform, 'x');
  assert.equal(item.text, 'hello from the timeline');
  assert.equal(item.author.handle, '@ada');
  assert.equal(item.originalUrl, raw.permalink);
  assert.equal(item.collectedAt, 1795878000000);
  assert.deepEqual(item.media, []);
  assert.ok(isValidItem(item));
});

test('ids are stable for the same post', () => {
  assert.equal(normalizeXPost(raw).id, normalizeXPost({ ...raw, text: 'edited' }).id);
});

test('a photo post carries image media', () => {
  const item = normalizeXPost({ ...raw, imageUrl: 'https://pbs.twimg.com/media/x.jpg' });
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://pbs.twimg.com/media/x.jpg', aspectRatio: null },
  ]);
});

test('a playable video becomes video media', () => {
  const item = normalizeXPost({ ...raw, videoUrl: 'https://video.twimg.com/a.mp4' });
  assert.equal(item.media[0].type, 'video');
  assert.equal(item.media[0].url, 'https://video.twimg.com/a.mp4');
});

test('a blob video falls back to its poster image', () => {
  const item = normalizeXPost({
    ...raw,
    videoUrl: 'blob:https://x.com/9f2c',
    videoPoster: 'https://pbs.twimg.com/poster.jpg',
  });
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://pbs.twimg.com/poster.jpg', aspectRatio: null },
  ]);
});

test('a blob video with no poster is dropped, not queued as broken media', () => {
  const item = normalizeXPost({ ...raw, text: '', videoUrl: 'blob:https://x.com/9f2c' });
  assert.equal(item, null);
});

test('a post with no permalink is dropped', () => {
  assert.equal(normalizeXPost({ ...raw, permalink: null }), null);
});

test('an empty post is dropped', () => {
  assert.equal(normalizeXPost({ ...raw, text: '   ' }), null);
});

test('missing author fields do not throw', () => {
  const item = normalizeXPost({ permalink: raw.permalink, text: 'hi' });
  assert.equal(item.author.name, '');
  assert.equal(item.author.avatarUrl, null);
  assert.ok(isValidItem(item));
});

test('XCollector exposes the platform contract', () => {
  const collector = new XCollector();
  assert.equal(collector.platform, 'x');
  assert.ok(collector.urlPatterns.includes('https://x.com/*'));
  assert.equal(typeof collector.page.isLoggedIn, 'function');
  assert.equal(typeof collector.page.extractVisibleItems, 'function');
  assert.equal(collector.normalize(raw).id, 'x_1892347928374');
});

test('injected page functions are self-contained (no module references)', () => {
  // They are serialized by chrome.scripting, so a free identifier would throw
  // in the page. Rebuilding them from source proves they close over nothing.
  const collector = new XCollector();
  for (const fn of Object.values(collector.page)) {
    const rebuilt = new Function(`return (${fn.toString()})`)();
    assert.equal(typeof rebuilt, 'function');
  }
});

test('a reply normalizes to author and text', () => {
  const reply = normalizeXReply({
    text: '  good thread  ',
    name: 'Grace Hopper',
    handle: '@grace',
    avatarUrl: 'https://pbs.twimg.com/profile_images/2.jpg',
  });
  assert.equal(reply.text, 'good thread');
  assert.equal(reply.author.name, 'Grace Hopper');
  assert.equal(reply.author.handle, '@grace');
});

test('an empty reply is dropped', () => {
  assert.equal(normalizeXReply({ text: '   ', name: 'A' }), null);
  assert.equal(normalizeXReply({}), null);
  assert.equal(normalizeXReply(null), null);
});

test('a reply with no author still renders', () => {
  const reply = normalizeXReply({ text: 'anonymous enough' });
  assert.equal(reply.author.name, '');
  assert.equal(reply.author.handle, '');
  assert.equal(reply.author.avatarUrl, null);
});

test('XCollector declares reply support and keeps it self-contained', () => {
  const collector = new XCollector();
  assert.equal(collector.supportsReplies, true);
  assert.equal(typeof new Function(`return (${collector.page.extractReplies.toString()})`)(), 'function');
});

/* ---- trends ------------------------------------------------------------ */

test('a trend cell yields its name, not its category or post count', () => {
  assert.equal(cleanTrendName(['Trending in Technology', 'Manifest V3', '4,215 posts']), 'Manifest V3');
  assert.equal(cleanTrendName(['Sports · Trending', '#ChampionsLeague', '182K posts']), '#ChampionsLeague');
  assert.equal(cleanTrendName(['Technology', 'WebAssembly', '1,002 posts']), 'WebAssembly');
  assert.equal(cleanTrendName(['LIVE', 'Election Night', '2.1M posts']), 'Election Night');
});

test('a cell with nothing usable yields null', () => {
  assert.equal(cleanTrendName(['12.5K posts']), null);
  assert.equal(cleanTrendName(['Trending in Politics']), null);
  assert.equal(cleanTrendName([]), null);
  assert.equal(cleanTrendName(undefined), null);
});

test('trend search asks for Top, not Latest', () => {
  // The point of searching a trend is what people engaged with.
  assert.equal(trendSearchUrl('WebAssembly'), 'https://x.com/search?q=WebAssembly&f=top');
});

test('trend search encodes hashtags and spaces', () => {
  assert.equal(trendSearchUrl('#Champions League'), 'https://x.com/search?q=%23Champions%20League&f=top');
});

test('an empty trend has no url', () => {
  assert.equal(trendSearchUrl('   '), null);
  assert.equal(trendSearchUrl(null), null);
});

test('XCollector offers topics by reading a published page', () => {
  const collector = new XCollector();
  assert.equal(collector.supportsTopics, true);
  assert.match(collector.topicsUrl, /^https:\/\/x\.com\//);
  assert.equal(collector.topicUrl('WebAssembly'), 'https://x.com/search?q=WebAssembly&f=top');
  assert.equal(typeof new Function(`return (${collector.page.extractTopics.toString()})`)(), 'function');
});

/* ---- trend cells as they really arrive --------------------------------- */

test('a trend cell starts with its rank, which is not the search term', () => {
  // Copied off the live trending page. Taking the first surviving line gave
  // "1", so the channel searched X for rank numbers and trends — the whole
  // mechanism for finding posts beyond one timeline — brought back nothing.
  assert.equal(cleanTrendName(['1', '·', 'Sports · Trending', 'Alavés', 'Trending with Madrid']), 'Alavés');
  assert.equal(cleanTrendName(['2', '·', 'Sports · Trending', 'Vinicius']), 'Vinicius');
  assert.equal(cleanTrendName(['3', '·', 'Trending in Spain', '#GHVIP28N']), '#GHVIP28N');
});

test('a number that is part of the trend is kept', () => {
  // Only a bare rank is dropped, not a trend that happens to contain digits.
  assert.equal(cleanTrendName(['7', '·', 'Trending', '2026 World Cup']), '2026 World Cup');
  assert.equal(cleanTrendName(['12', '·', 'Music · Trending', 'F1']), 'F1');
});

/* ---- threads ----------------------------------------------------------- */

test('thread parts keep their text and pick up an image', () => {
  const parts = normalizeXThread([
    { text: '  one  ', imageUrl: null, videoPoster: null },
    { text: 'two', imageUrl: 'https://pbs/i.jpg', videoPoster: null },
  ]);
  assert.equal(parts[0].text, 'one');
  assert.deepEqual(parts[0].media, []);
  assert.equal(parts[1].media[0].url, 'https://pbs/i.jpg');
});

test('a video part falls back to its poster, as a post does', () => {
  // X serves timeline video as blobs that are useless outside the page.
  const [part] = normalizeXThread([{ text: 'watch', videoPoster: 'https://pbs/p.jpg' }]);
  assert.equal(part.media[0].type, 'image');
  assert.equal(part.media[0].url, 'https://pbs/p.jpg');
});

test('parts with nothing in them are dropped', () => {
  assert.deepEqual(normalizeXThread([{ text: '   ' }, {}, null]), []);
  assert.deepEqual(normalizeXThread(undefined), []);
});

test('an image found on a preview card is media like any other', () => {
  // A post whose body is a link shows its picture as a preview card rather
  // than a tweetPhoto. It reads as "a tweet with text and a picture" to
  // anyone watching, and the collector used to drop it.
  const item = normalizeXPost({
    permalink: 'https://x.com/u/status/9',
    text: 'worth reading',
    imageUrl: 'https://pbs.twimg.com/card_img/9/abc?format=jpg&name=medium',
  });
  assert.equal(item.media.length, 1);
  assert.equal(item.media[0].type, 'image');
});

test('a post with a picture keeps it even when there is a video on the card', () => {
  // Measured on a live timeline: an article can hold a <video> whose src is
  // a blob and whose poster has not arrived yet. The old branch asked "is
  // there a video here" first, and that post fell out of every branch with
  // an empty media array — picture and all.
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/9',
    text: 'words and a picture',
    videoUrl: 'blob:https://x.com/abc',
    videoPoster: '',
    imageUrl: 'https://pbs.twimg.com/media/abc.jpg',
  });

  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://pbs.twimg.com/media/abc.jpg', aspectRatio: null },
  ]);
});

test('a playable video still wins over the still', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/9',
    text: 'clip',
    videoUrl: 'https://video.twimg.com/x.mp4',
    videoPoster: 'https://pbs.twimg.com/poster.jpg',
    imageUrl: 'https://pbs.twimg.com/poster.jpg',
  });
  assert.equal(item.media[0].type, 'video');
});

test('the poster is the fallback when there is no photo at all', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/9',
    text: 'clip',
    videoUrl: 'blob:https://x.com/abc',
    videoPoster: 'https://pbs.twimg.com/poster.jpg',
    imageUrl: null,
  });
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://pbs.twimg.com/poster.jpg', aspectRatio: null },
  ]);
});

test('a post carries its own likes, reposts and replies from the action bar', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/42',
    text: 'hello',
    metricsLabel: '1,204 replies, 3.1K reposts, 45K likes, 2M views',
  });
  assert.deepEqual(item.metrics, { likes: 45000, reposts: 3100, replies: 1204 });
});

test('a count X left out is null, and likes fall back to the like button', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/43',
    text: 'hello',
    metricsLabel: '',
    likeLabel: '7 Likes. Like',
  });
  assert.deepEqual(item.metrics, { likes: 7, reposts: null, replies: null });
});
