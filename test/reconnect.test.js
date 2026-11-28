import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GONE, RECONNECTING, RECONNECT_WINDOW_MS, planReconnect } from '../src/core/reconnect.js';

const NOW = 1_700_000_000_000;

test('a first dead context reconnects by reloading the page', () => {
  // The symptom this rescues: the extension is reloaded, every message from
  // this page throws for ever, the channel replays what it has in memory and
  // the worker sits inactive because nothing ever reaches it.
  assert.deepEqual(planReconnect({ lastAttemptAt: null, now: NOW }), {
    action: 'reload',
    message: RECONNECTING,
  });
});

test('a second one straight away means the extension is gone, so stop', () => {
  // A page that reloads itself in a loop against a removed extension is
  // worse than a page that says what happened.
  assert.deepEqual(planReconnect({ lastAttemptAt: NOW - 5_000, now: NOW }), {
    action: 'wait',
    message: GONE,
  });
});

test('once the window has passed, reconnecting is allowed again', () => {
  const plan = planReconnect({ lastAttemptAt: NOW - RECONNECT_WINDOW_MS - 1, now: NOW });
  assert.equal(plan.action, 'reload');
});

test('junk in the marker does not stop a reconnect', () => {
  // sessionStorage hands back strings, and a private window hands back null.
  for (const lastAttemptAt of [null, undefined, '', 'nonsense', 0, NaN]) {
    assert.equal(planReconnect({ lastAttemptAt, now: NOW }).action, 'reload', String(lastAttemptAt));
  }
  assert.equal(planReconnect({ lastAttemptAt: String(NOW - 1_000), now: NOW }).action, 'wait');
});
