// Exercise the order scheduler in a disposable Redis. No order worker is started.
// Optionally point the second argument at a trusted previous backend checkout.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { Queue } = require('bullmq');
const { withRedis } = require('./financialTestRedis');
const { configureSchedule, inspectSchedule } = require('../jobs/autoCompleteOrders');

const name = 'auto-complete-orders';
const id = 'auto-complete-orders-recurring';
const interval = 6 * 60 * 60 * 1000;

async function verify(queue) {
  const schedules = await queue.getJobSchedulers(0, 1);
  assert.equal(schedules.length, 1);
  const [schedule] = schedules;
  assert.equal(schedule.name, 'run');
  assert.equal(schedule.key, id);
  assert.equal(schedule.pattern, '0 */6 * * *');
  assert.equal(schedule.tz, 'UTC');
  assert.equal(schedule.next % interval, 0);
  assert.equal(await queue.getDelayedCount(), 1);
  assert.equal(await queue.getWaitingCount(), 0);
  return schedule.next;
}

async function upgrade(client, queue, previous) {
  const load = createRequire(resolve(previous, 'package.json'));
  assert.match(load('bullmq/package.json').version, /^5\./);
  const legacy = new (load('bullmq').Queue)(name, { connection: client });
  try {
    // The only deletion is the exact legacy fixture just created on this
    // private instance. Unknown schedules must survive a failed startup.
    const job = await legacy.add('run', {}, { repeat: { every: interval }, jobId: id });
    const [entry] = await legacy.getRepeatableJobs();
    assert.ok(job.repeatJobKey && entry.key === job.repeatJobKey);
    assert.equal(Number(entry.every), interval);
    await assert.rejects(configureSchedule(queue), /legacy|unexpected auto-complete/i);
    assert.equal((await legacy.getRepeatableJobs())[0].key, entry.key);

    // Rehearse the two-step rollout with the old worker stopped.
    await legacy.upsertJobScheduler(id, { pattern: '0 */6 * * *', tz: 'UTC' }, { name: 'run', data: {} });
    assert.equal((await legacy.getJobScheduler(id)).next, entry.next);
    assert.equal(await legacy.removeRepeatableByKey(entry.key), true);
    assert.equal(await verify(legacy), entry.next);
    await configureSchedule(queue);
    assert.equal(await verify(queue), entry.next);
    await configureSchedule(legacy);
    assert.equal(await verify(legacy), entry.next);
    console.log('PASS legacy schedule refusal, migration, next run and rollback with the scheduler-aware previous worker');
  } finally {
    await legacy.close();
  }
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.FINANCIAL_SPLIT_WORKER = '1';
  process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
  process.env.RAZORPAYX_AUTO_PAYOUTS = 'false';
  await withRedis(require('../jobs/queueService'), async ({ client }) => {
    const a = new Queue(name, { connection: client });
    const b = new Queue(name, { connection: client });
    try {
      if (process.argv[2]) await upgrade(client, a, process.argv[2]);
      await Promise.all([configureSchedule(a), configureSchedule(b)]);
      const next = await verify(a);
      await configureSchedule(b);
      assert.equal(await verify(b), next);
      console.log('PASS concurrent startup, one delayed job and stable UTC boundaries');
      assert.equal(await inspectSchedule(a), true);
      await b.pause();
      assert.equal(await inspectSchedule(a), false);
      await b.resume();
      assert.equal(await inspectSchedule(a), true);
      // Fault injection on this disposable Redis only. Keep scheduler metadata.
      const jobId = `repeat:${id}:${next}`;
      assert.equal(await client.zrem(a.toKey('delayed'), jobId), 1);
      assert.equal((await b.getJobScheduler(id)).next, next);
      assert.equal(await inspectSchedule(a), false);
      console.log('PASS paused queue and lost delayed job fail the operations check');
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
