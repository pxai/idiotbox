import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseVersion } from '../scripts/version.js';

test('the patch number is the commit count', () => {
  assert.equal(releaseVersion('0.3.0', 34), '0.3.34');
  assert.equal(releaseVersion('1.2', 7), '1.2.7');
});

test('every merge ships a higher version than the last', () => {
  // What the Web Store checks: the next upload must compare greater.
  const parts = (v) => v.split('.').map(Number);
  const [a, b] = [releaseVersion('0.3.0', 34), releaseVersion('0.3.0', 35)].map(parts);
  assert.ok(b[2] > a[2] && a[0] === b[0] && a[1] === b[1]);
});

test('without a count it falls back to major.minor.0', () => {
  assert.equal(releaseVersion('0.3.5', null), '0.3.0');
});

test('a version Chrome would reject is refused at build time', () => {
  assert.throws(() => releaseVersion('v0.3', 1));
  assert.equal(releaseVersion('0.3.0', 70000), '0.3.65535');
});
