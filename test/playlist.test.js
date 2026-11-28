import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interleave } from '../src/core/playlist.js';

test('two groups alternate', () => {
  assert.deepEqual(interleave([['a1', 'a2', 'a3'], ['b1', 'b2', 'b3']]), [
    'a1', 'b1', 'a2', 'b2', 'a3', 'b3',
  ]);
});

test('a longer group keeps going once the other runs out', () => {
  assert.deepEqual(interleave([['a1', 'a2', 'a3'], ['b1']]), ['a1', 'b1', 'a2', 'a3']);
});

test('order within each group is preserved', () => {
  const merged = interleave([['a1', 'a2'], ['b1', 'b2']]);
  assert.ok(merged.indexOf('a1') < merged.indexOf('a2'));
  assert.ok(merged.indexOf('b1') < merged.indexOf('b2'));
});

test('one group passes through unchanged', () => {
  assert.deepEqual(interleave([['a1', 'a2']]), ['a1', 'a2']);
});

test('empty groups are ignored', () => {
  assert.deepEqual(interleave([[], ['b1'], []]), ['b1']);
  assert.deepEqual(interleave([[], []]), []);
});

test('junk input does not throw', () => {
  assert.deepEqual(interleave(undefined), []);
  assert.deepEqual(interleave([null, 'nope', ['a']]), ['a']);
});

test('three groups rotate', () => {
  assert.deepEqual(interleave([['a1', 'a2'], ['b1'], ['c1', 'c2']]), [
    'a1', 'b1', 'c1', 'a2', 'c2',
  ]);
});
