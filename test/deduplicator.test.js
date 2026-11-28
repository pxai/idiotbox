import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeduplicator, SEEN_KEY } from '../src/core/deduplicator.js';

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

const item = (id) => ({ id, text: `post ${id}` });

test('everything is new against an empty window', async () => {
  const dedup = createDeduplicator(fakeStorage());
  const fresh = await dedup.filterNew([item('a'), item('b')]);
  assert.deepEqual(fresh.map((i) => i.id), ['a', 'b']);
});

test('filterNew does not record on its own', async () => {
  const dedup = createDeduplicator(fakeStorage());
  await dedup.filterNew([item('a')]);
  assert.equal(await dedup.size(), 0);
});

test('ids already seen are filtered out', async () => {
  const dedup = createDeduplicator(fakeStorage());
  await dedup.markSeen([item('a')]);
  const fresh = await dedup.filterNew([item('a'), item('b')]);
  assert.deepEqual(fresh.map((i) => i.id), ['b']);
});

test('a repeat inside one batch is filtered too', async () => {
  const dedup = createDeduplicator(fakeStorage());
  const fresh = await dedup.filterNew([item('a'), item('a'), item('b')]);
  assert.deepEqual(fresh.map((i) => i.id), ['a', 'b']);
});

test('filterAndMark filters, records, and is idempotent', async () => {
  const dedup = createDeduplicator(fakeStorage());
  const first = await dedup.filterAndMark([item('a'), item('b')]);
  assert.equal(first.length, 2);
  const second = await dedup.filterAndMark([item('a'), item('b')]);
  assert.deepEqual(second, []);
  assert.equal(await dedup.size(), 2);
});

test('markSeen accepts bare ids as well as items', async () => {
  const dedup = createDeduplicator(fakeStorage());
  await dedup.markSeen(['a', item('b')]);
  assert.equal(await dedup.has('a'), true);
  assert.equal(await dedup.has('b'), true);
});

test('markSeen does not double-record', async () => {
  const dedup = createDeduplicator(fakeStorage());
  await dedup.markSeen(['a']);
  const result = await dedup.markSeen(['a', 'b']);
  assert.deepEqual(result, { recorded: 1, size: 2 });
});

test('the window evicts the oldest ids beyond max', async () => {
  const storage = fakeStorage();
  const dedup = createDeduplicator(storage, { max: 3 });
  await dedup.markSeen(['a', 'b', 'c', 'd']);
  assert.deepEqual(storage.data[SEEN_KEY], ['b', 'c', 'd']);
  assert.equal(await dedup.size(), 3);
});

test('an id evicted from the window counts as new again', async () => {
  // The window is finite on purpose; this documents the consequence.
  const dedup = createDeduplicator(fakeStorage(), { max: 2 });
  await dedup.markSeen(['a', 'b', 'c']);
  assert.deepEqual((await dedup.filterNew([item('a')])).map((i) => i.id), ['a']);
  assert.deepEqual(await dedup.filterNew([item('c')]), []);
});

test('eviction keeps the newest ids when a batch exceeds max on its own', async () => {
  const storage = fakeStorage();
  const dedup = createDeduplicator(storage, { max: 2 });
  await dedup.markSeen(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(storage.data[SEEN_KEY], ['d', 'e']);
});

test('items without a usable id are ignored', async () => {
  const dedup = createDeduplicator(fakeStorage());
  assert.deepEqual(await dedup.filterNew([{}, { id: 42 }, null]), []);
  assert.deepEqual(await dedup.markSeen([{}, null, 7]), { recorded: 0, size: 0 });
});

test('missing input does not throw', async () => {
  const dedup = createDeduplicator(fakeStorage());
  assert.deepEqual(await dedup.filterNew(undefined), []);
  assert.deepEqual(await dedup.markSeen(undefined), { recorded: 0, size: 0 });
});

test('a corrupted window is treated as empty', async () => {
  const dedup = createDeduplicator(fakeStorage({ [SEEN_KEY]: 'nonsense' }));
  assert.deepEqual(await dedup.seenIds(), []);
  assert.deepEqual((await dedup.filterNew([item('a')])).map((i) => i.id), ['a']);
});

test('non-string entries inside the stored window are dropped', async () => {
  const dedup = createDeduplicator(fakeStorage({ [SEEN_KEY]: ['a', 3, null, 'b'] }));
  assert.deepEqual(await dedup.seenIds(), ['a', 'b']);
});

test('clear empties the window', async () => {
  const dedup = createDeduplicator(fakeStorage());
  await dedup.markSeen(['a']);
  await dedup.clear();
  assert.equal(await dedup.size(), 0);
});

test('nothing is written when nothing was recorded', async () => {
  const storage = fakeStorage();
  let writes = 0;
  const set = storage.set.bind(storage);
  storage.set = async (...args) => {
    writes += 1;
    return set(...args);
  };
  const dedup = createDeduplicator(storage);
  await dedup.markSeen([]);
  await dedup.markSeen([{ nope: true }]);
  assert.equal(writes, 0);
});
