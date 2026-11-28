import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeItem, validateItem, isValidItem, primaryMediaType } from '../src/core/schema.js';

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
  assert.ok(errors.includes('item must have text or at least one media entry'));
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
