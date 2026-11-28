import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isValidItem } from '../src/core/schema.js';
import {
  absoluteUrl,
  normalizeRedditPost,
  RedditCollector,
} from '../src/collectors/reddit-collector.js';

/**
 * The fixture holds what the injected scraper returns for a trimmed
 * `shreddit-post`: its attributes, one entry per post shape worth handling.
 * The DOM half is verified by hand against reddit.com — see AGENTS.md.
 */
const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures/shreddit-posts.json', import.meta.url), 'utf8'),
);
const byNote = (fragment) => fixtures.find((f) => f._note.startsWith(fragment));

test('absoluteUrl expands Reddit permalinks', () => {
  assert.equal(absoluteUrl('/r/a/comments/1/x/'), 'https://www.reddit.com/r/a/comments/1/x/');
  assert.equal(absoluteUrl('r/a/comments/1/x/'), 'https://www.reddit.com/r/a/comments/1/x/');
  assert.equal(absoluteUrl('https://www.reddit.com/r/a/'), 'https://www.reddit.com/r/a/');
  assert.equal(absoluteUrl(null), null);
});

test('every fixture post normalizes to a valid MediaItem', () => {
  for (const raw of fixtures) {
    const item = normalizeRedditPost(raw);
    assert.ok(item, `${raw._note} produced nothing`);
    assert.deepEqual(isValidItem(item), true, `${raw._note}: ${JSON.stringify(item)}`);
    assert.ok(item.id.startsWith('reddit_'));
    assert.ok(item.originalUrl.startsWith('https://www.reddit.com/'));
  }
});

test('a text post carries no media', () => {
  const item = normalizeRedditPost(byNote('text'));
  assert.deepEqual(item.media, []);
});

test('the post headline lands in title, not body text', () => {
  // The player renders `title` as a heading and justifies `text`; a Reddit
  // headline is the former. Self-text is not collected yet.
  const item = normalizeRedditPost(byNote('text'));
  assert.equal(item.title, 'What is the most useful thing you learned this year?');
  assert.equal(item.text, '');
});

test('the subreddit takes the headline slot and the user the handle', () => {
  const item = normalizeRedditPost(byNote('text'));
  assert.equal(item.author.name, 'r/AskReddit');
  assert.equal(item.author.handle, 'u/grace');
});

test('an image post uses its content href, not the preview thumbnail', () => {
  const item = normalizeRedditPost(byNote('image'));
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://i.redd.it/abc123.jpg', aspectRatio: null },
  ]);
});

test('a v.redd.it video falls back to the thumbnail', () => {
  // DASH/HLS cannot play in a plain <video>, so the card shows a still.
  const item = normalizeRedditPost(byNote('video'));
  assert.deepEqual(item.media, [
    { type: 'image', url: 'https://external-preview.redd.it/xyz789.jpg', aspectRatio: null },
  ]);
});

test('a video with no thumbnail still queues as a title card', () => {
  const item = normalizeRedditPost({ ...byNote('video'), thumbnail: null });
  assert.deepEqual(item.media, []);
  assert.equal(item.title, 'Five seconds of test pattern');
});

test('a link post with no media is a text card', () => {
  const item = normalizeRedditPost(byNote('link'));
  assert.deepEqual(item.media, []);
});

test('a gif keeps its own media type', () => {
  assert.equal(normalizeRedditPost(byNote('gif')).media[0].type, 'gif');
});

test('ids come from the Reddit fullname so they are stable', () => {
  const raw = byNote('image');
  assert.equal(normalizeRedditPost(raw).id, 'reddit_t3_2def45');
  assert.equal(normalizeRedditPost({ ...raw, title: 'edited' }).id, 'reddit_t3_2def45');
});

test('a post with no permalink is dropped', () => {
  assert.equal(normalizeRedditPost({ ...byNote('text'), permalink: null }), null);
});

test('a post with neither title nor media is dropped', () => {
  assert.equal(
    normalizeRedditPost({ ...byNote('link'), title: '   ', contentHref: 'https://example.com' }),
    null,
  );
});

test('a missing id falls back to the permalink', () => {
  const item = normalizeRedditPost({ ...byNote('text'), id: null });
  assert.ok(item.id.startsWith('reddit_https://www.reddit.com/'));
});

test('RedditCollector exposes the platform contract', () => {
  const collector = new RedditCollector();
  assert.equal(collector.platform, 'reddit');
  assert.ok(collector.urlPatterns.includes('https://www.reddit.com/*'));
  assert.equal(collector.normalize(byNote('text')).platform, 'reddit');
});

test('injected page functions are self-contained', () => {
  const collector = new RedditCollector();
  for (const fn of Object.values(collector.page)) {
    assert.equal(typeof new Function(`return (${fn.toString()})`)(), 'function');
  }
});
