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

  /** Can it tell us what is trending, and search for it? */
  get supportsTrends() {
    return typeof this.page.extractTrends === 'function' && typeof this.searchUrl === 'function';
  }

  /** The page listing trends, if this platform has one. */
  get trendsUrl() {
    return null;
  }

  /** Where to look for posts about a trend. */
  // eslint-disable-next-line no-unused-vars
  searchUrl(trend) {
    return null;
  }

  /** Clean a scraped trend cell into a search term, or null to drop it. */
  // eslint-disable-next-line no-unused-vars
  normalizeTrend(lines) {
    return null;
  }

  /**
   * Read the trend list off the page the tab is showing.
   * @returns {Promise<string[]>} search terms, most prominent first
   */
  async extractTrends(limit = 12) {
    if (!this.supportsTrends) return [];

    const raw = (await this.#inject(this.page.extractTrends)) ?? [];
    const trends = [];

    for (const entry of raw) {
      try {
        const name = this.normalizeTrend(entry);
        if (name && !trends.includes(name)) trends.push(name);
        if (trends.length >= limit) break;
      } catch (error) {
        console.warn(`[${this.platform}] failed to read a trend:`, error.message);
      }
    }

    return trends;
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
