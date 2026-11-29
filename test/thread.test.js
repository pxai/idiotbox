import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isThread, threadParts } from '../src/core/thread.js';

test('a post without a thread is a thread of one', () => {
  const parts = threadParts({ text: 'alone', media: [] });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].text, 'alone');
  assert.equal(isThread({ text: 'alone' }), false);
});

test('the post comes first, then its continuations', () => {
  const item = { text: 'one', media: [], thread: [{ text: 'two' }, { text: 'three' }] };
  assert.deepEqual(
    threadParts(item).map((p) => p.text),
    ['one', 'two', 'three'],
  );
  assert.equal(isThread(item), true);
});

test('empty continuations are dropped, media-only ones are kept', () => {
  // X leaves blank articles in a conversation, and a part can be a picture
  // with nothing written on it.
  const item = {
    text: 'one',
    thread: [{ text: '   ' }, { text: '', media: [{ type: 'image', url: 'https://i' }] }, {}],
  };
  const parts = threadParts(item);
  assert.equal(parts.length, 2);
  assert.equal(parts[1].media.length, 1);
});

test('the title belongs to the post, not to every page of it', () => {
  const parts = threadParts({ title: 'Headline', text: 'one', thread: [{ text: 'two' }] });
  assert.equal(parts[0].title, 'Headline');
  assert.equal(parts[1].title, '');
});

test('junk items do not throw', () => {
  assert.equal(threadParts(undefined).length, 1);
  assert.equal(threadParts({ thread: 'not an array' }).length, 1);
});
