import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FEED_POLICY, planNextAction, pruneHistory } from '../src/core/feeder.js';

const NOW = 1_800_000_000_000;

/** A healthy, watching, idle-but-hungry-for-breadth baseline. */
const state = (over = {}) => ({
  now: NOW,
  playerWatching: true,
  inFlight: false,
  remaining: 20,
  queueSize: 20,
  trends: { names: ['Trend A', 'Trend B', 'Trend C'], fetchedAt: NOW - 60_000 },
  trendCursor: 0,
  needsReplies: false,
  history: [],
  ...over,
});

/* ---- pacing: the half that keeps this polite --------------------------- */

test('nothing happens while nobody is watching', () => {
  assert.equal(planNextAction(state({ playerWatching: false, remaining: 0 })), null);
});

test('one action at a time', () => {
  assert.equal(planNextAction(state({ inFlight: true, remaining: 0 })), null);
});

test('a floor between actions, even when dry', () => {
  const history = [{ type: 'timeline', at: NOW - 1_000 }];
  assert.equal(planNextAction(state({ history, remaining: 0 })), null);
});

test('the floor lifts once enough time has passed', () => {
  const history = [{ type: 'timeline', at: NOW - DEFAULT_FEED_POLICY.minGapMs - 1 }];
  assert.ok(planNextAction(state({ history, remaining: 0 })));
});

test('a ceiling per rolling minute, even when dry', () => {
  const history = Array.from({ length: DEFAULT_FEED_POLICY.maxPerMinute }, (_, i) => ({
    type: 'search',
    at: NOW - 20_000 - i,
  }));
  assert.equal(planNextAction(state({ history, remaining: 0 })), null);
});

test('actions older than a minute no longer count against the ceiling', () => {
  const history = Array.from({ length: DEFAULT_FEED_POLICY.maxPerMinute }, (_, i) => ({
    type: 'search',
    at: NOW - 61_000 - i,
  }));
  assert.ok(planNextAction(state({ history, remaining: 0 })));
});

test('a full queue stops collection entirely', () => {
  assert.equal(planNextAction(state({ queueSize: DEFAULT_FEED_POLICY.maxQueue })), null);
});

test('a full queue still allows replies, which add nothing to it', () => {
  const plan = planNextAction(
    state({ queueSize: DEFAULT_FEED_POLICY.maxQueue, needsReplies: true }),
  );
  assert.equal(plan.type, 'replies');
});

/* ---- priority ---------------------------------------------------------- */

test('running dry beats everything else', () => {
  const plan = planNextAction(state({ remaining: 1, needsReplies: true, trends: null }));
  assert.equal(plan.type, 'timeline');
  assert.equal(plan.reason, 'running dry');
});

test('running dry falls back to a trend when the timeline was just read', () => {
  const history = [{ type: 'timeline', at: NOW - DEFAULT_FEED_POLICY.minGapMs - 1 }];
  const plan = planNextAction(state({ remaining: 0, history }));
  assert.equal(plan.type, 'search');
  assert.equal(plan.trend, 'Trend A');
});

test('stale trends are refreshed before more searching', () => {
  const trends = { names: ['Old'], fetchedAt: NOW - DEFAULT_FEED_POLICY.trendsTtlMs - 1 };
  assert.equal(planNextAction(state({ trends })).type, 'trends');
});

test('missing trends are fetched', () => {
  assert.equal(planNextAction(state({ trends: null })).type, 'trends');
});

test('replies come after content but before idling', () => {
  const plan = planNextAction(state({ needsReplies: true, queueSize: 10 }));
  assert.equal(plan.type, 'replies');
});

test('a healthy queue with current trends and no reply gaps does nothing', () => {
  // Idling is the correct answer, not a hole in the logic.
  const plan = planNextAction(state({ queueSize: DEFAULT_FEED_POLICY.targetQueue }));
  assert.equal(plan, null);
});

/* ---- trend rotation ---------------------------------------------------- */

test('searches rotate through the trends', () => {
  const first = planNextAction(state({ queueSize: 10 }));
  assert.equal(first.trend, 'Trend A');
  assert.equal(first.nextCursor, 1);

  const second = planNextAction(state({ queueSize: 10, trendCursor: first.nextCursor }));
  assert.equal(second.trend, 'Trend B');
});

test('the rotation wraps rather than running off the end', () => {
  const plan = planNextAction(state({ queueSize: 10, trendCursor: 7 }));
  assert.equal(plan.trend, 'Trend B');
});

test('search and timeline alternate for breadth', () => {
  const history = [{ type: 'search', at: NOW - 30_000 }];
  assert.equal(planNextAction(state({ queueSize: 10, history })).type, 'timeline');
});

test('with no trends available it falls back to the timeline', () => {
  const trends = { names: [], fetchedAt: NOW };
  assert.equal(planNextAction(state({ queueSize: 10, trends })).type, 'timeline');
});

/* ---- housekeeping ------------------------------------------------------ */

test('an hourly ceiling backstops the per-minute one', () => {
  // The per-minute rule alone would allow 180 page loads an hour.
  const history = Array.from({ length: DEFAULT_FEED_POLICY.maxPerHour }, (_, i) => ({
    type: 'search',
    at: NOW - 70_000 - i * 1_000,
  }));
  assert.equal(planNextAction(state({ history, remaining: 0 })), null);
});

test('the hourly ceiling lifts as actions age out', () => {
  const history = Array.from({ length: DEFAULT_FEED_POLICY.maxPerHour }, (_, i) => ({
    type: 'search',
    at: NOW - 3_600_001 - i,
  }));
  assert.ok(planNextAction(state({ history, remaining: 0 })));
});

test('pruneHistory keeps the hour the rules can still see', () => {
  const history = [
    { type: 'a', at: NOW - 10_000 },
    { type: 'b', at: NOW - 3_600_001 },
  ];
  assert.deepEqual(pruneHistory(history, NOW).map((e) => e.type), ['a']);
});

test('planNextAction tolerates being called with nothing', () => {
  assert.equal(planNextAction(undefined), null);
  assert.equal(planNextAction({}), null);
});
