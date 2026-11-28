/**
 * Everything a person can change, in one shape.
 *
 * Settings were scattered: sources under one storage key, layout under
 * another, and the timing and pacing values only as constants in the modules
 * that used them. This is the single record, and `resolveSettings` is the
 * only way to read it — stored values are never trusted, because a bad one
 * does not fail loudly here. It makes the channel unwatchable, or it makes
 * Idiotbox a nuisance to someone else's site.
 *
 * Pure: no chrome.*, no DOM.
 */
import { DEFAULT_LAYOUT, resolveLayout } from './layout.js';
import { DEFAULT_SOURCES, SUPPORTED_SOURCES } from './sources.js';
import { DEFAULT_TIMING } from './playback.js';
import { DEFAULT_FEED_POLICY } from './feeder.js';
import { DEFAULT_SUBREDDITS } from '../collectors/reddit-collector.js';

export const SETTINGS_KEY = 'settings';

/** At most this many subreddits in the rotation — it is a channel, not a reader. */
export const MAX_SUBREDDITS = 12;

/**
 * Hard limits on what the UI may set, as [min, max].
 *
 * The pacing ones are not preferences. They decide whether Idiotbox is a
 * polite visitor to someone else's site, and the answer cannot be "whatever
 * the slider allows". Anything outside these bounds is clamped, not
 * rejected, so a stale or hand-edited value still leaves a working channel.
 */
export const LIMITS = {
  'timing.text': [3_000, 20_000],
  'timing.textCap': [6_000, 60_000],
  'timing.image': [3_000, 60_000],
  'timing.gif': [3_000, 60_000],
  'timing.videoCap': [5_000, 300_000],
  'timing.wordsPerMinute': [60, 600],
  'timing.settleMs': [0, 10_000],
  'feed.minGapMs': [8_000, 120_000],
  'feed.maxPerMinute': [1, 6],
  'feed.maxPerHour': [10, 120],
  'feed.topicsTtlMs': [5 * 60_000, 2 * 60 * 60_000],
  'feed.targetQueue': [10, 150],
  'feed.maxQueue': [20, 500],
  'feed.urgentRemaining': [1, 20],
};

export const DEFAULT_SETTINGS = {
  sources: { ...DEFAULT_SOURCES },
  layout: { ...DEFAULT_LAYOUT },
  timing: { ...DEFAULT_TIMING },
  feed: { ...DEFAULT_FEED_POLICY },
  reddit: { subreddits: [...DEFAULT_SUBREDDITS] },
};

const clamp = (value, [min, max], fallback) => {
  // Number(null) is 0 and Number(false) is 0, and a stored null means "not
  // set", not "zero" — clamping it to the floor would silently accept it.
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
};

/** A subreddit name, or null. Shared with the collector's url builder. */
export function cleanSubreddit(name) {
  const clean = typeof name === 'string' ? name.trim().replace(/^\/?r\//i, '') : '';
  return /^[a-z0-9_]{2,21}$/i.test(clean) ? clean : null;
}

/** Parse what someone typed into a subreddit list: commas, spaces or lines. */
export function parseSubreddits(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,]+/);
  const names = [];

  for (const entry of raw) {
    const clean = cleanSubreddit(entry);
    // Case-insensitive duplicates: r/Science and r/science are one subreddit.
    if (clean && !names.some((kept) => kept.toLowerCase() === clean.toLowerCase())) {
      names.push(clean);
    }
    if (names.length >= MAX_SUBREDDITS) break;
  }

  return names;
}

/**
 * Stored settings -> settings that are safe to act on.
 * Anything missing, junk or out of bounds falls back to the default.
 */
export function resolveSettings(stored) {
  const input = stored && typeof stored === 'object' ? stored : {};

  const sources = { ...DEFAULT_SOURCES };
  for (const platform of SUPPORTED_SOURCES) {
    const value = input.sources?.[platform];
    if (typeof value === 'boolean') sources[platform] = value;
  }

  const timing = { ...DEFAULT_TIMING };
  const feed = { ...DEFAULT_FEED_POLICY };

  for (const [key, bounds] of Object.entries(LIMITS)) {
    const [section, field] = key.split('.');
    const target = section === 'timing' ? timing : feed;
    target[field] = clamp(input[section]?.[field], bounds, DEFAULT_SETTINGS[section][field]);
  }

  // A cap below the floor would hold every card for the floor and never
  // reward a longer post, which is not what either value means.
  if (timing.textCap < timing.text) timing.textCap = timing.text;

  const subreddits = parseSubreddits(input.reddit?.subreddits);

  return {
    sources,
    layout: resolveLayout(input.layout),
    timing,
    feed,
    // An empty list would leave Reddit with no topics at all; the defaults
    // are a starting point, not a preference to be erased.
    reddit: { subreddits: subreddits.length ? subreddits : [...DEFAULT_SUBREDDITS] },
  };
}
