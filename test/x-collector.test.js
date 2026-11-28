import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidItem } from '../src/core/schema.js';
import {
  normalizeXPost,
  normalizeXReply,
  statusIdFrom,
  XCollector,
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
