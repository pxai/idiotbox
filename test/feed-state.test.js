import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESENCE_TTL_MS, createFeedState } from '../src/core/feed-state.js';

/** A fake chrome.storage.local that outlives the "worker". */
function fakeStorage() {
  const data = new Map();
  return {
    get: async (key, fallback = null) => (data.has(key) ? data.get(key) : fallback),
    set: async (key, value) => void data.set(key, value),
  };
}

/** Restarting the worker means a new instance over the same storage. */
const restart = (storage) => createFeedState(storage);

const NOW = 1_800_000_000_000;

/* ---- presence: the bug that stopped the channel ------------------------ */

test('presence survives the worker being killed', async () => {
  // MV3 terminates the worker after ~30s idle. Presence used to be a latch
  // in a module variable, so a restarted worker believed nobody was
  // watching and refused to collect anything ever again.
  const storage = fakeStorage();
  await createFeedState(storage).markWatching(7, true, NOW);

  assert.equal(await restart(storage).isWatching(NOW + 5_000), true);
});

test('presence goes stale when the ticks stop', async () => {
  const state = createFeedState(fakeStorage());
  await state.markWatching(7, true, NOW);

  assert.equal(await state.isWatching(NOW + PRESENCE_TTL_MS - 1), true);
  assert.equal(await state.isWatching(NOW + PRESENCE_TTL_MS + 1), false);
});

test('a tick refreshes presence, so a watching player stays watched', async () => {
  const storage = fakeStorage();
  const state = createFeedState(storage);
  await state.markWatching(7, true, NOW);
  await state.markWatching(7, true, NOW + 10_000);

  assert.equal(await restart(storage).isWatching(NOW + 40_000), true);
});

test('a hidden player is not a watching one', async () => {
  const state = createFeedState(fakeStorage());
  await state.markWatching(7, false, NOW);
  assert.equal(await state.isWatching(NOW), false);
});

test('nothing stored means nobody is watching', async () => {
  assert.equal(await createFeedState(fakeStorage()).isWatching(NOW), false);
});

test('closing the player stops collection', async () => {
  const state = createFeedState(fakeStorage());
  await state.markWatching(7, true, NOW);
  assert.equal(await state.markClosed(7, NOW), true);
  assert.equal(await state.isWatching(NOW), false);
});

test('another tab closing does not stop the channel', async () => {
  const state = createFeedState(fakeStorage());
  await state.markWatching(7, true, NOW);
  assert.equal(await state.markClosed(99, NOW), false);
  assert.equal(await state.isWatching(NOW), true);
});

/* ---- pacing: ceilings that never applied ------------------------------- */

test('the action history survives a restart, so the ceilings mean something', async () => {
  // Reset on every restart, the per-minute and per-hour limits were never
  // reached — the worker rarely lived a minute.
  const storage = fakeStorage();
  const first = createFeedState(storage);
  await first.recordAction('search', { now: NOW });
  await first.recordAction('timeline', { now: NOW + 1_000 });

  const { history } = await restart(storage).feedView(NOW + 2_000);
  assert.deepEqual(history.map((entry) => entry.type), ['search', 'timeline']);
});

test('history older than an hour is dropped', async () => {
  const state = createFeedState(fakeStorage());
  await state.recordAction('search', { now: NOW - 3_600_001 });
  await state.recordAction('search', { now: NOW });

  const { history } = await state.feedView(NOW);
  assert.equal(history.length, 1);
});

test('the topic rotation carries on where it left off', async () => {
  // Resetting to 0 meant re-reading the first topic again and again.
  const storage = fakeStorage();
  await createFeedState(storage).recordAction('search', { now: NOW, cursor: 4 });

  assert.equal((await restart(storage).feedView(NOW)).topicCursor, 4);
});

test('a cooldown outlives a restart too', async () => {
  const storage = fakeStorage();
  await createFeedState(storage).markRun('x', NOW);

  assert.equal(await restart(storage).cooledDown('x', 20_000, NOW + 5_000), false);
  assert.equal(await restart(storage).cooledDown('x', 20_000, NOW + 25_000), true);
  assert.equal(await restart(storage).cooledDown('reddit', 20_000, NOW), true);
});

/* ---- tabs -------------------------------------------------------------- */

test('a restarted worker finds the tab it already opened', async () => {
  // Otherwise it opens another one, every time, for as long as it runs.
  const storage = fakeStorage();
  await createFeedState(storage).setOwnTab('__work', 42);

  assert.equal(await restart(storage).getOwnTab('__work'), 42);
});

test('a tab the user closed is forgotten', async () => {
  const state = createFeedState(fakeStorage());
  await state.setOwnTab('__work', 42);
  await state.forgetTabId(42);
  assert.equal(await state.getOwnTab('__work'), null);
});

test('taking the tabs hands them over once', async () => {
  const state = createFeedState(fakeStorage());
  await state.setOwnTab('__work', 42);
  await state.setOwnTab('x', 43);

  assert.deepEqual((await state.takeOwnTabs()).sort(), [42, 43]);
  assert.deepEqual(await state.takeOwnTabs(), []);
});
