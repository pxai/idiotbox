import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidItem } from '../src/core/schema.js';
import {
  XCollector,
  cleanTrendName,
  normalizeXPost,
  normalizeXReply,
  normalizeXThread,
  pickVideoVariant,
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

const VARIANTS = [
  { url: 'https://video.twimg.com/v/320x568/a.mp4?tag=29', bitrate: 632000 },
  { url: 'https://video.twimg.com/v/720x1280/c.mp4?tag=29', bitrate: 2176000 },
  { url: 'https://video.twimg.com/v/1080x1920/d.mp4?tag=29', bitrate: 10368000 },
  { url: 'https://video.twimg.com/v/480x852/b.mp4?tag=29', bitrate: 950000 },
];

test('the video variant picked is the best one under the bitrate ceiling', () => {
  // The real list for a live post, shuffled: 1080p is 10 Mbit/s, 720p is 2.
  assert.equal(pickVideoVariant(VARIANTS), 'https://video.twimg.com/v/720x1280/c.mp4?tag=29');
});

test('when every variant is over the ceiling the smallest is picked', () => {
  assert.equal(
    pickVideoVariant(VARIANTS, 100_000),
    'https://video.twimg.com/v/320x568/a.mp4?tag=29',
  );
});

test('nothing but https on video.twimg.com is ever played', () => {
  assert.equal(
    pickVideoVariant([
      { url: 'http://video.twimg.com/v/a.mp4', bitrate: 1 },
      { url: 'https://evil.example/v/a.mp4', bitrate: 2 },
      { url: 'blob:https://x.com/123', bitrate: 3 },
      { url: 'not a url', bitrate: 4 },
    ]),
    null,
  );
  assert.equal(pickVideoVariant(undefined), null);
});

test('a post whose page holds the mp4 becomes a playable video with its poster', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/7',
    text: 'animals',
    videoUrl: 'blob:https://x.com/abc',
    videoPoster: 'https://pbs.twimg.com/thumb.jpg',
    mediaSource: { variants: VARIANTS, aspectRatio: 9 / 16, poster: 'https://pbs.twimg.com/p.jpg', gif: false },
  });
  assert.deepEqual(item.media, [
    {
      type: 'video',
      url: 'https://video.twimg.com/v/720x1280/c.mp4?tag=29',
      aspectRatio: 9 / 16,
      poster: 'https://pbs.twimg.com/p.jpg',
    },
  ]);
  assert.ok(isValidItem(item));
});

test('an X GIF is a looping gif card, not a two-second video', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/8',
    text: '',
    mediaSource: { variants: [VARIANTS[0]], aspectRatio: 1, poster: null, gif: true },
  });
  assert.equal(item.media[0].type, 'gif');
});

test('with no playable variant the post keeps its poster still, as before', () => {
  const item = normalizeXPost({
    permalink: 'https://x.com/a/status/9',
    text: 'hi',
    videoUrl: 'blob:https://x.com/abc',
    videoPoster: 'https://pbs.twimg.com/thumb.jpg',
    mediaSource: { variants: [{ url: 'blob:https://x.com/abc', bitrate: 1 }], gif: false },
  });
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://pbs.twimg.com/thumb.jpg', aspectRatio: null },
  ]);
});

test('the collector reads video sources in the page world and attaches them by status id', async () => {
  const calls = [];
  const answers = {
    extractVisibleItems: [
      { permalink: 'https://x.com/a/status/7', text: 'with video', videoUrl: 'blob:https://x.com/1' },
      { permalink: 'https://x.com/a/status/8', text: 'text only' },
    ],
    extractMediaSources: { 7: { variants: VARIANTS, aspectRatio: null, poster: null, gif: false } },
  };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, world }) => {
        calls.push([func.name, world ?? 'ISOLATED']);
        return [{ result: answers[func.name] }];
      },
    },
  };
  const items = await new XCollector().bindTo(1).extractVisibleItems();
  assert.deepEqual(calls, [
    ['extractVisibleItems', 'ISOLATED'],
    ['extractMediaSources', 'MAIN'],
  ]);
  assert.equal(items[0].media[0].type, 'video');
  assert.equal(items[1].media.length, 0);
});

test('a failure reading video sources costs the videos, not the batch', async () => {
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func }) => {
        if (func.name === 'extractMediaSources') throw new Error('frame went away');
        return [{ result: [{ permalink: 'https://x.com/a/status/7', text: 'still here' }] }];
      },
    },
  };
  const items = await new XCollector().bindTo(1).extractVisibleItems();
  assert.equal(items.length, 1);
});
