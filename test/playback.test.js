import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeItem } from '../src/core/schema.js';
import {
  DEFAULT_TIMING,
  dwellFor,
  stepIndex,
  progressRatio,
  needsRefill,
} from '../src/core/playback.js';

const item = (media) =>
  makeItem({ id: 'x_1', platform: 'x', text: 'hello', originalUrl: 'https://x.com/1', media });

test('text-only cards hold for the text dwell time', () => {
  assert.deepEqual(dwellFor(item([])), {
    waitForEnd: false,
    durationMs: DEFAULT_TIMING.text,
    capMs: null,
  });
});

test('image and gif cards use their own dwell times', () => {
  assert.equal(dwellFor(item([{ type: 'image', url: 'https://i' }])).durationMs, DEFAULT_TIMING.image);
  assert.equal(dwellFor(item([{ type: 'gif', url: 'https://g' }])).durationMs, DEFAULT_TIMING.gif);
});

test('video cards wait for the ended event, with a cap', () => {
  const dwell = dwellFor(item([{ type: 'video', url: 'https://v' }]));
  assert.equal(dwell.waitForEnd, true);
  assert.equal(dwell.durationMs, null);
  assert.equal(dwell.capMs, DEFAULT_TIMING.videoCap);
});

test('timing can be overridden', () => {
  const dwell = dwellFor(item([]), { ...DEFAULT_TIMING, text: 1234 });
  assert.equal(dwell.durationMs, 1234);
});

test('stepIndex wraps both ways', () => {
  assert.equal(stepIndex(0, 3, 1), 1);
  assert.equal(stepIndex(2, 3, 1), 0);
  assert.equal(stepIndex(0, 3, -1), 2);
  assert.equal(stepIndex(1, 3, -1), 0);
});

test('stepIndex reports -1 for an empty queue', () => {
  assert.equal(stepIndex(0, 0, 1), -1);
  assert.equal(stepIndex(0, -1, 1), -1);
});

test('progressRatio clamps to 0..1', () => {
  assert.equal(progressRatio(0, 1000), 0);
  assert.equal(progressRatio(500, 1000), 0.5);
  assert.equal(progressRatio(5000, 1000), 1);
  assert.equal(progressRatio(-5, 1000), 0);
});

test('progressRatio is 0 when there is nothing to measure', () => {
  assert.equal(progressRatio(500, null), 0);
  assert.equal(progressRatio(500, 0), 0);
});

test('needsRefill fires below the threshold', () => {
  assert.equal(needsRefill(9), true);
  assert.equal(needsRefill(10), false);
  assert.equal(needsRefill(4, 5), true);
});
