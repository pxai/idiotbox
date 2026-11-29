import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeItem } from '../src/core/schema.js';
import {
  DEFAULT_TIMING,
  dwellFor,
  needsRefill,
  nextUnplayedIndex,
  playedToReport,
  progressRatio,
  readingTimeMs,
  stepIndex,
  unplayedCount,
  wordCount,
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
  // `text` is now the floor for a card with barely any words on it, not a
  // fixed duration: how long a text card holds the stage depends on how much
  // there is to read.
  const instant = { ...DEFAULT_TIMING, text: 1234, settleMs: 0, wordsPerMinute: 100_000 };
  assert.equal(dwellFor({ text: 'Hi.' }, instant).durationMs, 1234);
  assert.equal(dwellFor(item([]), { ...DEFAULT_TIMING, textCap: 2000 }).durationMs, 2000);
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

/* ---- reading time ------------------------------------------------------ */

const words = (n) => ({ text: 'word '.repeat(n).trim() });

test('a longer post gets longer on screen', () => {
  // The bug this fixes: every text card held the stage for the same 8s, so a
  // one-line post dragged and a long one left before you had finished.
  const short = dwellFor(words(5)).durationMs;
  const medium = dwellFor(words(40)).durationMs;
  const long = dwellFor(words(120)).durationMs;
  assert.ok(short < medium, `${short} < ${medium}`);
  assert.ok(medium < long, `${medium} < ${long}`);
});

test('a short phrase still gets a readable floor', () => {
  assert.equal(dwellFor({ text: 'Ship it.' }).durationMs, DEFAULT_TIMING.text);
  assert.equal(dwellFor({ text: '' , media: [] }).durationMs, DEFAULT_TIMING.text);
});

test('one very long post cannot stall the channel', () => {
  assert.equal(dwellFor(words(5000)).durationMs, DEFAULT_TIMING.textCap);
});

test('the title counts as reading, because it is read too', () => {
  const withTitle = dwellFor({ title: 'word '.repeat(40), text: 'word '.repeat(40) }).durationMs;
  const without = dwellFor({ text: 'word '.repeat(40) }).durationMs;
  assert.ok(withTitle > without);
});

test('a captioned image gets the longer of looking and reading', () => {
  const item = (text) => ({ text, media: [{ type: 'image', url: 'https://x/i.jpg' }] });
  // A bare picture keeps its base time...
  assert.equal(dwellFor(item('')).durationMs, DEFAULT_TIMING.image);
  // ...and a wordy one gets long enough to read.
  assert.ok(dwellFor(item('word '.repeat(100))).durationMs > DEFAULT_TIMING.image);
});

test('video still waits for the end, whatever the caption says', () => {
  const item = { text: 'word '.repeat(200), media: [{ type: 'video', url: 'https://x/v.mp4' }] };
  assert.deepEqual(dwellFor(item), { waitForEnd: true, durationMs: null, capMs: DEFAULT_TIMING.videoCap });
});

test('reading speed is configurable', () => {
  const slow = readingTimeMs(words(100), { wordsPerMinute: 80 });
  const fast = readingTimeMs(words(100), { wordsPerMinute: 320 });
  assert.ok(slow > fast);
});

test('wordCount handles the junk cases', () => {
  assert.equal(wordCount('  two  words  '), 2);
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount(null), 0);
  assert.equal(wordCount(undefined), 0);
});

/* ---- not showing the same card twice ----------------------------------- */

const q = (...ids) => ids.map((id) => ({ id }));

test('forward means the next card you have not seen', () => {
  assert.equal(nextUnplayedIndex(q('a', 'b', 'c'), 0, new Set(['a'])), 1);
});

test('cards already shown are skipped, not shown again', () => {
  // The channel wraps, so without this it walks back over what it has just
  // played while fresh posts sit further down the queue.
  assert.equal(nextUnplayedIndex(q('a', 'b', 'c', 'd'), 0, new Set(['a', 'b', 'c'])), 3);
});

test('a card missed behind the playhead is still found', () => {
  assert.equal(nextUnplayedIndex(q('a', 'b', 'c'), 2, new Set(['b', 'c'])), 0);
});

test('nothing unplayed says so, rather than repeating silently', () => {
  assert.equal(nextUnplayedIndex(q('a', 'b'), 0, new Set(['a', 'b'])), -1);
  assert.equal(nextUnplayedIndex([], 0, new Set()), -1);
  assert.equal(nextUnplayedIndex(undefined, 0, new Set()), -1);
});

test('unplayedCount is what the worker decides on', () => {
  assert.equal(unplayedCount(q('a', 'b', 'c'), new Set(['a'])), 2);
  assert.equal(unplayedCount(q('a'), new Set(['a'])), 0);
  assert.equal(unplayedCount(q('a', 'b'), new Set()), 2);
  assert.equal(unplayedCount(undefined, new Set()), 0);
});

test('the card on screen is held back from the played report', () => {
  // The worker drops played cards from the queue, and replies arrive a page
  // load later — so reporting the card being watched as played meant it was
  // the one card that could never be given comments.
  assert.deepEqual(playedToReport(['a', 'b', 'c'], 'c'), { report: ['a', 'b'], hold: ['c'] });
});

test('once the channel moves on, it is reported like any other', () => {
  assert.deepEqual(playedToReport(['c'], 'd'), { report: ['c'], hold: [] });
  assert.deepEqual(playedToReport([], 'c'), { report: [], hold: [] });
  assert.deepEqual(playedToReport(undefined, null), { report: [], hold: [] });
});
