import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READY_POLL, SCROLL_DELAY_RANGE_MS } from '../src/collectors/base-collector.js';
import { COLLECTOR_EPOCH } from '../src/core/epoch.js';

// Waiting is the point of both of these against a real site, and the only
// slow thing in the suite. Turned down to nothing here.
SCROLL_DELAY_RANGE_MS[0] = 1;
SCROLL_DELAY_RANGE_MS[1] = 2;
READY_POLL.timeoutMs = 30;
READY_POLL.intervalMs = 5;

/**
 * The service worker, driven for real.
 *
 * Every other test here exercises a pure module; this one imports the worker
 * itself against a fake `chrome`, sends it the messages the player sends,
 * and checks what comes back. That is the layer where the channel kept
 * breaking — the bugs were never in the logic, they were in what the worker
 * remembered between being killed and restarted.
 *
 * The fake storage lives outside the module, so "restarting the worker"
 * means re-importing it with the same storage behind it.
 */
function fakeChrome({ storage = new Map(), page = {} } = {}) {
  // A real feed page has rendered by the time it is read — the collector
  // waits for exactly that. Tests about the waiting override it.
  page = { isListReady: true, ...page };

  const listeners = { message: [], removed: [], updated: [] };
  const event = (bucket) => ({
    addListener: (fn) => listeners[bucket].push(fn),
    removeListener: (fn) => {
      const at = listeners[bucket].indexOf(fn);
      if (at >= 0) listeners[bucket].splice(at, 1);
    },
  });
  const tabs = new Map();
  let nextTabId = 100;
  const created = [];
  const scripted = [];
  /** Every injection: which page function, in which world, with what. */
  const calls = [];
  /** Every page load the worker asked a tab for. */
  const loads = [];

  const chrome = {
    runtime: {
      onInstalled: { addListener: () => {} },
      onMessage: event('message'),
      getURL: (path) => `chrome-extension://fake/${path}`,
      getManifest: () => ({ version: '0.0.0-test' }),
    },
    tabs: {
      onRemoved: event('removed'),
      onUpdated: event('updated'),
      query: async () => [...tabs.values()],
      get: async (id) => {
        if (!tabs.has(id)) throw new Error('No tab with id');
        return tabs.get(id);
      },
      create: async ({ url, pinned = false, active = true }) => {
        const tab = { id: (nextTabId += 1), url, pinned, active, status: 'complete' };
        tabs.set(tab.id, tab);
        created.push(tab);
        // A real tab finishes loading a moment later, and the worker waits
        // for that before it reads the page.
        setTimeout(() => {
          for (const fn of [...listeners.updated]) fn(tab.id, { status: 'complete' }, tab);
        }, 0);
        return tab;
      },
      update: async (id, props) => {
        if (props.url) loads.push({ id, url: props.url });
        const tab = Object.assign(tabs.get(id) ?? {}, props);
        setTimeout(() => {
          for (const fn of [...listeners.updated]) fn(id, { status: 'complete' }, tab);
        }, 0);
        return tab;
      },
      remove: async (id) => void tabs.delete(id),
    },
    storage: {
      local: {
        get: async (key) => (storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: async (record) => {
          for (const [key, value] of Object.entries(record)) storage.set(key, value);
        },
      },
      onChanged: { addListener: () => {} },
    },
    scripting: {
      // Injected functions are identified by name, and answered with canned
      // page data: what matters here is the worker's own behaviour. A
      // function stands in for a page that changes as you scroll.
      executeScript: async ({ target, func, world, args }) => {
        if (target?.tabId !== undefined) scripted.push(target.tabId);
        calls.push({ name: func.name, world: world ?? 'ISOLATED', args: args ?? [] });
        const answer = page[func.name];
        return [{ result: typeof answer === 'function' ? answer() : (answer ?? null) }];
      },
    },
  };

  return { chrome, listeners, storage, created, tabs, scripted, calls, loads };
}

/** One post, as the X page scraper would hand it over. */
const rawPost = (id) => ({
  id,
  text: `post ${id}`,
  permalink: `/user/status/${id}`,
  handle: '@user',
  name: 'User',
});

/** Boot (or reboot) the worker over the given world. */
async function boot(world, reboot = 0) {
  globalThis.chrome = world.chrome;
  world.listeners.message.length = 0;
  // A fresh module instance is what a restarted worker is.
  await import(`../src/background/service-worker.js?restart=${reboot}`);
  return (message, sender = { tab: { id: 7 } }) =>
    new Promise((resolve) => {
      for (const listener of world.listeners.message) {
        if (listener(message, sender, resolve)) return;
      }
      resolve(null);
    });
}

const pageWithPosts = {
  isLoggedIn: true,
  extractVisibleItems: [rawPost('1'), rawPost('2'), rawPost('3')],
  extractTopics: [],
  isReady: true,
  extractReplies: [],
};

test('the worker answers a ping', async () => {
  const world = fakeChrome();
  const send = await boot(world, 1);
  assert.deepEqual(await send({ type: 'PING' }), { ok: true });
});

test('a tick collects for a watching player', async () => {
  const world = fakeChrome({ page: pageWithPosts });
  const send = await boot(world, 2);

  await send({ type: 'PLAYER_READY' });
  const result = await send({ type: 'FEED_TICK', remaining: 0, visible: true });

  assert.equal(result.ok, true);
  assert.ok(result.action, `the tick should have done something: ${JSON.stringify(result)}`);
});

test('the channel keeps collecting after the worker is killed and restarted', async () => {
  // The regression: presence was a module variable set once by PLAYER_READY.
  // MV3 kills the worker every ~30s, so from the first restart onwards the
  // worker believed nobody was watching and refused to collect — for ever.
  const world = fakeChrome({ page: pageWithPosts });

  const first = await boot(world, 3);
  await first({ type: 'PLAYER_READY' });

  // Chrome kills the worker. The player keeps ticking, but it never sends
  // PLAYER_READY again — its page did not reload.
  const afterRestart = await boot(world, 4);
  const result = await afterRestart({ type: 'FEED_TICK', remaining: 0, visible: true });

  assert.ok(
    result.action,
    `a restarted worker must still know somebody is watching: ${JSON.stringify(result)}`,
  );
});

test('a tick alone is enough — the worker never needs PLAYER_READY again', async () => {
  // Presence is a heartbeat now, so even a worker that restarted before it
  // ever heard PLAYER_READY picks the player up from the next tick.
  const world = fakeChrome({ page: pageWithPosts });
  const send = await boot(world, 8);

  const result = await send({ type: 'FEED_TICK', remaining: 0, visible: true });
  assert.ok(result.action, `the first tick should collect: ${JSON.stringify(result)}`);
});

test('a restarted worker does not open a second tab of its own', async () => {
  const world = fakeChrome({ page: pageWithPosts });

  const first = await boot(world, 5);
  await first({ type: 'PLAYER_READY' });
  await first({ type: 'FEED_TICK', remaining: 0, visible: true });
  const openedFirst = world.created.length;

  const afterRestart = await boot(world, 6);
  await afterRestart({ type: 'FEED_TICK', remaining: 0, visible: true });

  assert.ok(
    world.created.length <= openedFirst + 1,
    `opened ${world.created.length} tabs across a restart`,
  );
});

test('nothing is collected once the player stops ticking', async () => {
  const world = fakeChrome({ page: pageWithPosts });
  const send = await boot(world, 7);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'PLAYER_CLOSED' });

  const result = await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });
  assert.match(JSON.stringify(result), /not watching/);
});

/* ---- what a visit actually brings back --------------------------------- */

test('a visit harvests every scroll pass, not just the last screen', async () => {
  // The other half of the report: three posts per platform and no more.
  // X renders about a screenful and recycles the nodes behind it, so a
  // visit that reads once comes back with a handful.
  let screen = 0;
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      // Each read returns a different screenful, as scrolling would.
      extractVisibleItems: () => {
        const base = screen * 3;
        screen += 1;
        return [rawPost(`${base + 1}`), rawPost(`${base + 2}`), rawPost(`${base + 3}`)];
      },
    },
  });

  const send = await boot(world, 9);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const queued = world.storage.get('queue') ?? [];
  assert.ok(
    queued.length > 6,
    `one visit should bring back more than a screenful, got ${queued.length}`,
  );
});

test('replies are attached to a queued post', async () => {
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      extractReplies: [
        { text: 'first reply', handle: '@a', name: 'A', metricsLabel: '2 replies, 10 likes' },
        { text: 'second reply', handle: '@b', name: 'B', metricsLabel: '1 reply, 5 likes' },
      ],
    },
  });

  const send = await boot(world, 10);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const [first] = world.storage.get('queue') ?? [];
  assert.ok(first, 'nothing was queued to ask about');

  const result = await send({ type: 'REQUEST_REPLIES', id: first.id });
  assert.equal(result.attached, 2, JSON.stringify(result));

  const updated = (world.storage.get('queue') ?? []).find((item) => item.id === first.id);
  assert.equal(updated.replies.length, 2);
  assert.equal(updated.replies[0].metrics.likes, 10);
});

test('a post page that never renders is retried, not written off', async () => {
  // Recording "no replies" for a page that had not finished rendering is
  // permanent, and wrong.
  const world = fakeChrome({ page: { ...pageWithPosts, isReady: false, extractReplies: [] } });

  const send = await boot(world, 11);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const [first] = world.storage.get('queue') ?? [];
  const result = await send({ type: 'REQUEST_REPLIES', id: first.id });

  assert.equal(result.retry, true, JSON.stringify(result));
  const updated = (world.storage.get('queue') ?? []).find((item) => item.id === first.id);
  assert.equal(updated.repliesFetchedAt, null, 'it must not be marked as settled');
});

/* ---- replies that never arrived ---------------------------------------- */

test('a reply request refused as busy says to ask again', async () => {
  // The player drops its in-flight marker only when told to retry, so a
  // plain refusal meant that card was never asked about again. It asks for
  // two cards on every advance against a ten second floor, so most requests
  // collided — and most cards silently never got replies.
  const world = fakeChrome({ page: pageWithPosts });
  const send = await boot(world, 12);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const queued = world.storage.get('queue') ?? [];
  const [first, second] = queued;

  await send({ type: 'REQUEST_REPLIES', id: first.id });
  // Straight away, inside the cooldown:
  const refused = await send({ type: 'REQUEST_REPLIES', id: second.id });

  assert.equal(refused.attached, 0);
  assert.equal(refused.retry, true, `a temporary refusal must be retryable: ${JSON.stringify(refused)}`);
});

test('a card that truly has no replies is not retried for ever', async () => {
  const world = fakeChrome({ page: { ...pageWithPosts, extractReplies: [] } });
  const send = await boot(world, 13);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });
  const [first] = world.storage.get('queue') ?? [];

  const result = await send({ type: 'REQUEST_REPLIES', id: first.id });
  assert.ok(!result.retry, JSON.stringify(result));
  const updated = (world.storage.get('queue') ?? []).find((i) => i.id === first.id);
  assert.ok(updated.repliesFetchedAt, 'a rendered page with no replies is settled');
});

test('replies go to the cards the player is about to show', async () => {
  // Searching from the front of the queue spends the action on the oldest
  // card — one the viewer saw ten minutes ago and will not see again soon.
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      extractReplies: [{ text: 'a reply', handle: '@a', name: 'A', metricsLabel: '3 likes' }],
    },
  });
  const send = await boot(world, 14);
  // Topics already current, so the tick is free to choose replies.
  world.storage.set('topics', { items: [], fetchedAt: Date.now() });

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const queued = world.storage.get('queue') ?? [];
  const wanted = queued[queued.length - 1];

  // Comfortable buffer, so the feeder is free to spend an action on replies.
  await send({
    type: 'FEED_TICK',
    remaining: 30,
    upcoming: [wanted.id],
    visible: true,
  });

  const updated = (world.storage.get('queue') ?? []).find((i) => i.id === wanted.id);
  assert.equal(updated.replies.length, 1, 'the upcoming card should be the one fetched');
});

/* ---- the channel has to renew ------------------------------------------ */

test('a queue full of already-played cards still collects', async () => {
  // The report: "I STILL SEE THE SAME TWEETS OVER AND OVER". Collection used
  // to stop once the queue had ever held targetQueue items, and the queue
  // only grows, so it stopped for good.
  let screen = 0;
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      // Ids must look like real status ids: the collector drops anything
      // whose permalink does not carry one.
      extractVisibleItems: () => {
        screen += 1;
        const base = screen * 10;
        return [rawPost(`${base + 1}`), rawPost(`${base + 2}`), rawPost(`${base + 3}`)];
      },
    },
  });

  const send = await boot(world, 15);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const before = (world.storage.get('queue') ?? []).length;
  assert.ok(before > 6, `expected a real harvest, got ${before}`);

  // The player has now watched everything: a big queue, nothing unplayed.
  const result = await send({ type: 'FEED_TICK', remaining: 0, upcoming: [], visible: true });
  assert.ok(result.action, `a played-out queue must collect again: ${JSON.stringify(result)}`);

  const after = (world.storage.get('queue') ?? []).length;
  assert.ok(after > before, `the queue should have grown: ${before} -> ${after}`);
});

test('cards the viewer watched are dropped, so reopening does not replay them', async () => {
  // The player cannot remember across a reload what it has shown. If the
  // queue keeps played cards, every reopen starts the same backlog again —
  // and the worker, seeing a big queue of "unplayed" cards, sits idle.
  const world = fakeChrome({ page: pageWithPosts });
  const send = await boot(world, 16);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const queued = world.storage.get('queue') ?? [];
  assert.ok(queued.length >= 3, `expected a harvest, got ${queued.length}`);
  const watched = queued.slice(0, 3).map((item) => item.id);

  await send({
    type: 'FEED_TICK',
    remaining: queued.length - watched.length,
    upcoming: [],
    played: watched,
    visible: true,
  });

  const left = (world.storage.get('queue') ?? []).map((item) => item.id);
  for (const id of watched) {
    assert.ok(!left.includes(id), `${id} should have been dropped from the queue`);
  }
});

/* ---- how many tabs the user has to look at ----------------------------- */

test('collecting both platforms, topics and replies uses one tab', async () => {
  // It used to keep a tab per platform plus a work tab, and prefer any tab
  // the user already had open — so a session meant three pinned tabs of
  // ours, and a page scrolling under the user while they read it.
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      extractTopics: [['1', '·', 'Sports · Trending', 'Alavés']],
      extractReplies: [{ text: 'a reply', handle: '@a', name: 'A', metricsLabel: '3 likes' }],
    },
  });
  const send = await boot(world, 20);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const [first] = world.storage.get('queue') ?? [];
  await send({ type: 'REQUEST_REPLIES', id: first.id });

  assert.equal(world.created.length, 1, `opened ${world.created.length} tabs: ${world.created.map((t) => t.url).join(', ')}`);
  assert.equal(world.created[0].pinned, true, 'the tab must be pinned, out of the way');
  assert.equal(world.tabs.get(world.created[0].id).muted, true, 'and muted: no autoplay audio');
});

test('a tab the user opened is never used for collection', async () => {
  // Scrolling someone's own page while they are reading it is not gentle,
  // whatever it saves in page loads.
  const world = fakeChrome({ page: pageWithPosts });
  const theirs = { id: 4242, url: 'https://x.com/home', status: 'complete' };
  world.tabs.set(theirs.id, theirs);

  const send = await boot(world, 21);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  assert.ok(world.created.length >= 1, 'it should open its own tab instead');
  assert.ok(!world.scripted.includes(theirs.id), 'their tab must never be scripted');
});

test('a post page hands back the thread as well as the replies', async () => {
  // Both are on the same page, and a second visit for the thread would be a
  // page load we did not need.
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      extractReplies: [{ text: 'someone else', handle: '@other', name: 'O', metricsLabel: '5 likes' }],
      extractThread: [{ text: 'and another thing' }, { text: 'finally' }],
    },
  });
  const send = await boot(world, 22);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });
  const [first] = world.storage.get('queue') ?? [];
  await send({ type: 'REQUEST_REPLIES', id: first.id });

  const updated = (world.storage.get('queue') ?? []).find((i) => i.id === first.id);
  assert.deepEqual(
    updated.thread.map((p) => p.text),
    ['and another thing', 'finally'],
  );
  assert.equal(updated.replies.length, 1, 'the thread is not also listed as replies');
});

/* ---- reading a page before it has drawn anything ----------------------- */

test('collection waits for the feed to render instead of reading an empty page', async () => {
  // Measured on a cold X search page: it reported load complete, logged in,
  // with the account chrome up — and zero posts, which appeared 660ms later.
  // Reading at that moment reports the platform as having nothing new.
  let polls = 0;
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      isListReady: () => {
        polls += 1;
        return polls > 2;
      },
      extractVisibleItems: () => (polls > 2 ? [rawPost('11'), rawPost('12')] : []),
    },
  });

  const send = await boot(world, 23);
  await send({ type: 'PLAYER_READY' });
  const result = await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  assert.ok(polls > 2, `it should have polled, polled ${polls} times`);
  assert.ok(result.added > 0, `expected posts once the feed rendered: ${JSON.stringify(result)}`);
});

test('a feed that never renders says so rather than reporting nothing new', async () => {
  const world = fakeChrome({
    page: { ...pageWithPosts, isListReady: () => false },
  });

  const send = await boot(world, 24);
  await send({ type: 'PLAYER_READY' });
  const result = await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  assert.equal(result.added, 0);
  assert.ok(
    result.reasons.some((reason) => reason.includes('did not render')),
    JSON.stringify(result.reasons),
  );
});

test('the card on screen can still be given replies', async () => {
  // The real sequence, which the tidier tests above do not model: the
  // player shows a card, reports it played on the next tick, and asks for
  // its replies — all within a few seconds of each other.
  const world = fakeChrome({
    page: {
      ...pageWithPosts,
      extractReplies: [{ text: 'a reply', handle: '@a', name: 'A', metricsLabel: '9 likes' }],
    },
  });
  const send = await boot(world, 25);

  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const queued = world.storage.get('queue') ?? [];
  const onScreen = queued[0];
  const next = queued[1];

  // The player shows card one and ticks. It holds back the card on screen
  // from the played report, precisely so this can work.
  await send({
    type: 'FEED_TICK',
    remaining: queued.length - 1,
    upcoming: [onScreen.id, next.id],
    played: [],
    visible: true,
  });

  // ...and asks for the replies of the card it is showing.
  const reply = await send({ type: 'REQUEST_REPLIES', id: onScreen.id });
  assert.ok(
    reply.attached > 0 || reply.retry,
    `the card being watched must still be answerable: ${JSON.stringify(reply)}`,
  );

  // Whereas a card it has moved past is dropped, and that is correct.
  await send({
    type: 'FEED_TICK',
    remaining: queued.length - 2,
    upcoming: [next.id],
    played: [onScreen.id],
    visible: true,
  });
  const left = (world.storage.get('queue') ?? []).map((i) => i.id);
  assert.ok(!left.includes(onScreen.id), 'a card left behind is dropped');
});

test('a page full of cards that yields nothing is reported, not shrugged off', async () => {
  // The shape of every collector bug this project has had: the site still
  // renders posts, our filter rejects all of them, and the channel quietly
  // replays its backlog for weeks. X's ad filter did exactly this.
  const world = fakeChrome({
    page: { ...pageWithPosts, extractVisibleItems: [], countCards: 12 },
  });
  const send = await boot(world, 26);

  await send({ type: 'PLAYER_READY' });
  const result = await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  assert.equal(result.added, 0);
  assert.ok(
    result.reasons.some((r) => /markup changed/.test(r)),
    `expected a markup warning, got ${JSON.stringify(result.reasons)}`,
  );
});

test('a genuinely quiet feed is not called a markup change', async () => {
  const world = fakeChrome({
    page: { ...pageWithPosts, extractVisibleItems: [], countCards: 0 },
  });
  const send = await boot(world, 27);

  await send({ type: 'PLAYER_READY' });
  const result = await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  assert.ok(
    !result.reasons.some((r) => /markup changed/.test(r)),
    `a quiet feed is not a bug: ${JSON.stringify(result.reasons)}`,
  );
});

test('content from a collector we have since fixed is thrown away', async () => {
  // Without this, a collector bug outlives its fix: the broken cards stay
  // queued and their ids stay "seen", so the corrected collector never
  // picks those posts up again.
  const storage = new Map();
  storage.set('queue', [
    { id: 'x_old1', platform: 'x', text: 'scraped before the fix', media: [] },
  ]);
  storage.set('seenIds', ['x_old1']);
  storage.set('collectorEpoch', 1);

  const world = fakeChrome({ storage, page: pageWithPosts });
  const send = await boot(world, 28);
  await send({ type: 'PLAYER_READY' });

  assert.deepEqual(world.storage.get('queue'), []);
  assert.deepEqual(world.storage.get('seenIds'), []);
  assert.equal(world.storage.get('collectorEpoch'), COLLECTOR_EPOCH);
});

test('content from the current collector is left alone', async () => {
  const storage = new Map();
  storage.set('queue', [
    { id: 'x_new1', platform: 'x', text: 'still good', media: [] },
  ]);
  storage.set('collectorEpoch', COLLECTOR_EPOCH);

  const world = fakeChrome({ storage, page: pageWithPosts });
  const send = await boot(world, 29);
  await send({ type: 'PLAYER_READY' });

  assert.equal((world.storage.get('queue') ?? []).length, 1);
});

/* ---- reading a page nobody is looking at -------------------------------- */

/** X posts with real addresses, so "same site" can be told from "elsewhere". */
const xPage = {
  ...pageWithPosts,
  extractVisibleItems: [1, 2, 3].map((n) => ({
    ...rawPost(String(n)),
    permalink: `https://x.com/user/status/${n}`,
  })),
  extractReplies: [{ text: 'a reply', handle: '@a', name: 'A', metricsLabel: '3 likes' }],
};

test('X replies are fetched inside the running app, not by reloading the tab', async () => {
  // Measured on a live post page in a hidden tab: one article for twenty
  // seconds, eight within a second of being shown. A reload is the one case
  // the wake-up cannot reach, so the tab — already on x.com from collecting
  // the timeline — is moved inside the app instead.
  const world = fakeChrome({ page: xPage });
  const send = await boot(world, 30);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const [first] = world.storage.get('queue') ?? [];
  assert.ok(first, 'nothing was queued to ask about');
  const loadsBefore = world.loads.length;
  world.calls.length = 0;

  const result = await send({ type: 'REQUEST_REPLIES', id: first.id });
  assert.equal(result.attached, 1, JSON.stringify(result));

  // The tab may need to come back from Reddit, but never by loading the
  // post itself: that is the page load a hidden tab never draws.
  const loaded = world.loads.slice(loadsBefore).map((load) => load.url);
  assert.ok(!loaded.includes(first.originalUrl), `loaded the post: ${loaded}`);
  assert.ok(loaded.every((url) => url.startsWith('https://x.com/home')), String(loaded));
  const navigation = world.calls.find((call) => call.name === 'pageNavigateInApp');
  assert.ok(navigation, 'never navigated inside the app');
  assert.equal(navigation.world, 'MAIN');
  assert.deepEqual(navigation.args, [first.originalUrl]);

  const wake = world.calls.find((call) => call.name === 'pageWake');
  assert.equal(wake?.world, 'MAIN', 'the page was not woken in its own world');
});

test('the X timeline is woken before it is scrolled', async () => {
  const world = fakeChrome({ page: xPage });
  const send = await boot(world, 31);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const names = world.calls.map((call) => call.name);
  const woke = names.indexOf('pageWake');
  assert.ok(woke >= 0, 'never woken');
  assert.ok(woke < names.indexOf('pageScrollAndWait'), 'scrolled before waking');
});

test('Reddit is left alone: it renders without being looked at', async () => {
  const { RedditCollector } = await import('../src/collectors/reddit-collector.js');
  const { XCollector } = await import('../src/collectors/x-collector.js');
  assert.equal(new RedditCollector().drawsLazily, false);
  assert.equal(new XCollector().drawsLazily, true);
});

test('an X tab already on x.com is not reloaded at all for replies', async () => {
  const world = fakeChrome({ page: xPage });
  // X only: the tab stays on x.com between the timeline and the replies.
  world.storage.set('settings', { sources: { x: true, reddit: false } });
  const send = await boot(world, 32);
  await send({ type: 'PLAYER_READY' });
  await send({ type: 'REQUEST_MORE_CONTENT', remaining: 0 });

  const [first] = world.storage.get('queue') ?? [];
  assert.ok(first, 'nothing was queued to ask about');
  const loadsBefore = world.loads.length;
  const createdBefore = world.created.length;

  await send({ type: 'REQUEST_REPLIES', id: first.id });

  assert.equal(world.loads.length, loadsBefore, 'the tab was reloaded');
  assert.equal(world.created.length, createdBefore, 'a new tab was opened');
});
