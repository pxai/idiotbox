import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT,
  REPLY_SIDES,
  activeRails,
  resolveLayout,
  splitReplies,
} from '../src/core/layout.js';

const replies = (n) => Array.from({ length: n }, (_, i) => ({ text: `r${i + 1}` }));
const texts = (list) => list.map((r) => r.text);

test('defaults are returned for missing or junk storage', () => {
  assert.deepEqual(resolveLayout(undefined), DEFAULT_LAYOUT);
  assert.deepEqual(resolveLayout('nope'), DEFAULT_LAYOUT);
  assert.deepEqual(resolveLayout({}), DEFAULT_LAYOUT);
});

test('an unknown side falls back rather than blanking the screen', () => {
  assert.equal(resolveLayout({ replies: 'sideways' }).replies, DEFAULT_LAYOUT.replies);
});

test('every documented side is accepted', () => {
  for (const side of REPLY_SIDES) {
    assert.equal(resolveLayout({ replies: side }).replies, side);
  }
});

test('maxRepliesPerSide is clamped to something sane', () => {
  assert.equal(resolveLayout({ maxRepliesPerSide: -4 }).maxRepliesPerSide, 0);
  assert.equal(resolveLayout({ maxRepliesPerSide: 99 }).maxRepliesPerSide, 8);
  assert.equal(resolveLayout({ maxRepliesPerSide: 2.7 }).maxRepliesPerSide, 2);
  assert.equal(resolveLayout({ maxRepliesPerSide: 'two' }).maxRepliesPerSide, 3);
});

test('replies alternate across both rails in order', () => {
  const { left, right } = splitReplies(replies(4));
  assert.deepEqual(texts(left), ['r1', 'r3']);
  assert.deepEqual(texts(right), ['r2', 'r4']);
});

test('an odd count leaves the extra on the left', () => {
  const { left, right } = splitReplies(replies(3));
  assert.deepEqual(texts(left), ['r1', 'r3']);
  assert.deepEqual(texts(right), ['r2']);
});

test('both rails respect the per-side cap', () => {
  const { left, right } = splitReplies(replies(20), { ...DEFAULT_LAYOUT, maxRepliesPerSide: 2 });
  assert.equal(left.length, 2);
  assert.equal(right.length, 2);
});

test('a single side stacks instead of alternating', () => {
  assert.deepEqual(texts(splitReplies(replies(5), { replies: 'left' }).left), ['r1', 'r2', 'r3']);
  assert.deepEqual(splitReplies(replies(5), { replies: 'left' }).right, []);
  assert.deepEqual(texts(splitReplies(replies(5), { replies: 'right' }).right), ['r1', 'r2', 'r3']);
});

test('off means no replies anywhere', () => {
  const { left, right } = splitReplies(replies(4), { replies: 'off' });
  assert.deepEqual(left, []);
  assert.deepEqual(right, []);
});

test('a zero cap also means none', () => {
  const { left, right } = splitReplies(replies(4), { maxRepliesPerSide: 0 });
  assert.deepEqual(left, []);
  assert.deepEqual(right, []);
});

test('no replies is not an error', () => {
  assert.deepEqual(splitReplies([]), { left: [], right: [] });
  assert.deepEqual(splitReplies(undefined), { left: [], right: [] });
  assert.deepEqual(splitReplies('nope'), { left: [], right: [] });
});

test('activeRails follows the configured side', () => {
  assert.deepEqual(activeRails({ replies: 'both' }), { left: true, right: true });
  assert.deepEqual(activeRails({ replies: 'left' }), { left: true, right: false });
  assert.deepEqual(activeRails({ replies: 'right' }), { left: false, right: true });
  assert.deepEqual(activeRails({ replies: 'off' }), { left: false, right: false });
});
