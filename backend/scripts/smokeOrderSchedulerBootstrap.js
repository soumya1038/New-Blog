// Verify actual cold-start recovery. This process never loads a .env file.
// The child has only a disposable Redis and MongoDB and exits before cleanup.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { withRedis } = require('./financialTestRedis');
const { withReplica } = require('./runRazorpayTestReplica');

async function child() {
  assert.match(process.env.REDIS_URL, /^redis:\/\/:[a-f0-9]{64}@127\.0\.0\.1:\d+$/);
  assert.match(process.env.ORDER_TEST_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.ORDER_TEST_URI, { dbName: 'order_startup_test' });
  const { scheduleJob, schedulerProbe, scheduleHealthy } = require('../jobs/autoCompleteOrders');
  await Promise.all([scheduleJob(), scheduleJob()]);
  assert.equal(await schedulerProbe(), 'retrying');
  assert.equal(await scheduleHealthy(), false);
  process.send('retrying');
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && !(await scheduleHealthy())) await wait(200);
  assert.equal(await schedulerProbe(), true);
  await scheduleJob();
  await mongoose.disconnect();
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  if (process.argv[2] === '--no-redis') {
    delete process.env.REDIS_URL;
    assert.match(process.env.ORDER_TEST_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    const mongoose = require('mongoose');
    await mongoose.connect(process.env.ORDER_TEST_URI, { dbName: 'order_timer_test' });
    const { Report } = require('../models/OfferReconciliation');
    const { boundary, cursor } = require('../jobs/orderCompletion');
    await Report.create({ _id: cursor, scope: 'order-completion', coveredThrough: new Date(0) });
    const { scheduleJob, schedulerProbe, scheduleHealthy } = require('../jobs/autoCompleteOrders');
    await scheduleJob();
    assert.equal(await schedulerProbe(), 'local-only');
    assert.equal(await scheduleHealthy(), false);
    const deadline = Date.now() + 4000;
    let state;
    do {
      await wait(100);
      state = await Report.findById(cursor).lean();
    } while (!state.lastCompletedAt && Date.now() < deadline);
    assert.deepEqual(state.coveredThrough, boundary(Date.now()));
    assert.equal(state.flagged, 0);
    await mongoose.disconnect();
    process.exit(0);
  }
  if (process.argv[2] === '--child') {
    await child();
    process.exit(0);
  }
  await withReplica(async uri => {
    const local = fork(__filename, ['--no-redis'], { windowsHide: true, timeout: 25000,
      env: { SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', ORDER_TEST_URI: uri,
        RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_CAMPAIGNS_ENABLED: 'false' } });
    assert.equal((await once(local, 'exit'))[0], 0);
    console.log('PASS development timer covers a missed slot without reporting Redis readiness');
  }, { compactCache: true });
  process.env.FINANCIAL_SPLIT_WORKER = '1';
  await withReplica(uri => withRedis(require('../jobs/queueService'), async ({ client, restart }) => {
    let proc, exited;
    const signal = AbortSignal.timeout(60000);
    try {
      const started = Date.now();
      await restart(async () => {
        proc = fork(__filename, ['--child'], {
          windowsHide: true, env: {
            SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', ORDER_TEST_URI: uri,
            REDIS_URL: process.env.REDIS_URL, QUEUE_SCHEDULER_COMMAND_TIMEOUT_MS: '1000',
            RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_CAMPAIGNS_ENABLED: 'false',
          },
        });
        exited = once(proc, 'exit');
        const [status] = await Promise.race([once(proc, 'message', { signal }), exited]);
        assert.equal(status, 'retrying');
      });
      const [code] = await Promise.race([exited, once(signal, 'abort')]);
      assert.equal(code, 0);
      const queue = new (require('bullmq').Queue)('auto-complete-orders', { connection: client });
      try {
        assert.equal(await require('../jobs/autoCompleteOrders').inspectSchedule(queue), true);
        assert.equal(await queue.getDelayedCount(), 1);
        console.log('PASS offline startup, automatic retry, one UTC schedule', { elapsedMs: Date.now() - started });
      } finally { await queue.close(); }
    } finally {
      if (proc && proc.exitCode === null) proc.kill();
      await exited;
    }
  }), { compactCache: true });
}

main().catch(error => {
  console.error('Scheduler startup test failed', error.code || error.name, error.stack?.split('\n').slice(1, 4).map(line => line.trim().match(/^at ([\w.]+)/)?.[1]));
  process.exit(1);
});
