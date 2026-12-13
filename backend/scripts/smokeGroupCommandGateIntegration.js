#!/usr/bin/env node
process.env.NODE_ENV = 'test';
delete process.env.REDIS_URL;

const assert = require('assert/strict');
const {
  closeGroupCommandGate,
  runGroupCommandGate,
} = require('../services/groupCommandGateService');

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const run = async () => {
  let sameGroupActive = 0;
  let sameGroupMaximum = 0;
  const executionOrder = [];
  await Promise.all(Array.from({ length: 20 }, (_, index) => (
    runGroupCommandGate({
      groupId: 'same-group',
      work: async () => {
        sameGroupActive += 1;
        sameGroupMaximum = Math.max(sameGroupMaximum, sameGroupActive);
        executionOrder.push(index);
        await delay(2);
        sameGroupActive -= 1;
      },
    })
  )));
  assert.equal(sameGroupMaximum, 1);
  assert.deepEqual(executionOrder, Array.from({ length: 20 }, (_, index) => index));

  let crossGroupActive = 0;
  let crossGroupMaximum = 0;
  await Promise.all(['group-a', 'group-b'].map(groupId => runGroupCommandGate({
    groupId,
    work: async () => {
      crossGroupActive += 1;
      crossGroupMaximum = Math.max(crossGroupMaximum, crossGroupActive);
      await delay(20);
      crossGroupActive -= 1;
    },
  })));
  assert.equal(crossGroupMaximum, 2);

  await assert.rejects(
    runGroupCommandGate({
      groupId: 'error-release',
      work: async () => {
        throw new Error('expected gate work failure');
      },
    }),
    /expected gate work failure/
  );
  assert.equal(
    await runGroupCommandGate({
      groupId: 'error-release',
      work: async () => 'released',
    }),
    'released'
  );

  console.log('group command local FIFO, partitioning, and error-release integration smoke ok');
};

run()
  .finally(closeGroupCommandGate)
  .catch(error => {
    console.error('[group-command-gate-smoke] Failed:', error);
    process.exitCode = 1;
  });
