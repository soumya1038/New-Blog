// Only a freshly spawned loopback replica and Redis. No hosted configuration.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { Queue } = require('bullmq');
const { withReplica } = require('./runRazorpayTestReplica');
const { withRedis } = require('./financialTestRedis');
const { runDue, cursor, boundary } = require('../jobs/orderCompletion');
const { recoverMissingRun, inspectSchedule } = require('../jobs/autoCompleteOrders');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { Report } = require('../models/OfferReconciliation');
const Earning = require('../models/SellerEarning');
const Order = require('../models/Order');
const Shipment = require('../models/Shipment');
const id = () => new mongoose.Types.ObjectId();

test('missed work, retries, transaction aborts, holds and notification recovery', async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.FINANCIAL_SPLIT_WORKER = '1';
  process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
  process.env.RAZORPAYX_AUTO_PAYOUTS = 'false';
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'order_completion_test', autoCreate: false, autoIndex: false });
    try {
      for (const model of [Report, Order, Earning, Shipment]) await model.createIndexes();
      const db = mongoose.connection.db;
      const order = Order.collection, earnings = Earning.collection;
      const past = new Date(Date.now() - 14 * 86400000);
      const future = new Date(Date.now() + 86400000);
      const seed = async (changes = {}, extra = {}) => {
        const _id = id(), sellerId = id();
        await order.insertOne({ _id, orderNumber: String(_id), buyerId: id(), status: 'shipped', shipping: { shippedAt: past },
          total: 100, currency: 'INR', platformFee: 0, shippingFee: 0, settlementVersion: 1,
          payment: { paidAt: past, razorpayPaymentId: 'pay_test' },
          items: [{ _id: id(), sellerId, subtotal: 100, chargedMinor: 10000, couponDiscountMinor: 0, eventDiscountMinor: 0 }],
          sellerPricing: [{ sellerId: String(sellerId), grossMinor: 10000, platformMinor: 300,
            gatewayMinor: 200, platformRate: 300, gatewayRate: 200 }], ...changes });
        await earnings.insertOne({ orderId: _id, sellerId, holdUntil: past, currency: 'INR',
          status: 'pending', grossAmount: 100, platformFee: 3, gatewayFee: 2, netAmount: 95, ...extra });
        return _id;
      };
      const get = orderId => earnings.findOne({ orderId });
      const notices = [];
      const notify = async (_, data, opts) => {
        assert.equal(opts.jobId, 'buyer-order-auto-completed-' + data.orderId);
        notices.push(data.orderId);
      };
      const first = await seed();
      await Shipment.collection.insertOne({ orderId: first, sellerId: id(), status: 'in_transit' });
      const delayed = await seed({ status: 'processing', shipping: {} });
      await order.updateOne({ _id: delayed }, { $set: { 'items.0.type': 'physical' } });
      const recent = await seed({ shipping: { shippedAt: new Date() } });
      const later = await seed({}, { holdUntil: future });
      const held = await seed({ status: 'delivered' }, { returnRefundHolds: 1 });
      const update = Earning.updateMany;
      Earning.updateMany = () => { throw Error('interrupted ledger write'); };
      try {
        await assert.rejects(runDue({ notify }), /interrupted ledger/);
      } finally { Earning.updateMany = update; }
      assert.equal((await order.findOne({ _id: first })).status, 'shipped');
      assert.equal((await get(first)).status, 'pending');
      assert.equal((await Shipment.findOne({ orderId: first })).status, 'in_transit');
      assert.equal((await Report.findById(cursor)).coveredThrough, undefined);
      assert.equal(notices.length, 0);
      await assert.rejects(runDue({ notify: async () => { throw Error('dispatch offline'); } }), /offline/);
      assert.equal((await order.findOne({ _id: first })).status, 'completed');
      assert.equal((await get(first)).status, 'available');
      assert.deepEqual((await Shipment.findOne({ orderId: first })).deliveredAt,
        (await order.findOne({ _id: first })).shipping.deliveredAt);
      const release = (await get(first)).availableAt;
      assert.equal((await Report.findById(cursor)).noticeOrders.length, 2);
      const race = await Promise.all(Array.from({ length: 8 }, () => runDue({ notify })));
      assert.equal(race.filter(x => !x.skipped).length, 1);
      assert.equal(new Set(notices).size, 2);
      assert.equal(notices.length, 2);
      assert.deepEqual((await get(first)).availableAt, release);
      assert.equal((await get(later)).status, 'pending');
      assert.equal((await get(held)).status, 'pending');
      for (const key of [delayed, recent]) {
        assert.equal((await get(key)).status, 'pending');
        assert.ok((await get(key)).holdUntil > new Date());
      }
      const state = await Report.findById(cursor);
      assert.deepEqual(state.coveredThrough, boundary(Date.now()));
      assert.equal(state.noticeOrders.length, 0);
      const one = await seed();
      await Report.updateOne({ _id: cursor }, { coveredThrough: past, runOwner: 'lost', leaseUntil: future });
      assert.equal((await runDue({ notify })).skipped, true);
      await Report.updateOne({ _id: cursor }, { leaseUntil: past });
      await withRedis(require('../jobs/queueService'), async ({ client, restart }) => {
        const queue = new Queue('auto-complete-orders', { connection: client });
        const second = client.duplicate();
        const peer = new Queue('auto-complete-orders', { connection: second });
        const restore = async expectedWaiting => {
          await restart(async () => {});
          assert.equal(await inspectSchedule(queue), false);
          assert.equal((await queue.getJobSchedulers()).length, 0);
          await Promise.all([recoverMissingRun(queue), recoverMissingRun(peer)]);
          assert.equal(await inspectSchedule(peer), true);
          assert.equal(await queue.getDelayedCount(), 1);
          assert.equal(await peer.getWaitingCount(), expectedWaiting);
        };
        try {
          assert.equal((await queue.getJobSchedulers()).length, 0);
          await Promise.all([recoverMissingRun(queue), recoverMissingRun(queue)]);
          assert.equal((await queue.getJobSchedulers()).length, 1);
          assert.equal(await queue.getDelayedCount(), 1);
          assert.equal(await queue.getWaitingCount(), 1);
          // Redis loses both the six-hour tick and an unprocessed catch-up.
          await restore(1);
          // Simulate a cold worker waking with an old delayed registration.
          // Reuse the disposable queue and actual MongoDB lease checks.
          const [entry] = await queue.getJobSchedulers();
          const next = boundary(Date.now()).getTime() - 21600000;
          const wakeups = [];
          const delayed = {
            isPaused: async () => false,
            getJobSchedulers: async () => [{ ...entry, next }],
            getJob: async id => {
              assert.equal(id, 'repeat:' + entry.key + ':' + next);
              return { name: 'run', repeatJobKey: entry.key, getState: async () => 'delayed' };
            },
            add: async (name, data, opts) => wakeups.push([name, opts.jobId]),
          };
          await recoverMissingRun({ ...delayed, isPaused: async () => true });
          await recoverMissingRun({ ...delayed, getJob: async () => null });
          await recoverMissingRun({ ...delayed, getJobSchedulers: async () => [{ ...entry, next: next + 1 }] });
          assert.equal(wakeups.length, 0);
          await recoverMissingRun(delayed);
          assert.equal(wakeups[0][0], 'recover');
          assert.match(wakeups[0][1], /^recover-\d+$/);
          await runDue({ notify });
          await recoverMissingRun(delayed);
          assert.equal(wakeups.length, 1);
          assert.equal((await get(one)).status, 'available');
          await recoverMissingRun(queue);
          assert.equal(await queue.getWaitingCount(), 1);
          // After a committed scan, the same Redis loss must only recreate
          // the next tick, even if two instances race to register it.
          await restore(0);
          assert.deepEqual((await Report.findById(cursor)).coveredThrough, boundary(Date.now()));
          console.log('PASS scheduler loss before and after the Mongo checkpoint, two Redis clients');
        } finally {
          try { await Promise.all([queue.close(), peer.close()]); }
          finally { second.disconnect(); }
        }
      });
      // Kill a separate process after the commit, before delivery. No provider
      // or queue connection is passed into this child.
      const interrupted = await seed();
      await Report.updateOne({ _id: cursor }, { coveredThrough: past });
      const child = spawn(process.execPath, ['-e', `
        const mongoose = require('mongoose');
        (async () => {
          await mongoose.connect(process.argv[1], { dbName: 'order_completion_test', autoCreate: false, autoIndex: false });
          await require('./jobs/orderCompletion').runDue({ notify: () => process.exit(74) });
          process.exit(1);
        })().catch(() => process.exit(2));
      `, uri], { cwd: require('node:path').resolve(__dirname, '..'), windowsHide: true,
        env: { SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false',
          RAZORPAYX_AUTO_PAYOUTS: 'false' }, timeout: 60000, stdio: 'ignore' });
      assert.equal((await once(child, 'exit'))[0], 74);
      const committed = await get(interrupted);
      assert.equal(committed.status, 'available');
      assert.equal((await runDue({ notify })).skipped, true);
      await Report.updateOne({ _id: cursor }, { leaseUntil: past });
      await runDue({ notify });
      assert.deepEqual((await get(interrupted)).availableAt, committed.availableAt);
      assert.equal(notices.filter(key => key === String(interrupted)).length, 1);
      await Report.updateOne({ _id: cursor }, { coveredThrough: past });
      for (let i = 0; i < 105; i++) await seed();
      const start = performance.now();
      const batch = await runDue({ notify });
      assert.equal(batch.completed, 100);
      assert.equal(batch.released, 100);
      assert.equal(batch.backlog, true);
      assert.deepEqual((await Report.findById(cursor)).coveredThrough, past);
      const tail = await runDue({ notify });
      assert.equal(tail.completed, 5);
      assert.equal(tail.released, 5);
      assert.equal(tail.backlog, false);
      assert.equal(batch.released + tail.released, 105);
      assert.equal(new Set(notices).size, notices.length);
      console.log('PASS 105 orders across two bounded runs in ms', Math.round(performance.now() - start));
      await Report.updateOne({ _id: cursor }, { coveredThrough: past });
      const sourceId = id(), productId = id(), sellerId = id(), buyerId = id();
      const item = { _id: id(), type: 'physical', productId, sellerId, qty: 1 };
      await order.insertOne({ _id: sourceId, orderNumber: String(sourceId), buyerId, items: [item], status: 'completed' });
      const replacement = id();
      await order.insertOne({ _id: replacement, orderNumber: String(replacement), buyerId, items: [{ ...item, _id: id() }],
        shipping: { shippedAt: past }, status: 'shipped', payment: { method: 'replacement' }, total: 0, replacementForOrderId: sourceId });
      await assert.rejects(runDue({ notify }), /financial review/);
      assert.equal((await order.findOne({ _id: replacement })).status, 'shipped');
      await db.collection('orderreturns').insertOne({ _id: sourceId + ':' + item._id, orderId: sourceId, buyerId, sellerId,
        itemId: item._id, quantity: 1, status: 'replacement_order_created', replacementOrder: { id: replacement },
        events: [{ confirmInspection: true }] });
      assert.equal((await runDue({ notify })).released, 0);
      assert.equal((await order.findOne({ _id: replacement })).status, 'completed');
      await Report.updateOne({ _id: cursor }, { coveredThrough: past });
      const bad = [await seed({ payment: {} }), await seed({ status: 'cancelled' }),
        await seed({}, { netAmount: 190 }), await seed({ total: 101 }), await seed({ fullRefundProcessingId: 'busy' })];
      await assert.rejects(runDue({ notify }), /financial review/);
      for (const key of bad) assert.equal((await get(key)).status, 'pending');
      assert.deepEqual((await Report.findById(cursor)).coveredThrough, past);
      assert.equal(await db.collection('payouts').countDocuments(), 0);
      assert.equal(await db.collection('adSimLedger').countDocuments(), 0);
    } finally { await mongoose.disconnect(); }
  }, { compactCache: true });
});
