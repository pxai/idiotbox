import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  MAX_SUBREDDITS,
  cleanSubreddit,
  parseSubreddits,
  resolveSettings,
} from '../src/core/settings.js';
import { DEFAULT_SUBREDDITS } from '../src/collectors/reddit-collector.js';

/* ---- the shape --------------------------------------------------------- */

test('nothing stored yet gives the defaults', () => {
  assert.deepEqual(resolveSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings('corrupt'), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings({}), DEFAULT_SETTINGS);
});

test('a setting someone changed survives the trip', () => {
  const resolved = resolveSettings({
    sources: { x: false },
    timing: { image: 15_000 },
    feed: { targetQueue: 60 },
    layout: { replies: 'left' },
  });
  assert.equal(resolved.sources.x, false);
  assert.equal(resolved.timing.image, 15_000);
  assert.equal(resolved.feed.targetQueue, 60);
  assert.equal(resolved.layout.replies, 'left');
});

test('the rest of a section is untouched when one field changes', () => {
  const resolved = resolveSettings({ timing: { image: 15_000 } });
  assert.equal(resolved.timing.videoCap, DEFAULT_SETTINGS.timing.videoCap);
  assert.deepEqual(resolved.sources, DEFAULT_SETTINGS.sources);
});

/* ---- limits that are not preferences ----------------------------------- */

test('pacing cannot be turned up past what is polite', () => {
  // These decide whether Idiotbox is a nuisance to someone else's site, so
  // the answer cannot be "whatever the slider allows".
  const resolved = resolveSettings({
    feed: { minGapMs: 0, maxPerMinute: 999, maxPerHour: 10_000 },
  });
  assert.equal(resolved.feed.minGapMs, LIMITS['feed.minGapMs'][0]);
  assert.equal(resolved.feed.maxPerMinute, LIMITS['feed.maxPerMinute'][1]);
  assert.equal(resolved.feed.maxPerHour, LIMITS['feed.maxPerHour'][1]);
});

test('a value below its floor is raised, not rejected', () => {
  assert.equal(resolveSettings({ timing: { text: 1 } }).timing.text, LIMITS['timing.text'][0]);
});

test('junk falls back to the default rather than breaking playback', () => {
  const resolved = resolveSettings({
    timing: { text: 'ages', image: null, videoCap: NaN },
    feed: { maxPerMinute: {} },
  });
  assert.equal(resolved.timing.text, DEFAULT_SETTINGS.timing.text);
  assert.equal(resolved.timing.image, DEFAULT_SETTINGS.timing.image);
  assert.equal(resolved.timing.videoCap, DEFAULT_SETTINGS.timing.videoCap);
  assert.equal(resolved.feed.maxPerMinute, DEFAULT_SETTINGS.feed.maxPerMinute);
});

test('a cap below its floor is lifted to meet it', () => {
  // Otherwise every card holds for the floor and a long post is never
  // given longer, which is neither value's meaning.
  const resolved = resolveSettings({ timing: { text: 18_000, textCap: 6_000 } });
  assert.equal(resolved.timing.textCap, 18_000);
});

test('an unknown source is ignored', () => {
  const resolved = resolveSettings({ sources: { myspace: true } });
  assert.equal(resolved.sources.myspace, undefined);
  assert.deepEqual(Object.keys(resolved.sources), Object.keys(DEFAULT_SETTINGS.sources));
});

test('a non-boolean source keeps the default', () => {
  assert.equal(resolveSettings({ sources: { x: 'yes' } }).sources.x, true);
});

/* ---- subreddits -------------------------------------------------------- */

test('a subreddit list can be typed however people type lists', () => {
  assert.deepEqual(parseSubreddits('r/Science, askreddit\n /r/videos'), [
    'Science',
    'askreddit',
    'videos',
  ]);
});

test('the same subreddit twice is one subreddit', () => {
  assert.deepEqual(parseSubreddits('science r/Science SCIENCE'), ['science']);
});

test('a name that is not a subreddit is dropped', () => {
  // Note "bad name!" is two tokens, and `bad` is a perfectly good name.
  assert.deepEqual(parseSubreddits('ok bad name! ../etc a'), ['ok', 'bad']);
  assert.equal(cleanSubreddit('r/with-dash'), null);
  assert.equal(cleanSubreddit(''), null);
  assert.equal(cleanSubreddit(null), null);
});

test('the rotation is capped — it is a channel, not a reader', () => {
  const many = Array.from({ length: 40 }, (_, i) => `sub${i}`).join(' ');
  assert.equal(parseSubreddits(many).length, MAX_SUBREDDITS);
});

test('emptying the list restores the defaults rather than silencing Reddit', () => {
  // An empty list would leave Reddit with no topics at all.
  assert.deepEqual(resolveSettings({ reddit: { subreddits: [] } }).reddit.subreddits, [
    ...DEFAULT_SUBREDDITS,
  ]);
  assert.deepEqual(resolveSettings({ reddit: { subreddits: '!!!' } }).reddit.subreddits, [
    ...DEFAULT_SUBREDDITS,
  ]);
});

test('every default survives its own validation', () => {
  // A default outside its own limits would be clamped on first read, which
  // is the kind of thing nobody notices for months.
  assert.deepEqual(resolveSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
});
