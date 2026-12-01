import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeItem } from '../src/core/schema.js';
import { createQueueManager } from '../src/core/queue-manager.js';

/** Minimal stand-in for chrome.storage.local. */
function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key, fallback = null) {
      return data[key] ?? fallback;
    },
    async set(key, value) {
      data[key] = value;
    },
  };
}

const item = (id) =>
  makeItem({ id, platform: 'x', text: `post ${id}`, originalUrl: `https://x.com/${id}` });

test('an empty store reads as an empty queue', async () => {
  const queue = createQueueManager(fakeStorage());
  assert.deepEqual(await queue.all(), []);
  assert.equal(await queue.size(), 0);
});

test('append adds items and reports what it did', async () => {
  const queue = createQueueManager(fakeStorage());
  const result = await queue.append([item('a'), item('b')]);
  assert.deepEqual(result, { added: 2, skipped: 0, evicted: 0, size: 2 });
  assert.equal(await queue.size(), 2);
});

test('append skips ids already queued', async () => {
  const queue = createQueueManager(fakeStorage());
  await queue.append([item('a')]);
  const result = await queue.append([item('a'), item('b')]);
  assert.deepEqual(result, { added: 1, skipped: 1, evicted: 0, size: 2 });
});

test('append skips duplicates inside one batch', async () => {
  const queue = createQueueManager(fakeStorage());
  const result = await queue.append([item('a'), item('a')]);
  assert.deepEqual(result, { added: 1, skipped: 1, evicted: 0, size: 1 });
});

test('append rejects items that fail validation', async () => {
  const queue = createQueueManager(fakeStorage());
  const result = await queue.append([{ id: 'nope' }, item('a')]);
  assert.deepEqual(result, { added: 1, skipped: 1, evicted: 0, size: 1 });
});

test('the queue is FIFO and trims the oldest beyond max', async () => {
  const queue = createQueueManager(fakeStorage(), { max: 3 });
  await queue.append([item('a'), item('b'), item('c'), item('d')]);
  assert.deepEqual((await queue.all()).map((i) => i.id), ['b', 'c', 'd']);
});

test('nothing is written when nothing was added', async () => {
  const storage = fakeStorage();
  let writes = 0;
  const originalSet = storage.set.bind(storage);
  storage.set = async (...args) => {
    writes += 1;
    return originalSet(...args);
  };
  const queue = createQueueManager(storage);
  await queue.append([]);
  await queue.append([{ bad: true }]);
  assert.equal(writes, 0);
});

test('append tolerates missing input', async () => {
  const queue = createQueueManager(fakeStorage());
  assert.deepEqual(await queue.append(undefined), { added: 0, skipped: 0, evicted: 0, size: 0 });
});

test('a corrupted store does not throw', async () => {
  const queue = createQueueManager(fakeStorage({ queue: 'not an array' }));
  assert.deepEqual(await queue.all(), []);
});

test('clear empties the queue', async () => {
  const queue = createQueueManager(fakeStorage());
  await queue.append([item('a')]);
  await queue.clear();
  assert.equal(await queue.size(), 0);
});

test('updateItem patches one item in place', async () => {
  const queue = createQueueManager(fakeStorage());
  await queue.append([item('a'), item('b')]);

  const ok = await queue.updateItem('a', { replies: [{ text: 'hi' }], repliesFetchedAt: 123 });
  assert.equal(ok, true);

  const [first, second] = await queue.all();
  assert.equal(first.id, 'a', 'order is preserved');
  assert.deepEqual(first.replies, [{ text: 'hi' }]);
  assert.equal(first.repliesFetchedAt, 123);
  assert.equal(second.replies.length, 0, 'other items are untouched');
});

test('updateItem reports a miss instead of throwing', async () => {
  const queue = createQueueManager(fakeStorage());
  await queue.append([item('a')]);
  assert.equal(await queue.updateItem('gone', { replies: [] }), false);
});

test('updateItem on an empty queue is a no-op', async () => {
  const queue = createQueueManager(fakeStorage());
  assert.equal(await queue.updateItem('a', { replies: [] }), false);
});

test('watched cards are removed: the queue is what is left to watch', () => {
  // Keeping them meant a reopened player — which cannot remember in a
  // variable what it showed last time — replayed the backlog from the top,
  // while the worker saw a queue full of "unplayed" cards and idled.
  const storage = fakeStorage();
  const queue = createQueueManager(storage);
  return (async () => {
    await queue.append([item('x_1'), item('x_2'), item('x_3')]);
    assert.equal(await queue.remove(['x_1', 'x_3']), 2);
    assert.deepEqual((await queue.all()).map((i) => i.id), ['x_2']);
    assert.equal(await queue.remove(['x_9']), 0);
    assert.equal(await queue.remove([]), 0);
    assert.equal(await queue.remove(undefined), 0);
  })();
});

/* ---- letting old content go -------------------------------------------- */

const aged = (id, ageMs) =>
  makeItem({
    id,
    platform: 'x',
    text: `post ${id}`,
    originalUrl: `https://x.com/${id}`,
    collectedAt: Date.now() - ageMs,
  });

const HOUR = 60 * 60 * 1000;

test('stale cards are dropped as fresh ones arrive', async () => {
  // The queue is what is about to be on television, not an archive. Trimming
  // by length alone kept forty minutes of backlog, so every card reaching
  // the screen had been scraped before the last three fixes landed.
  const old = Array.from({ length: 12 }, (_, i) => aged(`old${i}`, 3 * HOUR));
  const storage = fakeStorage({ queue: old });
  const queue = createQueueManager(storage);

  const batch = Array.from({ length: 6 }, (_, i) => item(`fresh${i}`));
  const result = await queue.append(batch);

  assert.equal(result.added, 6);
  assert.equal(result.evicted, 12);
  assert.deepEqual(
    (await queue.all()).map((q) => q.id),
    batch.map((q) => q.id),
  );
});

test('one lone fresh card does not clear the screen', async () => {
  // The floor is counted after the arrivals: a single new post must not
  // leave the channel with twelve seconds of television and then nothing.
  const { MIN_KEEP } = await import('../src/core/queue-manager.js');
  const old = Array.from({ length: 12 }, (_, i) => aged(`old${i}`, 3 * HOUR));
  const queue = createQueueManager(fakeStorage({ queue: old }));

  await queue.append([item('fresh')]);

  const ids = (await queue.all()).map((q) => q.id);
  assert.equal(ids.length, MIN_KEEP);
  assert.equal(ids.at(-1), 'fresh');
});

test('a quiet feed is left alone', async () => {
  // Eviction happens on arrival. Nothing new means nothing to replace what
  // is there with, and a stale card still beats a blank screen.
  const old = Array.from({ length: 12 }, (_, i) => aged(`old${i}`, 3 * HOUR));
  const storage = fakeStorage({ queue: old });
  const queue = createQueueManager(storage);

  await queue.append([]);
  assert.equal((await queue.all()).length, 12);
});

test('eviction never empties a queue that is all it has', async () => {
  const { evictStale, MIN_KEEP } = await import('../src/core/queue-manager.js');
  const old = Array.from({ length: MIN_KEEP + 5 }, (_, i) => aged(`old${i}`, 9 * HOUR));

  const kept = evictStale(old);
  assert.equal(kept.length, MIN_KEEP);
  // The newest survivors, not the oldest.
  assert.equal(kept.at(-1).id, `old${MIN_KEEP + 4}`);
});

test('a short queue is never evicted at all', async () => {
  const { evictStale } = await import('../src/core/queue-manager.js');
  const old = [aged('a', 9 * HOUR), aged('b', 9 * HOUR)];
  assert.deepEqual(evictStale(old), old);
});

test('a card with no collectedAt counts as old', async () => {
  const { evictStale } = await import('../src/core/queue-manager.js');
  const mixed = [
    ...Array.from({ length: 11 }, (_, i) => item(`fresh${i}`)),
    { id: 'undated', platform: 'x', text: 'no date' },
  ];
  assert.equal(evictStale(mixed).length, 11);
});

/* ---- the player's copy of the queue ------------------------------------ */

test('the player lets go of cards the worker has dropped', async () => {
  const { reconcileQueue } = await import('../src/core/queue-manager.js');
  // The bug behind "nothing you fix ever shows up": the player only ever
  // appended, so it went on playing cards the worker no longer held — and
  // a card the worker does not hold can never be given replies.
  const local = Array.from({ length: 30 }, (_, i) => item(`gone${i}`));
  const stored = [item('new1'), item('new2')];

  const { queue, removed } = reconcileQueue(local, stored, { history: 2 });

  assert.deepEqual(queue.map((q) => q.id), ['gone28', 'gone29', 'new1', 'new2']);
  assert.equal(removed.length, 28);
  assert.ok(removed.includes('gone0'));
});

test('the card on screen is never pulled out from under the viewer', async () => {
  const { reconcileQueue } = await import('../src/core/queue-manager.js');
  const local = [item('watching'), item('a'), item('b'), item('c')];
  const { queue, removed } = reconcileQueue(local, [item('new')], {
    keepIds: ['watching'],
    history: 2,
  });

  assert.ok(!removed.includes('watching'));
  // Watched cards, then the one on screen, then what is coming up: the
  // player asks for replies on the cards right after the one playing, so
  // the stale tail must not sit between them.
  assert.deepEqual(queue.map((q) => q.id), ['b', 'c', 'watching', 'new']);
});

test('reconciling takes the stored version of a card it already had', async () => {
  const { reconcileQueue } = await import('../src/core/queue-manager.js');
  const withReplies = {
    ...item('a'),
    replies: [{ author: { name: 'x', handle: '@x', avatarUrl: null }, text: 'hi' }],
  };

  const { queue, removed } = reconcileQueue([item('a')], [withReplies]);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].replies.length, 1);
  assert.deepEqual(removed, []);
});

test('reconciling survives the junk cases', async () => {
  const { reconcileQueue } = await import('../src/core/queue-manager.js');
  assert.deepEqual(reconcileQueue(undefined, undefined), { queue: [], removed: [] });
  assert.deepEqual(reconcileQueue([{ nope: 1 }], []), { queue: [], removed: [] });
  assert.deepEqual(reconcileQueue([], [item('a')]).queue.map((q) => q.id), ['a']);
});

test('no history means nothing but the card on screen is held back', async () => {
  const { reconcileQueue } = await import('../src/core/queue-manager.js');
  const { queue } = reconcileQueue([item('a'), item('b')], [item('c')], {
    keepIds: ['b'],
    history: 0,
  });
  assert.deepEqual(queue.map((q) => q.id), ['b', 'c']);
});
