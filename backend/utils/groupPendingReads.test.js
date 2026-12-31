const test = require('node:test');
const assert = require('node:assert/strict');
const groupPendingReads = require('./groupPendingReads');

test('a burst rolls over to bounded groups and preserves every input exactly once', async () => {
  const group = groupPendingReads();
  const batches = [];
  const values = Array.from({ length: 150 }, (_, i) => i);
  const responses = await Promise.all(values.map(i => group('same', inputs => {
    batches.push(inputs);
    return inputs;
  }, i)));
  assert.deepEqual(batches.map(batch => batch.length), [64, 64, 22]);
  assert.deepEqual(batches.flat(), values);
  assert.ok(responses.every((batch, i) => batch.includes(i)));
});

test('only identical pending requests share a snapshot', async () => {
  const group = groupPendingReads();
  const started = Promise.withResolvers(), paused = Promise.withResolvers();
  const original = group('sellerA/1', () => {
    started.resolve();
    return paused.promise;
  });
  assert.equal(group('sellerA/1', () => assert.fail()), original);
  await started.promise;
  assert.deepEqual(await Promise.all([
    group('sellerA/1', async () => 'new terms'),
    group('sellerB/1', async () => 'other seller'),
    group('sellerA/2', async () => 'other page'),
  ]), ['new terms', 'other seller', 'other page']);
  paused.resolve('original terms');
  assert.equal(await original, 'original terms');
});

test('all waiters see a read failure and retry with a fresh read', async () => {
  const group = groupPendingReads();
  let calls = 0;
  const failed = () => group('page', () => { calls++; throw Error('offline'); });
  await Promise.all([assert.rejects(failed(), /offline/), assert.rejects(failed(), /offline/)]);
  assert.equal(calls, 1);
  assert.equal(await group('page', async () => 'online'), 'online');
});
