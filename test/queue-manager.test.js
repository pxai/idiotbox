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
  assert.deepEqual(result, { added: 2, skipped: 0, size: 2 });
  assert.equal(await queue.size(), 2);
});

test('append skips ids already queued', async () => {
  const queue = createQueueManager(fakeStorage());
  await queue.append([item('a')]);
  const result = await queue.append([item('a'), item('b')]);
  assert.deepEqual(result, { added: 1, skipped: 1, size: 2 });
});

test('append skips duplicates inside one batch', async () => {
  const queue = createQueueManager(fakeStorage());
  const result = await queue.append([item('a'), item('a')]);
  assert.deepEqual(result, { added: 1, skipped: 1, size: 1 });
});

test('append rejects items that fail validation', async () => {
  const queue = createQueueManager(fakeStorage());
  const result = await queue.append([{ id: 'nope' }, item('a')]);
  assert.deepEqual(result, { added: 1, skipped: 1, size: 1 });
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
  assert.deepEqual(await queue.append(undefined), { added: 0, skipped: 0, size: 0 });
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
