import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCount, parseCount, rankReplies, replyScore } from '../src/core/replies.js';

const reply = (text, score) => ({ text, score, metrics: { likes: score } });

test('replyScore prefers an explicit score, then likes', () => {
  assert.equal(replyScore({ score: 10, metrics: { likes: 99 } }), 10);
  assert.equal(replyScore({ metrics: { likes: 99 } }), 99);
  assert.equal(replyScore({ score: 0 }), 0);
});

test('no numbers means null, which is not zero', () => {
  assert.equal(replyScore({ text: 'hi' }), null);
  assert.equal(replyScore(null), null);
  assert.equal(replyScore({ score: 'lots' }), null);
});

test('ranking puts the most valued first', () => {
  const ranked = rankReplies([reply('a', 5), reply('b', 500), reply('c', 50)]);
  assert.deepEqual(ranked.map((r) => r.text), ['b', 'c', 'a']);
});

test('unscored replies sort last, keeping the page order among themselves', () => {
  const ranked = rankReplies([
    { text: 'none-1' },
    reply('scored', 3),
    { text: 'none-2' },
  ]);
  assert.deepEqual(ranked.map((r) => r.text), ['scored', 'none-1', 'none-2']);
});

test('a tie keeps the order the platform gave', () => {
  const ranked = rankReplies([reply('first', 10), reply('second', 10)]);
  assert.deepEqual(ranked.map((r) => r.text), ['first', 'second']);
});

test('zero scores below nothing-at-all is still ordered sensibly', () => {
  const ranked = rankReplies([{ text: 'unknown' }, reply('zero', 0)]);
  assert.deepEqual(ranked.map((r) => r.text), ['zero', 'unknown']);
});

test('ranking does not mutate its input', () => {
  const input = [reply('a', 1), reply('b', 2)];
  rankReplies(input);
  assert.deepEqual(input.map((r) => r.text), ['a', 'b']);
});

test('ranking tolerates junk', () => {
  assert.deepEqual(rankReplies(undefined), []);
  assert.deepEqual(rankReplies('nope'), []);
});

test('parseCount reads the shapes platforms print', () => {
  assert.equal(parseCount('42'), 42);
  assert.equal(parseCount('3,456'), 3456);
  assert.equal(parseCount('1.2K'), 1200);
  assert.equal(parseCount('2M'), 2_000_000);
  assert.equal(parseCount('1.5B'), 1_500_000_000);
  assert.equal(parseCount(' 12k '), 12_000);
  assert.equal(parseCount(7), 7);
});

test('parseCount refuses what is not a count', () => {
  assert.equal(parseCount('lots'), null);
  assert.equal(parseCount(''), null);
  assert.equal(parseCount(null), null);
  assert.equal(parseCount(undefined), null);
});

test('formatCount shortens for the screen', () => {
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1200), '1.2K');
  assert.equal(formatCount(18_400), '18K');
  assert.equal(formatCount(2_000_000), '2M');
  assert.equal(formatCount(null), '');
});
