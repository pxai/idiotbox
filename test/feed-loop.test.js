import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeedState } from '../src/core/feed-state.js';
import { DEFAULT_FEED_POLICY, planNextAction } from '../src/core/feeder.js';

/**
 * The worker's loop, without the browser.
 *
 * This is the regression test for the bug that made the channel stop after
 * its first few cards: the worker kept presence and pacing in module
 * variables, and MV3 kills the worker every ~30 seconds. Each "tick" below
 * builds a *new* state object over the same storage, which is exactly what a
 * restarted worker does.
 */
function fakeStorage() {
  const data = new Map();
  return {
    get: async (key, fallback = null) => (data.has(key) ? data.get(key) : fallback),
    set: async (key, value) => void data.set(key, value),
  };
}

const TOPICS = {
  items: [
    { platform: 'x', query: 'Trend A' },
    { platform: 'reddit', query: 'popular' },
    { platform: 'x', query: 'Trend B' },
  ],
  fetchedAt: 1,
};

/** One tick of the worker, on a freshly restarted worker every time. */
async function tick(storage, { now, queueSize, remaining, topics = TOPICS }) {
  const state = createFeedState(storage);

  // The player's heartbeat arrives first, as it does in the worker.
  await state.markWatching(7, true, now);

  const { history, topicCursor } = await state.feedView(now);
  const plan = planNextAction({
    now,
    playerWatching: await state.isWatching(now),
    inFlight: false,
    remaining,
    queueSize,
    topics: { ...topics, fetchedAt: now - 1_000 },
    topicCursor,
    history,
  });

  if (plan) await state.recordAction(plan.type, { now, cursor: plan.nextCursor ?? null });
  return plan;
}

test('the channel keeps collecting after the worker is killed', async () => {
  // THE bug: presence was a latch in memory, set once by PLAYER_READY. After
  // the first restart the worker believed nobody was watching and refused to
  // collect anything, for good — six cards and then silence.
  const storage = fakeStorage();
  let now = 1_800_000_000_000;

  const first = await tick(storage, { now, queueSize: 0, remaining: 0 });
  assert.ok(first, 'the first tick should collect');

  // Chrome kills the worker. Several ticks later, on a fresh worker each
  // time, it must still be collecting.
  const plans = [];
  for (let i = 0; i < 6; i += 1) {
    now += 20_000;
    plans.push(await tick(storage, { now, queueSize: 8 * i, remaining: 2 }));
  }

  assert.ok(
    plans.every(Boolean),
    `every tick should plan something; got ${JSON.stringify(plans)}`,
  );
});

test('a restarted worker does not forget how often it has been collecting', async () => {
  // The ceilings were never reached, because the history reset every ~30s.
  const storage = fakeStorage();
  const now = 1_800_000_000_000;

  for (let i = 0; i < DEFAULT_FEED_POLICY.maxPerMinute; i += 1) {
    await tick(storage, { now: now + i * 16_000, queueSize: 0, remaining: 0 });
  }

  // Still inside the minute, and already at the ceiling.
  const extra = await tick(storage, { now: now + 50_000, queueSize: 0, remaining: 0 });
  assert.equal(extra, null, 'the per-minute ceiling must survive a restart');
});

test('the topic rotation moves on across restarts instead of repeating', async () => {
  // Resetting the cursor meant searching the same first topic for ever,
  // which brings back posts already seen.
  const storage = fakeStorage();
  let now = 1_800_000_000_000;
  const searched = [];

  for (let i = 0; i < 8; i += 1) {
    now += 70_000; // clear of both ceilings
    const plan = await tick(storage, { now, queueSize: 12, remaining: 12 });
    if (plan?.type === 'search') searched.push(plan.topic.query);
  }

  assert.ok(searched.length >= 2, `expected several searches, got ${searched.length}`);
  assert.ok(
    new Set(searched).size > 1,
    `the rotation should advance, but it searched ${JSON.stringify(searched)}`,
  );
});

test('collection stops when the player stops ticking', async () => {
  const storage = fakeStorage();
  const now = 1_800_000_000_000;
  await tick(storage, { now, queueSize: 0, remaining: 0 });

  // No heartbeat for a while: a fresh worker must not keep scraping.
  const state = createFeedState(storage);
  assert.equal(await state.isWatching(now + 60_000), false);
});
