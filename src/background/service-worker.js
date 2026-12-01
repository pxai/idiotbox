/**
 * Background orchestrator: finds a logged-in tab for each enabled platform,
 * injects that platform's collector, and appends what comes back to the queue.
 *
 * Deliberately gentle. It collects only when asked, never on a timer, only
 * while the player tab is visible, keeps a cooldown between runs, and scrolls
 * a feed only when a first pass found nothing new or the player is nearly dry.
 *
 * Each platform's batch is collected separately and then round-robined, so the
 * playlist cuts between sources rather than playing one feed to exhaustion.
 */
import { XCollector } from "../collectors/x-collector.js";
import { RedditCollector } from "../collectors/reddit-collector.js";
import { createQueueManager } from "../core/queue-manager.js";
import { createDeduplicator } from "../core/deduplicator.js";
import { interleave } from "../core/playlist.js";
import { randomDelay } from "../collectors/base-collector.js";
import { planNextAction } from "../core/feeder.js";
import { createFeedState } from "../core/feed-state.js";
import { SETTINGS_KEY, resolveSettings } from "../core/settings.js";
import { COLLECTOR_EPOCH, EPOCH_KEY, needsFlush } from "../core/epoch.js";
import { chromeStorage } from "../storage.js";

/** Don't hammer a site: at most one collection run per platform per window. */
const COOLDOWN_MS = 20_000;

/**
 * A nearly-dry player may ask sooner, but not without limit — otherwise an
 * empty feed means a scrape on every card advance.
 */
const URGENT_COOLDOWN_MS = 8_000;

const collectors = {
  x: () => new XCollector(),
  reddit: () => new RedditCollector(),
};
const queue = createQueueManager(chromeStorage);
const dedup = createDeduplicator(chromeStorage);

/**
 * Everything the worker has to remember.
 *
 * Not module variables: an MV3 service worker is killed after about 30
 * seconds idle and restarted with every `let` reset. Presence, pacing, the
 * topic rotation and the tabs we opened all have to outlive that, or the
 * channel stops after its first few cards and never starts again.
 */
const feedState = createFeedState(chromeStorage);

/** Collection only happens for a watching player: no player, no scraping. */
const playerIsWatching = () => feedState.isWatching();

/** Close background tabs we opened; the user never asked for them. */
async function closeOwnTabs() {
  for (const tabId of await feedState.takeOwnTabs()) {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // already gone
    }
  }
}

console.info(`[idiotbox] worker v${chrome.runtime.getManifest().version} awake`);

chrome.runtime.onInstalled.addListener(async () => {
  // Write the defaults once, so the settings page has something to show and
  // every later read goes through the same validation as a saved record.
  const stored = await chromeStorage.get(SETTINGS_KEY);
  if (!stored) await chromeStorage.set(SETTINGS_KEY, resolveSettings(null));
  await flushStaleContent();
});

/**
 * Throw away content gathered by a collector we have since fixed.
 *
 * Both the queue and the seen-ids list outlive a reload, so without this a
 * collector bug outlives its fix: the broken cards stay queued, and their
 * ids being "seen" stops the corrected collector from picking those posts
 * up again. Guarded so it runs at most once per worker, and awaited by the
 * message handler so nothing reads the queue before it has been cleaned.
 */
let flushed = null;
function flushStaleContent() {
  flushed ??= (async () => {
    const stored = await chromeStorage.get(EPOCH_KEY);
    if (!needsFlush(stored)) return false;

    await queue.clear();
    await dedup.clear();
    await chromeStorage.set(EPOCH_KEY, COLLECTOR_EPOCH);
    console.info(
      `[idiotbox] collector epoch ${stored ?? "none"} -> ${COLLECTOR_EPOCH}: ` +
        "cleared the queue so the fixed collectors can read those posts again",
    );
    return true;
  })();
  return flushed;
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await feedState.forgetTabId(tabId);
  // markClosed says whether this was the player's tab; only then do the
  // tabs we opened for it stop being needed.
  if (await feedState.markClosed(tabId)) await closeOwnTabs();
});

/** Wait for a freshly opened tab to finish loading. */
function waitForLoad(tabId, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    const done = (ok) => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/**
 * @returns {Promise<{added: number, reason?: string}>}
 */
/**
 * Collect one platform's unseen items. Nothing is queued here: the caller
 * interleaves every platform's batch first, so the playlist cuts between
 * sources instead of playing one feed to exhaustion.
 *
 * @param {string} platform
 * @param {{urgent?: boolean}} [options] urgent = the player is nearly dry, so
 *   scroll for more instead of settling for what is already on screen.
 * @returns {Promise<{items: object[], reason?: string}>}
 */
async function collectFrom(platform, { urgent = false } = {}) {
  const makeCollector = collectors[platform];
  if (!makeCollector) return { items: [], reason: "no collector" };

  const window = urgent ? URGENT_COOLDOWN_MS : COOLDOWN_MS;
  if (!(await feedState.cooledDown(platform, window))) {
    return { items: [], reason: "cooling down" };
  }
  await feedState.markRun(platform);

  const collector = makeCollector();

  try {
    // One tab, always ours, taken in turn. It used to keep a tab per
    // platform plus a work tab, and to prefer a tab the user already had
    // open — which meant scrolling a page they were reading.
    return await useTab(
      collector.openUrl,
      { keepIfLoaded: true },
      async (tabId) => {
        collector.bindTo(tabId);
        // Scrolling a feed nobody can see loads nothing unless it is awake.
        await collector.wake();

        if (!(await collector.isLoggedIn())) {
          return { items: [], reason: `not logged in to ${platform}` };
        }

        // `load` fires on the shell, not on the feed. Measured on a cold X
        // search page: it reported complete, logged in, with the account
        // chrome drawn — and zero posts, which appeared 660ms later. Reading
        // at that moment reads an empty page and calls the platform quiet.
        if (!(await collector.waitUntilListReady())) {
          return { items: [], reason: `${platform} feed did not render` };
        }

        const seen = await collector.extractVisibleItems();

        /*
         * A page full of posts that yields nothing is the shape of every
         * collector bug this project has had, and it is silent: the queue
         * simply stops growing while the channel replays what it already
         * had. X's `placementTracking` stopped meaning "advert" and the ad
         * filter quietly ate five of every six posts for weeks.
         *
         * So count the cards on the page and complain when none of them
         * survive. The reason reaches the player's status line too.
         */
        if (!seen.length) {
          const cards = await collector.countCards();
          if (cards > 0) {
            console.warn(
              `[${platform}] ${cards} cards on the page, none usable — ` +
                "the site's markup has probably changed",
            );
            return { items: [], reason: `${platform} markup changed` };
          }
        }

        // What is on screen is three or four posts — X renders about a
        // screenful and recycles the nodes behind it. A visit that stops there
        // is a page load spent on a handful of cards, which is how the channel
        // ended up showing the same three posts. Scroll and keep every pass.
        if (!(await playerIsWatching())) {
          return { items: await dedup.filterNew(seen), reason: "player left" };
        }

        const passes = urgent ? SCROLL_PASSES_URGENT : SCROLL_PASSES;
        const scrolled = await collector.scrollAndLoadMore(passes);

        return { items: await dedup.filterNew([...seen, ...scrolled]) };
      },
    );
  } catch (error) {
    console.warn(`[${platform}] collection failed:`, error.message);
    return { items: [], reason: error.message };
  }
}

async function collectAll({ urgent = false } = {}) {
  if (!(await playerIsWatching()))
    return { added: 0, reasons: ["player not watching"] };

  const sources = (await settings()).sources;
  const enabled = Object.keys(sources).filter(
    (p) => sources[p] && collectors[p],
  );

  if (!enabled.length) return { added: 0, reasons: ["no sources enabled"] };

  const results = await Promise.all(
    enabled.map((p) => collectFrom(p, { urgent })),
  );

  // Round-robin the platforms, then queue once. Ids are recorded even when the
  // queue rejects an item, so it is not re-parsed on every pass.
  const merged = interleave(results.map((result) => result.items));
  const { added } = await queue.append(merged);
  await dedup.markSeen(merged);

  return {
    added,
    reasons: results.map((result) => result.reason).filter(Boolean),
  };
}

/* ---- replies ----------------------------------------------------------- */

/**
 * Replies live on a post's own page, not in the feed, so each one costs a
 * page load. That is the traffic the scraping rules exist to limit, so:
 *
 *  - only the player asks, and only for cards it is about to show;
 *  - one dedicated tab, which this extension opened and therefore may
 *    navigate — a tab the user opened is never touched;
 *  - one post at a time, with a floor between them.
 */
const REPLY_RUN_KEY = "__replies";
const REPLY_COOLDOWN_MS = 10_000;
const WORK_TAB_KEY = "__work";
const MAX_REPLIES = 8;
/** A thread longer than this is a blog post, and the channel has to move on. */
const MAX_THREAD_PARTS = 8;
/** Scroll passes per visit: enough to be worth the page load. */
const SCROLL_PASSES = 3;
const SCROLL_PASSES_URGENT = 5;
/**
 * How many times to try for replies before accepting there are none.
 * A post page that never rendered its thread is not a post without replies.
 */
const MAX_REPLY_ATTEMPTS = 3;

let replyInFlight = false;

/**
 * The one tab Idiotbox owns. Everything happens here: timelines, trend
 * pages, searches, post pages, both platforms.
 *
 * A tab is unavoidable. X and Reddit render their feeds client-side in a
 * logged-in session, both refuse to be framed, and an offscreen document
 * cannot host them — reading the DOM of a real page is the entire premise.
 * But one is enough, and this is it: pinned, muted, never focused, closed
 * when the player goes away.
 *
 * It is also never a tab the user opened. Preferring an already-open tab
 * saved a page load and cost the user a page scrolling under them while
 * they were reading it.
 */
/**
 * Operations queue for the tab rather than sharing it.
 *
 * Collection runs the platforms together, and a reply fetch can land in the
 * middle of one. With a tab each that merely wasted tabs — two collectors
 * racing to open one both found none registered and opened their own, which
 * is where the extra pages came from. With one tab it would also mean
 * scraping a page that something else had just navigated away.
 */
let tabQueue = Promise.resolve();

/**
 * Take the tab, put it on `url`, do the work, hand it back.
 *
 * @param {string} url
 * @param {{keepIfLoaded?: boolean, keepIfSameSite?: boolean}} options
 *   keepIfLoaded: leave the tab alone if it is already on `url`.
 *   keepIfSameSite: leave it alone if it is anywhere on the same site — the
 *   caller will move it inside the app, which keeps a hidden page awake.
 * @param {(tabId: number) => Promise<any>} work
 */
/** Same scheme, host and port. */
function sameSite(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function useTab(url, options, work) {
  const run = async () => work(await acquireTab(url, options));
  const next = tabQueue.then(run, run);
  // The chain must survive a failed turn, or one error stops the channel.
  tabQueue = next.then(
    () => {},
    () => {},
  );
  return next;
}

async function acquireTab(
  url,
  { keepIfLoaded = false, keepIfSameSite = false } = {},
) {
  const existing = await feedState.getOwnTab(WORK_TAB_KEY);

  if (existing) {
    try {
      const tab = await chrome.tabs.get(existing);
      // Collecting a timeline twice running should scroll the page further,
      // not reload it to the top: the posts past the fold are the new ones.
      if (
        keepIfLoaded &&
        typeof tab.url === "string" &&
        tab.url.startsWith(url)
      ) {
        return existing;
      }
      if (keepIfSameSite && sameSite(tab.url, url)) return existing;
      await chrome.tabs.update(existing, { url });
      await waitForLoad(existing);
      return existing;
    } catch {
      await feedState.forgetOwnTab(WORK_TAB_KEY);
    }
  }

  const tab = await chrome.tabs.create({ url, pinned: true, active: false });
  await feedState.setOwnTab(WORK_TAB_KEY, tab.id);
  // `create` has no muted option, and an autoplaying video in a pinned tab
  // you did not ask for is the rudest thing this extension could do.
  try {
    await chrome.tabs.update(tab.id, { muted: true });
  } catch {
    // Not fatal: a tab that cannot be muted is still a usable tab.
  }
  await waitForLoad(tab.id);
  return tab.id;
}

/**
 * Fetch and attach replies for one queued item.
 * @returns {Promise<{attached: number, reason?: string}>}
 */
async function collectRepliesFor(itemId) {
  /*
   * `retry: true` on everything temporary. The player drops its in-flight
   * marker only when told to retry, so a plain refusal here meant the card
   * was never asked about again — and since it asks for two cards on every
   * advance while this floor is ten seconds, most requests collided and
   * most cards silently never got replies.
   */
  if (!(await playerIsWatching())) {
    return { attached: 0, reason: "player not watching", retry: true };
  }
  if (replyInFlight) return { attached: 0, reason: "busy", retry: true };
  // The feeder paces itself; this floor is for the player's direct requests.
  if (
    !feedInFlight &&
    !(await feedState.cooledDown(REPLY_RUN_KEY, REPLY_COOLDOWN_MS))
  ) {
    return { attached: 0, reason: "cooling down", retry: true };
  }

  const item = (await queue.all()).find((queued) => queued.id === itemId);
  if (!item) return { attached: 0, reason: "not queued" };
  if (item.repliesFetchedAt) return { attached: 0, reason: "already fetched" };
  if (!item.originalUrl) return { attached: 0, reason: "no post url" };

  const collector = collectors[item.platform]?.();
  if (!collector?.supportsReplies)
    return { attached: 0, reason: "replies unsupported" };

  replyInFlight = true;
  await feedState.markRun(REPLY_RUN_KEY);

  try {
    // A site that only draws for a visible page is moved inside the app it
    // is already running rather than reloaded: a reload is the one thing the
    // wake-up cannot reach. See `pageWake` in the base collector.
    //
    // If the tab is on another site — the last thing it did was Reddit —
    // it loads this site's home and goes to the post from there. Same one
    // page load as opening the post directly, but it ends on the path that
    // was measured to work in a hidden tab.
    const lazy = collector.drawsLazily;
    const landing = lazy ? collector.openUrl : item.originalUrl;

    return await useTab(landing, { keepIfSameSite: lazy }, async (tabId) => {
      collector.bindTo(tabId);
      await collector.goTo(item.originalUrl);

      // Let the thread render before reading it.
      await new Promise((resolve) => setTimeout(resolve, randomDelay()));

      // The player may have stopped watching during the page load.
      if (!(await playerIsWatching())) {
        return { attached: 0, reason: "player not watching", retry: true };
      }

      // Wait for the thread, rather than guessing at a delay. Reading an empty
      // page and recording "no replies" is how a post ends up permanently
      // without them.
      const ready = await collector.waitUntilReady();
      // Ready means the first reply is there. Give the rest a moment.
      if (ready) await collector.settle();
      const replies = ready ? await collector.extractReplies(MAX_REPLIES) : [];
      // The thread is on this page too, and a second visit for it would be a
      // page load we did not need.
      const thread = ready ? await collector.extractThread(MAX_THREAD_PARTS) : [];
      const attempts = (item.replyAttempts ?? 0) + 1;

      // We are on the post page anyway, so pick up the body while we are here:
      // Reddit shows only a headline in a listing, and the self-text lives
      // here. Never overwrite text we already have.
      const patch = { replies, replyAttempts: attempts };
      if (thread.length) patch.thread = thread;
      if (ready && !item.text) {
        const body = await collector.extractBody();
        if (body) patch.text = body;
      }

      // Only call it settled when the page actually rendered — or when we have
      // tried often enough that something else is wrong.
      const settled = ready || attempts >= MAX_REPLY_ATTEMPTS;
      if (settled) patch.repliesFetchedAt = Date.now();

      await queue.updateItem(item.id, patch);
      return {
        attached: replies.length,
        body: Boolean(patch.text),
        retry: !settled,
      };
    });
  } catch (error) {
    console.warn(
      `[${item.platform}] replies failed for ${item.id}:`,
      error.message,
    );
    const attempts = (item.replyAttempts ?? 0) + 1;
    const patch = { replyAttempts: attempts };
    if (attempts >= MAX_REPLY_ATTEMPTS) patch.repliesFetchedAt = Date.now();
    await queue.updateItem(item.id, patch);
    return {
      attached: 0,
      reason: error.message,
      retry: attempts < MAX_REPLY_ATTEMPTS,
    };
  } finally {
    replyInFlight = false;
  }
}

/**
 * What the person has chosen, validated. Read per use rather than cached:
 * the settings page writes straight to storage, and a channel that needed
 * restarting to pick up a change would be a poor one.
 */
async function settings() {
  return resolveSettings(await chromeStorage.get(SETTINGS_KEY, null));
}

/* ---- the feeder -------------------------------------------------------- */

/**
 * The channel has to keep filling while it plays, or it gives you ten posts
 * and then repeats. The player ticks; `planNextAction` decides whether
 * anything is due and what; this carries out at most one action per tick.
 *
 * Breadth comes from topics — a trend on X, a subreddit on Reddit. A home
 * timeline is one finite page, so a channel fed only from it circles. Reading
 * a topic's Top posts brings in things worth watching that it never had.
 */
const TOPICS_KEY = "topics";

/**
 * One action at a time. This one may stay in memory: a restarted worker has
 * no action in flight by definition.
 */
let feedInFlight = false;

/**
 * Gather the topic list for every platform that offers one.
 *
 * X publishes a trends page, which costs a page load to read. Reddit has no
 * such thing — its equivalent is a list of subreddits we already know, which
 * costs nothing. Both end up in one rotation, so no platform monopolises the
 * channel.
 */
async function collectTopics() {
  const topics = [];
  let loaded = 0;

  for (const [platform, make] of Object.entries(collectors)) {
    const collector = make();
    if (!collector?.supportsTopics) continue;

    try {
      // Reddit's topics are a list the person chooses; X's are scraped.
      const chosen =
        platform === "reddit" ? (await settings()).reddit.subreddits : null;

      const found =
        chosen ??
        (collector.topicsUrl
          ? await useTab(collector.topicsUrl, {}, async (tabId) => {
              await new Promise((resolve) =>
                setTimeout(resolve, randomDelay()),
              );
              if (!(await playerIsWatching())) return null;
              collector.bindTo(tabId);
              loaded += 1;
              return collector.extractTopics();
            })
          : await collector.extractTopics());

      if (found === null) break;
      for (const query of found) topics.push({ platform, query });
    } catch (error) {
      console.warn(`[${platform}] topics failed:`, error.message);
    }
  }

  await chromeStorage.set(TOPICS_KEY, {
    items: interleaveTopics(topics),
    fetchedAt: Date.now(),
  });
  return { topics: topics.length, loaded };
}

/**
 * Round-robin the topics by platform, so rotating through the list alternates
 * between them rather than playing all of X and then all of Reddit.
 */
function interleaveTopics(topics) {
  const byPlatform = new Map();
  for (const topic of topics) {
    if (!byPlatform.has(topic.platform)) byPlatform.set(topic.platform, []);
    byPlatform.get(topic.platform).push(topic);
  }
  return interleave([...byPlatform.values()]);
}

/** Collect one topic: a trend's Top posts, or a subreddit's. */
async function collectTopic(topic) {
  const collector = collectors[topic?.platform]?.();
  const url = collector?.topicUrl?.(topic.query);
  if (!url) return { added: 0, reason: "no topic url" };

  return useTab(url, {}, async (tabId) => {
    await new Promise((resolve) => setTimeout(resolve, randomDelay()));
    if (!(await playerIsWatching()))
      return { added: 0, reason: "player not watching" };

    collector.bindTo(tabId);
    const items = await collector.extractVisibleItems();
    const fresh = await dedup.filterNew(items);
    const { added } = await queue.append(fresh);
    await dedup.markSeen(fresh);

    return { added, topic: `${topic.platform}/${topic.query}` };
  });
}

/**
 * The next card worth fetching replies for.
 *
 * The player says which cards are coming up; those come first. Without that
 * the search starts at the front of the queue, which is the oldest card —
 * one the viewer saw ten minutes ago and will not see again soon.
 */
async function nextItemNeedingReplies(upcoming = []) {
  const items = await queue.all();
  const wants = (item) =>
    item &&
    !item.repliesFetchedAt &&
    !item.replies?.length &&
    (item.replyAttempts ?? 0) < MAX_REPLY_ATTEMPTS &&
    collectors[item.platform]?.()?.supportsReplies;

  for (const id of upcoming) {
    const item = items.find((queued) => queued.id === id);
    if (wants(item)) return item;
  }

  return items.find(wants);
}

/** One tick: do at most one thing, if the policy says anything is due. */
async function runFeedTick(remaining, upcoming = []) {
  if (feedInFlight) return { ok: true, action: null, reason: "busy" };

  const now = Date.now();
  const { history, topicCursor } = await feedState.feedView(now);

  const items = await queue.all();
  const pending = await nextItemNeedingReplies(upcoming);
  const { feed } = await settings();

  const plan = planNextAction(
    {
      now,
      playerWatching: await playerIsWatching(),
      inFlight: feedInFlight || replyInFlight,
      remaining: remaining ?? items.length,
      queueSize: items.length,
      topics: await chromeStorage.get(TOPICS_KEY, null),
      topicCursor,
      needsReplies: Boolean(pending),
      history,
    },
    feed,
  );

  if (!plan) return { ok: true, action: null, queued: items.length };

  console.info(
    `[feeder] ${plan.type}${plan.reason ? ` (${plan.reason})` : ""} — ` +
      `${items.length} queued, ${remaining ?? items.length} unplayed`,
  );

  feedInFlight = true;
  await feedState.recordAction(plan.type, {
    now,
    cursor: plan.nextCursor ?? null,
  });

  try {
    switch (plan.type) {
      case "topics":
        return { ok: true, action: "topics", ...(await collectTopics()) };

      case "search":
        return {
          ok: true,
          action: "search",
          ...(await collectTopic(plan.topic)),
        };

      case "replies":
        return {
          ok: true,
          action: "replies",
          ...(await collectRepliesFor(pending.id)),
        };

      case "timeline":
      default:
        return {
          ok: true,
          action: "timeline",
          ...(await collectAll({ urgent: plan.reason })),
        };
    }
  } catch (error) {
    console.warn("[feeder] tick failed:", error.message);
    return { ok: false, action: plan.type, reason: error.message };
  } finally {
    feedInFlight = false;
  }
}

/** Below this many unplayed items, go and scroll rather than wait. */
const URGENT_BELOW = 5;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case "PING":
      sendResponse({ ok: true });
      return false;

    case "PLAYER_READY":
      flushStaleContent()
        .then(() => feedState.markWatching(sender.tab?.id ?? null, true))
        .then(() => sendResponse({ ok: true }));
      return true;

    case "PLAYER_VISIBILITY":
      feedState
        .markWatching(sender.tab?.id ?? null, Boolean(message.visible))
        .then(() => sendResponse({ ok: true }));
      return true;

    case "PLAYER_CLOSED":
      feedState.markClosed(sender.tab?.id ?? null).then(async (wasPlayer) => {
        if (wasPlayer) await closeOwnTabs();
        sendResponse({ ok: true });
      });
      return true;

    case "FEED_TICK":
      // The tick is the heartbeat: it refreshes presence before planning, so
      // a worker that was killed and restarted knows within one tick that
      // somebody is still watching, instead of refusing to collect for good.
      // The flush is also hung off the tick, because a worker restarted
      // mid-session never sees another PLAYER_READY.
      flushStaleContent()
        .then(() =>
          feedState.markWatching(
            sender.tab?.id ?? null,
            message.visible !== false,
          ),
        )
        .then(() => queue.remove(message.played ?? []))
        .then(() => runFeedTick(message.remaining, message.upcoming ?? []))
        .then(sendResponse);
      return true;

    case "REQUEST_REPLIES":
      collectRepliesFor(message.id).then((result) =>
        sendResponse({ ok: true, ...result }),
      );
      return true;

    case "REQUEST_MORE_CONTENT": {
      // Async reply: returning true keeps the channel open.
      const urgent = (message.remaining ?? 0) < URGENT_BELOW;
      collectAll({ urgent }).then((result) =>
        sendResponse({ ok: true, ...result }),
      );
      return true;
    }

    default:
      return false;
  }
});
