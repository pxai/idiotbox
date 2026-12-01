import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeItem } from '../src/core/schema.js';
import { BaseCollector, MAX_SCROLL_PASSES, READY_POLL } from '../src/collectors/base-collector.js';

// Waiting for a page is real seconds against a real site; not here.
READY_POLL.timeoutMs = 20;
READY_POLL.intervalMs = 5;

/**
 * BaseCollector is abstract, so the fake page needs a concrete subclass.
 * The human-pacing delays are real seconds in production; a test overrides
 * them rather than sitting through them.
 */
class FakeCollector extends BaseCollector {
  normalize(raw) {
    return raw;
  }

  async pause() {}
}

/**
 * A collector wired to a fake page.
 *
 * `chrome.scripting.executeScript` serializes a function into the tab; here
 * we simply run it against the fake, which is enough to exercise the
 * harvesting and waiting logic without a browser.
 */
function fakeCollector({ screens = [[]], ready = [] } = {}) {
  let scrolls = 0;
  let readyCalls = 0;

  const page = {
    extractVisibleItems: () => screens[Math.min(scrolls, screens.length - 1)],
    isReady: () => ready[Math.min(readyCalls++, ready.length - 1)] ?? false,
  };

  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func }) => {
        // The scroll helper is the only injected function with no page entry.
        if (!Object.values(page).includes(func)) {
          scrolls += 1;
          return [{ result: undefined }];
        }
        return [{ result: func() }];
      },
    },
  };

  const collector = new FakeCollector({ platform: 'fake', urlPatterns: [], page });
  collector.bindTo(1);
  return { collector, passes: () => scrolls, readyCalls: () => readyCalls };
}

const post = (id) =>
  makeItem({
    id,
    platform: 'x',
    text: 'a post',
    originalUrl: `https://example.test/${id}`,
    collectedAt: 1,
  });

/* ---- harvesting -------------------------------------------------------- */

test('a visit keeps what every pass turned up, not just the last screen', () => {
  // The bug: X recycles its DOM nodes, so reading once after scrolling
  // returns a handful of posts and the channel showed the same three.
  const { collector } = fakeCollector({
    screens: [[post('a'), post('b')], [post('c')], [post('d'), post('e')]],
  });

  return collector.scrollAndLoadMore(3).then((items) => {
    assert.deepEqual(
      items.map((i) => i.id),
      ['c', 'd', 'e'],
    );
  });
});

test('a post seen on two passes is kept once', async () => {
  const { collector } = fakeCollector({ screens: [[post('a')], [post('a'), post('b')]] });
  const items = await collector.scrollAndLoadMore(2);
  assert.deepEqual(items.map((i) => i.id).sort(), ['a', 'b']);
});

test('scrolling is capped however many passes are asked for', async () => {
  const { collector, passes } = fakeCollector({ screens: [[post('a')]] });
  await collector.scrollAndLoadMore(50);
  assert.equal(passes(), MAX_SCROLL_PASSES);
});

test('at least one pass always happens', async () => {
  const { collector, passes } = fakeCollector({ screens: [[post('a')]] });
  await collector.scrollAndLoadMore(0);
  assert.equal(passes(), 1);
});

/* ---- waiting for a page to render -------------------------------------- */

test('waiting stops as soon as the page is ready', async () => {
  const { collector, readyCalls } = fakeCollector({ ready: [false, false, true] });
  assert.equal(await collector.waitUntilReady(5_000, 1), true);
  assert.equal(readyCalls(), 3);
});

test('waiting gives up rather than hanging the channel', async () => {
  const { collector } = fakeCollector({ ready: [false] });
  assert.equal(await collector.waitUntilReady(30, 1), false);
});

test('the default wait comes from READY_POLL, not a buried number', () => {
  // The worker calls waitUntilReady() with no arguments, so this seam is
  // the only thing standing between a slow page and a stalled channel.
  const { collector } = fakeCollector({ ready: [false] });
  return collector.waitUntilReady().then((ready) => assert.equal(ready, false));
});

test('a collector with no readiness check just waits once', async () => {
  const { collector } = fakeCollector();
  delete collector.page.isReady;
  assert.equal(await collector.waitUntilReady(), true);
});

/* ---- a page nobody is looking at ---------------------------------------- */

function recordingCollector({ drawsLazily, ready }) {
  const calls = [];
  let readyCalls = 0;
  const page = {
    isReady: () => ready[Math.min(readyCalls++, ready.length - 1)] ?? false,
  };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, world }) => {
        calls.push({ name: func.name, world: world ?? 'ISOLATED' });
        return [{ result: page[func.name] ? page[func.name]() : true }];
      },
    },
  };
  const collector = new FakeCollector({ platform: 'x', page, drawsLazily }).bindTo(1);
  return { collector, calls };
}

test('a lazily drawn page is nudged while it is waited for', async () => {
  // A hidden tab is sent no scroll or resize events, so waiting alone is
  // waiting for something that never comes.
  const { collector, calls } = recordingCollector({ drawsLazily: true, ready: [false, false, true] });
  assert.equal(await collector.waitUntilReady(), true);
  assert.equal(calls.filter((call) => call.name === 'pageNudge').length, 2);
});

test('a page that renders on its own is only polled', async () => {
  const { collector, calls } = recordingCollector({ drawsLazily: false, ready: [false, true] });
  assert.equal(await collector.waitUntilReady(), true);
  assert.ok(calls.every((call) => call.name === 'isReady'));
  assert.equal(await collector.wake(), false);
  assert.equal(await collector.goTo('https://example.com/x'), 'not-needed');
});

test('waking and in-app navigation run in the page world', async () => {
  // Patching what the site's own code gets for an animation frame only
  // works in the site's own world; the isolated world has its own window.
  const { collector, calls } = recordingCollector({ drawsLazily: true, ready: [true] });
  await collector.goTo('https://x.com/a/status/1');
  assert.deepEqual(
    calls.map((call) => [call.name, call.world]),
    [
      ['pageWake', 'MAIN'],
      ['pageNavigateInApp', 'MAIN'],
    ],
  );
});

test('settling stops once there is enough to read', async () => {
  const counts = [2, 4, 7, 11, 14];
  let at = 0;
  const { collector, calls } = recordingCollector({ drawsLazily: true, ready: [true] });
  // Named: the fake answers an injection by the function's name.
  collector.page.countCards = function countCards() {
    return counts[Math.min(at++, counts.length - 1)];
  };
  assert.equal(await collector.settle({ enough: 10 }), 11);
  assert.equal(calls.filter((call) => call.name === 'pageNudge').length, 4);
});

test('settling stops when the page stops growing', async () => {
  const counts = [3, 5, 5, 5, 5, 5];
  let at = 0;
  const { collector, calls } = recordingCollector({ drawsLazily: true, ready: [true] });
  collector.page.countCards = function countCards() {
    return counts[Math.min(at++, counts.length - 1)];
  };
  assert.equal(await collector.settle({ enough: 10 }), 5);
  assert.equal(calls.filter((call) => call.name === 'pageNudge').length, 4);
});
