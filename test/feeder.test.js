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
  topics: {
    items: [
      { platform: 'x', query: 'Trend A' },
      { platform: 'x', query: 'Trend B' },
      { platform: 'reddit', query: 'popular' },
    ],
    fetchedAt: NOW - 60_000,
  },
  topicCursor: 0,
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
  assert.equal(planNextAction(state({ remaining: DEFAULT_FEED_POLICY.maxQueue })), null);
});

test('a full queue still allows replies, which add nothing to it', () => {
  const plan = planNextAction(
    state({ remaining: DEFAULT_FEED_POLICY.maxQueue, needsReplies: true }),
  );
  assert.equal(plan.type, 'replies');
});

/* ---- the bug that made the channel repeat ------------------------------ */

test('a long-played queue still collects: what counts is what is unplayed', () => {
  // THE bug. "Have we collected enough" used to be measured against the
  // whole queue, which only ever grows because played cards stay in it. So
  // after the first forty posts the channel never collected again and
  // replayed the same cards for ever.
  const plan = planNextAction(state({ remaining: 6, queueSize: 5_000 }));
  assert.ok(plan, 'a queue full of already-seen cards is not a full queue');
  assert.ok(['timeline', 'search'].includes(plan.type), plan.type);
});

test('content comes before replies while the buffer is thin', () => {
  // Replies used to outrank content, and since there is almost always a card
  // without replies, almost every action went on replies instead of posts.
  const plan = planNextAction(state({ remaining: 8, needsReplies: true }));
  assert.ok(['timeline', 'search'].includes(plan.type), `got ${plan.type}`);
});

test('replies get their turn once there is enough to play', () => {
  const plan = planNextAction(state({ remaining: 25, needsReplies: true }));
  assert.equal(plan.type, 'replies');
});

test('replies never take two actions running', () => {
  // A reply is one page load for one card; a content action brings back a
  // dozen. Simulated over an hour, letting replies take every action they
  // wanted spent 49 of 60 on replies and left the channel empty for 36
  // minutes of it.
  const history = [{ type: 'replies', at: NOW - 20_000 }];
  const plan = planNextAction(state({ remaining: 25, needsReplies: true, history }));
  assert.ok(['timeline', 'search'].includes(plan.type), `got ${plan.type}`);
});

test('but a reply after a content action is fine', () => {
  const history = [{ type: 'timeline', at: NOW - 20_000 }];
  const plan = planNextAction(state({ remaining: 25, needsReplies: true, history }));
  assert.equal(plan.type, 'replies');
});

test('with a comfortable buffer and no reply gaps it keeps topping up', () => {
  const plan = planNextAction(state({ remaining: 25, needsReplies: false }));
  assert.ok(['timeline', 'search'].includes(plan.type), `got ${plan.type}`);
});

/* ---- priority ---------------------------------------------------------- */

test('running dry beats everything else', () => {
  const plan = planNextAction(state({ remaining: 1, needsReplies: true, topics: null }));
  assert.equal(plan.type, 'timeline');
  assert.equal(plan.reason, 'running dry');
});

test('running dry falls back to a topic when the timeline was just read', () => {
  const history = [{ type: 'timeline', at: NOW - DEFAULT_FEED_POLICY.minGapMs - 1 }];
  const plan = planNextAction(state({ remaining: 0, history }));
  assert.equal(plan.type, 'search');
  assert.equal(plan.topic.query, 'Trend A');
});

test('a stale topic list is refreshed before more searching', () => {
  const topics = { items: ['Old'], fetchedAt: NOW - DEFAULT_FEED_POLICY.topicsTtlMs - 1 };
  assert.equal(planNextAction(state({ topics })).type, 'topics');
});

test('a missing topic list is fetched', () => {
  assert.equal(planNextAction(state({ topics: null })).type, 'topics');
});

test('replies come after content but before idling', () => {
  const plan = planNextAction(state({ needsReplies: true, remaining: 25 }));
  assert.equal(plan.type, 'replies');
});

test('a healthy queue with current topics and no reply gaps does nothing', () => {
  // Idling is the correct answer, not a hole in the logic.
  const plan = planNextAction(state({ remaining: DEFAULT_FEED_POLICY.targetQueue }));
  assert.equal(plan, null);
});

/* ---- trend rotation ---------------------------------------------------- */

test('searches rotate through the topics', () => {
  const first = planNextAction(state({ remaining: 10 }));
  assert.equal(first.topic.query, 'Trend A');
  assert.equal(first.nextCursor, 1);

  const second = planNextAction(state({ remaining: 10, topicCursor: first.nextCursor }));
  assert.equal(second.topic.query, 'Trend B');
});

test('the rotation crosses platforms, so one does not monopolise the channel', () => {
  const plan = planNextAction(state({ remaining: 10, topicCursor: 2 }));
  assert.equal(plan.topic.platform, 'reddit');
});

test('the rotation wraps rather than running off the end', () => {
  const plan = planNextAction(state({ remaining: 10, topicCursor: 7 }));
  assert.equal(plan.topic.query, 'Trend B');
});

test('a topic is opaque to the policy, which only rotates it', () => {
  const topics = { items: ['just a string'], fetchedAt: NOW };
  assert.equal(planNextAction(state({ remaining: 10, topics })).topic, 'just a string');
});

test('search and timeline alternate for breadth', () => {
  const history = [{ type: 'search', at: NOW - 30_000 }];
  assert.equal(planNextAction(state({ remaining: 10, history })).type, 'timeline');
});

test('with no topics available it falls back to the timeline', () => {
  const topics = { items: [], fetchedAt: NOW };
  assert.equal(planNextAction(state({ remaining: 10, topics })).type, 'timeline');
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
