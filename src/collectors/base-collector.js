/**
 * The contract every platform collector implements.
 *
 * ## Why collectors are shaped like this
 *
 * MV3 has no bundler here, and `chrome.scripting.executeScript({ func })`
 * *serializes the function source* and runs it in the page. A serialized
 * function therefore cannot reference anything from its module — no imports,
 * no module-level constants, no helpers. Only globals (`document`, `window`).
 *
 * So each collector is split in two:
 *
 *   - `page.*`  self-contained functions that are injected into the tab. They
 *               return plain, boring objects. Not unit-tested — verified by
 *               hand against the real site, because only the real DOM can.
 *   - `normalize(raw)`  a pure function mapping one of those raw objects to a
 *               MediaItem. This is where the logic lives, and it is tested.
 *
 * A subclass supplies `page` and `normalize`; this base class does the
 * injecting, the error isolation and the validation.
 */
import { validateItem } from '../core/schema.js';

/** Human-ish pause between scroll actions, per the scraping rules in AGENTS.md. */
export const SCROLL_DELAY_RANGE_MS = [1500, 3000];

/** Never scroll a feed more than this many times in one visit. */
export const MAX_SCROLL_PASSES = 5;

/**
 * How long to wait for a page to render what we came for, and how often to
 * ask. A post page draws the post first and the thread a moment later.
 */
export const READY_POLL = { timeoutMs: 12_000, intervalMs: 600 };

export const randomDelay = ([min, max] = SCROLL_DELAY_RANGE_MS) =>
  min + Math.random() * (max - min);

/**
 * Injected. Scrolls to pull more posts out of an infinite feed.
 * Self-contained on purpose — see the note above.
 *
 * The `scroll` event is dispatched by hand because the tab we read is never
 * on screen, and a hidden page is not sent one: the browser delivers scroll
 * events while rendering, and it does not render a page nobody can see.
 */
export function pageScrollAndWait() {
  window.scrollBy(0, window.innerHeight * 2);
  window.dispatchEvent(new Event('scroll'));
  return new Promise((resolve) => setTimeout(() => resolve(document.title), 1200));
}

/*
 * ---- Reading a page nobody is looking at -------------------------------
 *
 * The tab Idiotbox reads is pinned, muted and never shown — and a hidden
 * tab does not render. Chrome runs no animation frames for it and delivers
 * no scroll or resize events, so a page that draws its content lazily simply
 * does not draw it.
 *
 * X is that page. Measured on a live post page, the same tab, hidden for
 * twenty seconds: one article (the post itself) the whole time. Shown: eight
 * within a second. The extension waits for more than one article before it
 * reads replies, so on X it waited, gave up, and after three tries recorded
 * the post as having no replies, for good. Reddit puts its comments in the
 * page's HTML, which is why Reddit got comments and X never did.
 *
 * The three functions below are what makes the difference, measured in the
 * same hidden tab: animation frames alone got it from one article to three;
 * with scroll and resize nudges as well, fourteen.
 *
 * They only ever run in the extension's own tab. A tab the user opened is
 * never touched, so their pages are never patched.
 */

/**
 * Injected into the page's own world: run animation frames on a timer while
 * the page is hidden, which is the only time the browser does not run them.
 *
 * It has to be the page's world, not the extension's isolated one — the
 * point is to change what the site's own code gets when it asks for a frame.
 */
export function pageWake() {
  if (window.__idiotboxAwake) return true;
  window.__idiotboxAwake = true;

  const realRequest = window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame.bind(window);
  const timers = new Map();
  let nextId = 1e9;

  window.requestAnimationFrame = (callback) => {
    if (!document.hidden) return realRequest(callback);
    nextId += 1;
    const id = nextId;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        callback(performance.now());
      }, 16),
    );
    return id;
  };

  window.cancelAnimationFrame = (id) => {
    if (timers.has(id)) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    } else {
      realCancel(id);
    }
  };

  return true;
}

/**
 * Injected: the events a visible page would have been sent on its own.
 * A small scroll, so the post at the top stays rendered while the replies
 * under it are drawn.
 */
export function pageNudge() {
  window.scrollBy(0, 250);
  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('resize'));
  return true;
}

/**
 * Injected into the page's own world: go to `url` the way the site's own
 * links do, without reloading.
 *
 * A reload throws away everything `pageWake` set up, and the site's first
 * frames are queued before anything can be injected — so a fresh page load
 * in a hidden tab is the one case the wake-up cannot reach. Navigating
 * inside the app that is already running keeps it awake, and costs X one
 * request instead of a page load.
 *
 * What was on screen before is marked, so "has the new page drawn yet" is
 * not answered by the old page's leftovers.
 *
 * @returns {'already-there' | 'navigated' | 'other-site'}
 */
export function pageNavigateInApp(url) {
  const target = new URL(url, location.href);
  if (target.origin !== location.origin) return 'other-site';
  if (target.pathname === location.pathname) return 'already-there';

  for (const article of document.querySelectorAll('article')) {
    article.setAttribute('data-idiotbox-stale', '');
  }
  history.pushState({}, '', target.pathname + target.search);
  window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  return 'navigated';
}

export class BaseCollector {
  /**
   * @param {object} config
   * @param {string} config.platform          e.g. 'x'
   * @param {string[]} config.urlPatterns     chrome.tabs.query match patterns
   * @param {string} config.openUrl           where to open a background tab if none is open
   * @param {{isLoggedIn: Function, extractVisibleItems: Function}} config.page
   */
  constructor({ platform, urlPatterns, openUrl, page, drawsLazily = false }) {
    if (new.target === BaseCollector) {
      throw new TypeError('BaseCollector is abstract; extend it');
    }
    this.platform = platform;
    this.urlPatterns = urlPatterns;
    this.openUrl = openUrl;
    this.page = page;
    /**
     * Does this site draw its content only for a page someone is looking at?
     * Then it has to be woken and nudged in our hidden tab — see `pageWake`.
     */
    this.drawsLazily = drawsLazily;
  }

  /**
   * Let a hidden page draw. Safe to call repeatedly; a no-op for sites that
   * render without being looked at.
   */
  async wake() {
    if (!this.drawsLazily) return false;
    try {
      return Boolean(await this.#inject(pageWake, { world: 'MAIN' }));
    } catch (error) {
      console.warn(`[${this.platform}] could not wake the page:`, error.message);
      return false;
    }
  }

  /**
   * Go to a post inside the app the tab is already running, if it is running
   * this site — which keeps the page awake. Anything else is left to a normal
   * page load, which the caller has already done.
   *
   * @returns {Promise<'already-there'|'navigated'|'other-site'|'not-needed'>}
   */
  async goTo(url) {
    if (!this.drawsLazily) return 'not-needed';
    await this.wake();
    return this.#inject(pageNavigateInApp, { world: 'MAIN', args: [url] });
  }

  /**
   * After the page says it is ready, keep nudging until it has drawn enough
   * to read, or stops drawing more.
   *
   * "Ready" means the first reply is there. In a hidden tab the rest arrive
   * about one per nudge — the browser clamps a hidden page's timers to once
   * a second, and the frames we run for it ride on those timers. Measured on
   * a live post, hidden throughout: 1, 3, 5, 7, 8 replies at two-second
   * intervals. A fixed three nudges read one.
   *
   * @param {{enough?: number, maxPasses?: number}} [options]
   * @returns {Promise<number>} cards on the page when it stopped
   */
  async settle({ enough = 10, maxPasses = 8 } = {}) {
    if (!this.drawsLazily) return 0;

    let last = -1;
    let still = 0;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      await this.#inject(pageNudge);
      await this.pause(1000);

      const cards = await this.countCards();
      if (cards >= enough) return cards;
      // Two passes with nothing new: that is all there is.
      still = cards === last ? still + 1 : 0;
      if (still >= 2) return cards;
      last = cards;
    }
    return last;
  }

  /** Map one raw scraped object to a MediaItem, or null to drop it. */
  // eslint-disable-next-line no-unused-vars
  normalize(raw, now = Date.now()) {
    throw new Error(`${this.constructor.name} must implement normalize()`);
  }

  /**
   * Map one raw scraped reply to `{ author, text }`, or null to drop it.
   * Only needed by collectors that provide `page.extractReplies`.
   */
  // eslint-disable-next-line no-unused-vars
  normalizeReply(raw) {
    return null;
  }

  /** Can this collector read a post's replies at all? */
  get supportsReplies() {
    return typeof this.page.extractReplies === 'function';
  }

  /**
   * Wait for a feed page to actually draw its posts.
   *
   * Collectors that cannot say are assumed ready: the caller still reads
   * what is there and scrolls, so the worst case is the old behaviour.
   */
  async waitUntilListReady(timeoutMs = READY_POLL.timeoutMs, intervalMs = READY_POLL.intervalMs) {
    if (typeof this.page.isListReady !== 'function') return true;
    return this.#pollUntil(this.page.isListReady, timeoutMs, intervalMs);
  }

  /**
   * How many post-shaped things the page is showing, usable or not.
   *
   * Only asked when an extraction came back empty, to tell "the feed is
   * quiet" apart from "we no longer understand this page". A collector
   * that cannot count says zero, which reads as the former.
   */
  async countCards() {
    if (typeof this.page.countCards !== 'function') return 0;
    const count = await this.#inject(this.page.countCards);
    return Number.isFinite(count) ? count : 0;
  }

  /** Can it tell a thread — the author continuing — from a reply? */
  get supportsThread() {
    return typeof this.page.extractThread === 'function';
  }

  /**
   * Raw scraped thread parts → pages of a card.
   * Only needed by collectors that provide `page.extractThread`.
   */
  // eslint-disable-next-line no-unused-vars
  normalizeThread(raw) {
    return [];
  }

  /**
   * Can this collector offer topics — things to look at beyond the timeline?
   *
   * Two flavours, because the platforms differ: X publishes a trends page
   * that has to be read, while Reddit has no such thing and instead has
   * subreddits, which are a fixed list we already know. Both rotate through
   * the same feeder policy.
   */
  get supportsTopics() {
    return Boolean(this.topicsUrl) || this.staticTopics().length > 0;
  }

  /** The page listing topics, for platforms that publish one. */
  get topicsUrl() {
    return null;
  }

  /** Topics known without loading anything. Free; no page load, no delay. */
  staticTopics() {
    return [];
  }

  /** Where to collect posts for a topic. */
  // eslint-disable-next-line no-unused-vars
  topicUrl(topic) {
    return null;
  }

  /** Clean a scraped topic cell into a usable topic, or null to drop it. */
  // eslint-disable-next-line no-unused-vars
  normalizeTopic(lines) {
    return null;
  }

  /**
   * The topics this platform offers right now.
   *
   * For a static list this costs nothing. For a published page, the tab must
   * already be showing it — the worker navigates, this reads.
   *
   * @returns {Promise<string[]>} most prominent first
   */
  async extractTopics(limit = 12) {
    const statics = this.staticTopics();
    if (!this.topicsUrl) return statics.slice(0, limit);
    if (typeof this.page.extractTopics !== 'function') return statics.slice(0, limit);

    const raw = (await this.#inject(this.page.extractTopics)) ?? [];
    const topics = [];

    for (const entry of raw) {
      try {
        const topic = this.normalizeTopic(entry);
        if (topic && !topics.includes(topic)) topics.push(topic);
        if (topics.length >= limit) break;
      } catch (error) {
        console.warn(`[${this.platform}] failed to read a topic:`, error.message);
      }
    }

    return topics;
  }

  /**
   * The post's own body text, read from its page.
   *
   * Some platforms put the body behind a click from the feed — Reddit shows
   * a headline in a listing and the text only on the post page. Since we are
   * already there for the replies, we may as well bring the body back.
   */
  async extractBody() {
    if (typeof this.page.extractBody !== 'function') return '';
    const text = await this.#inject(this.page.extractBody);
    return typeof text === 'string' ? text.trim() : '';
  }

  /**
   * The author's own continuations on a post page, as pages of the card.
   *
   * Capped: a forty-part thread is a blog post, and a channel that stops to
   * read one out has stopped being a channel.
   */
  async extractThread(limit = 8) {
    if (!this.supportsThread) return [];

    try {
      const raw = (await this.#inject(this.page.extractThread)) ?? [];
      return this.normalizeThread(raw).slice(0, limit);
    } catch (error) {
      console.warn(`[${this.platform}] failed to read a thread:`, error.message);
      return [];
    }
  }

  /**
   * Poll a cheap page predicate until it says yes, or time runs out.
   *
   * For a site that only draws for a visible page, every miss is followed by
   * a nudge: waiting alone is waiting for events a hidden tab is never sent.
   */
  async #pollUntil(predicate, timeoutMs, intervalMs) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      try {
        if (await this.#inject(predicate)) return true;
        if (this.drawsLazily) await this.#inject(pageNudge);
      } catch {
        // Tab still navigating; try again on the next turn.
      }
      await this.pause(intervalMs);
    }

    return false;
  }

  /**
   * Run one of the self-contained page functions in a tab.
   *
   * The extension's isolated world by default, which sees the same DOM as
   * the page. `world: 'MAIN'` only where the point is to change what the
   * site's own code sees.
   */
  async #inject(func, { args, world } = {}) {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: this.tabId },
      func,
      ...(args ? { args } : {}),
      ...(world ? { world } : {}),
    });
    return result?.result;
  }

  /**
   * Human-paced wait between actions on a page.
   *
   * A named seam rather than an inline timer: the delays are a rule about
   * how we treat other people's sites, so they belong somewhere a test can
   * see them and a reader can find them.
   */
  async pause(ms = randomDelay()) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** @param {number} tabId */
  bindTo(tabId) {
    this.tabId = tabId;
    return this;
  }

  /** Does the DOM say the user has a session? */
  async isLoggedIn() {
    return Boolean(await this.#inject(this.page.isLoggedIn));
  }

  /**
   * Scrape what is currently rendered and normalize it.
   * One bad post never takes the batch down with it.
   *
   * @returns {Promise<object[]>} valid MediaItems
   */
  async extractVisibleItems() {
    const raw = (await this.#inject(this.page.extractVisibleItems)) ?? [];
    const sources = await this.#mediaSources();
    const items = [];

    for (const entry of raw) {
      try {
        const item = this.normalize(this.enrich(entry, sources));
        if (!item) continue;
        const errors = validateItem(item);
        if (errors.length) {
          console.warn(`[${this.platform}] dropped an item:`, errors.join('; '));
          continue;
        }
        items.push(item);
      } catch (error) {
        console.warn(`[${this.platform}] failed to parse a post:`, error.message);
      }
    }

    return items;
  }

  /**
   * What the page holds about its media beyond what the DOM shows — on X,
   * the mp4 behind a video that plays from a `blob:`. Read in the page's own
   * world, because that is where it lives. Optional: a failure here costs a
   * video, never the batch, so it is caught and the posts go out without.
   */
  async #mediaSources() {
    if (typeof this.page.extractMediaSources !== 'function') return null;
    try {
      const sources = await this.#inject(this.page.extractMediaSources, { world: 'MAIN' });
      return sources && typeof sources === 'object' ? sources : null;
    } catch (error) {
      console.warn(`[${this.platform}] could not read media sources:`, error.message);
      return null;
    }
  }

  /** Merge `#mediaSources` into one raw post. The default leaves it alone. */
  enrich(raw) {
    return raw;
  }

  /**
   * Read the replies on a post page the tab is already showing.
   * One bad reply never takes the rest down with it.
   *
   * @param {number} [limit] stop after this many usable replies
   * @returns {Promise<Array<{author: object, text: string}>>}
   */
  async extractReplies(limit = 8) {
    if (!this.supportsReplies) return [];

    const raw = (await this.#inject(this.page.extractReplies)) ?? [];
    const replies = [];

    for (const entry of raw) {
      try {
        const reply = this.normalizeReply(entry);
        if (reply?.text) replies.push(reply);
        if (replies.length >= limit) break;
      } catch (error) {
        console.warn(`[${this.platform}] failed to parse a reply:`, error.message);
      }
    }

    return replies;
  }

  /** Scroll the feed, wait for it to settle, then scrape again. */
  /**
   * Scroll the feed and keep everything each pass turns up.
   *
   * One screen of X is three or four posts, and it *recycles* its DOM nodes
   * as you scroll: posts that scrolled off are gone, not merely out of view.
   * So a visit that scrolls once and reads what is left brings back a
   * handful. Harvesting after every pass is what makes a visit worth the
   * page load — and scrolling a feed that is already open is far cheaper
   * than opening another page.
   *
   * @param {number} passes how many times to scroll
   * @returns {Promise<object[]>} everything seen across all passes, deduped
   */
  async scrollAndLoadMore(passes = 1) {
    const harvest = new Map();
    const rounds = Math.max(1, Math.min(passes, MAX_SCROLL_PASSES));

    for (let pass = 0; pass < rounds; pass += 1) {
      await this.#inject(pageScrollAndWait);
      // Human-paced, and it also gives the feed time to render what it just
      // fetched. Both matter.
      await this.pause();

      for (const item of await this.extractVisibleItems()) {
        if (item?.id) harvest.set(item.id, item);
      }
    }

    return [...harvest.values()];
  }

  /**
   * Wait until the page has rendered what we came for.
   *
   * A fixed delay is a guess, and on a slow post page it is the wrong one:
   * we read an empty thread, record it as "no replies", and never look
   * again. Polling a cheap predicate costs nothing on the network.
   *
   * @returns {Promise<boolean>} false if it never became ready
   */
  async waitUntilReady(timeoutMs = READY_POLL.timeoutMs, intervalMs = READY_POLL.intervalMs) {
    if (typeof this.page.isReady !== 'function') {
      await this.pause();
      return true;
    }

    return this.#pollUntil(this.page.isReady, timeoutMs, intervalMs);
  }
}
