import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeItem,
  validateItem,
  isValidItem,
  primaryMediaType,
  usableReplies,
} from '../src/core/schema.js';

const base = {
  id: 'x_123',
  platform: 'x',
  author: { name: 'Ada', handle: '@ada', avatarUrl: 'https://img/a.png' },
  text: 'hello',
  originalUrl: 'https://x.com/ada/status/123',
};

test('makeItem fills defaults', () => {
  const item = makeItem({ id: 'x_1', platform: 'x', text: 'hi' });
  assert.equal(item.author.name, '');
  assert.equal(item.author.avatarUrl, null);
  assert.deepEqual(item.media, []);
  assert.equal(item.publishedAt, null);
  assert.equal(typeof item.collectedAt, 'number');
});

test('a text-only item is valid', () => {
  assert.ok(isValidItem(makeItem(base)));
});

test('an image item needs a url', () => {
  const bad = makeItem({ ...base, media: [{ type: 'image' }] });
  assert.deepEqual(validateItem(bad), ['media[0].url is required for type image']);
});

test('unknown platform is rejected', () => {
  const errors = validateItem(makeItem({ ...base, platform: 'tiktok' }));
  assert.ok(errors.some((e) => e.startsWith('platform must be')));
});

test('an empty item is rejected', () => {
  const errors = validateItem(makeItem({ id: 'x_1', platform: 'x' }));
  assert.ok(errors.includes('item must have a title, text or at least one media entry'));
});

test('primaryMediaType ignores none entries', () => {
  assert.equal(primaryMediaType(makeItem(base)), 'none');
  assert.equal(
    primaryMediaType(makeItem({ ...base, media: [{ type: 'none' }, { type: 'video', url: 'https://v' }] })),
    'video',
  );
});

test('validateItem tolerates junk', () => {
  assert.deepEqual(validateItem(null), ['item is not an object']);
  assert.deepEqual(validateItem('nope'), ['item is not an object']);
});

test('validateItem survives an item with no media array', () => {
  // Scraped junk arrives shaped like this; it must report, not throw.
  const errors = validateItem({
    id: 'x_1',
    platform: 'x',
    author: { name: 'a' },
    text: '',
    originalUrl: 'https://x.com/1',
    collectedAt: 1,
  });
  assert.ok(errors.includes('media must be an array'));
  assert.ok(errors.includes('item must have a title, text or at least one media entry'));
});

test('a title alone is enough content', () => {
  // Plenty of Reddit posts are a headline and nothing else.
  const item = makeItem({
    id: 'reddit_1',
    platform: 'reddit',
    title: 'A headline and nothing else',
    originalUrl: 'https://www.reddit.com/r/a/comments/1/',
  });
  assert.ok(isValidItem(item));
  assert.equal(item.text, '');
});

test('title defaults to null and must be a string when set', () => {
  assert.equal(makeItem({ id: 'x_1', platform: 'x', text: 'hi' }).title, null);
  const errors = validateItem(makeItem({ ...base, title: 42 }));
  assert.ok(errors.includes('title must be a string or null'));
});

test('replies default to an empty array and are normalized', () => {
  const item = makeItem({
    ...base,
    replies: [{ text: 'first', author: { name: 'Bob' } }, { text: 'second' }],
  });
  assert.equal(item.replies.length, 2);
  assert.equal(item.replies[0].author.name, 'Bob');
  assert.equal(item.replies[1].author.handle, '');
  assert.equal(item.replies[1].author.avatarUrl, null);
  assert.ok(isValidItem(item));
});

test('replies must be an array when present', () => {
  const errors = validateItem({ ...makeItem(base), replies: 'nope' });
  assert.ok(errors.includes('replies must be an array'));
});

test('usableReplies drops blank ones', () => {
  const item = makeItem({
    ...base,
    replies: [{ text: 'real' }, { text: '   ' }, { text: '' }],
  });
  assert.deepEqual(usableReplies(item).map((r) => r.text), ['real']);
});

test('usableReplies tolerates items with no replies', () => {
  assert.deepEqual(usableReplies(makeItem(base)), []);
  assert.deepEqual(usableReplies(null), []);
});

test('repliesFetchedAt defaults to null and round-trips', () => {
  assert.equal(makeItem(base).repliesFetchedAt, null);
  assert.equal(makeItem({ ...base, repliesFetchedAt: 42 }).repliesFetchedAt, 42);
});

test('makeItem normalizes post metrics and keeps unknown counts null', () => {
  const item = makeItem({ ...base, metrics: { likes: 5, reposts: 'many' } });
  assert.deepEqual(item.metrics, { likes: 5, reposts: null, replies: null });
  assert.deepEqual(makeItem(base).metrics, { likes: null, reposts: null, replies: null });
});
