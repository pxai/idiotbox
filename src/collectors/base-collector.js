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

  /** Run one of the self-contained page functions in a tab. */
  async #inject(func) {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, func });
    return result?.result;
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
  async scrollAndLoadMore() {
    await this.#inject(pageScrollAndWait);
    await new Promise((resolve) => setTimeout(resolve, randomDelay()));
    return this.extractVisibleItems();
  }
}
