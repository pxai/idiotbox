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
 */
export function pageScrollAndWait() {
  window.scrollBy(0, window.innerHeight * 2);
  return new Promise((resolve) => setTimeout(() => resolve(document.title), 1200));
}

export class BaseCollector {
  /**
   * @param {object} config
   * @param {string} config.platform          e.g. 'x'
   * @param {string[]} config.urlPatterns     chrome.tabs.query match patterns
   * @param {string} config.openUrl           where to open a background tab if none is open
   * @param {{isLoggedIn: Function, extractVisibleItems: Function}} config.page
   */
  constructor({ platform, urlPatterns, openUrl, page }) {
    if (new.target === BaseCollector) {
      throw new TypeError('BaseCollector is abstract; extend it');
    }
    this.platform = platform;
    this.urlPatterns = urlPatterns;
    this.openUrl = openUrl;
    this.page = page;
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

  /** Poll a cheap page predicate until it says yes, or time runs out. */
  async #pollUntil(predicate, timeoutMs, intervalMs) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      try {
        if (await this.#inject(predicate)) return true;
      } catch {
        // Tab still navigating; try again on the next turn.
      }
      await this.pause(intervalMs);
    }

    return false;
  }

  /** Run one of the self-contained page functions in a tab. */
  async #inject(func) {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, func });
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
    const items = [];

    for (const entry of raw) {
      try {
        const item = this.normalize(entry);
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
