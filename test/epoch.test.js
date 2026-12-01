import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTOR_EPOCH, needsFlush } from '../src/core/epoch.js';

test('content from an older collector is flushed', () => {
  assert.equal(needsFlush(1, 2), true);
});

test('content from the current collector is kept', () => {
  assert.equal(needsFlush(2, 2), false);
  assert.equal(needsFlush(COLLECTOR_EPOCH), false);
});

test('an install from before this existed is flushed', () => {
  // The case that matters: queues full of cards with no pictures and no
  // replies, whose ids are in the seen list so they would never be re-read.
  assert.equal(needsFlush(undefined), true);
  assert.equal(needsFlush(null), true);
});

test('junk in storage is treated as untrusted', () => {
  assert.equal(needsFlush('2'), true);
  assert.equal(needsFlush({}), true);
});

test('the epoch moves forward when a collector changes what it produces', () => {
  // A reminder in test form: the number is the contract with stored content.
  // Changing a collector without changing this leaves the old cards playing.
  assert.ok(COLLECTOR_EPOCH >= 3);
  assert.equal(needsFlush(2), true);
  assert.equal(needsFlush(COLLECTOR_EPOCH), false);
});
