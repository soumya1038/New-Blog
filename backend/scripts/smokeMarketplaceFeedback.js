// No app configuration, uploads, external notifications or genuine records.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const id = () => new mongoose.Types.ObjectId();

async function invoke(handler, user, params, body, query = {}, files = []) {
  const response = { code: 200, set() {}, status(code) { this.code = code; return this; }, json(value) { this.data = value; } };
  await handler({ user, params, body, query, files }, response);
  return response;
}

test('purchased product and store feedback remain independent and atomic', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    await mongoose.connect(uri, { dbName: 'feedback_test', autoIndex: false, autoCreate: false });
    try {
      const product = require('../controllers/productController');
      const orders = require('../controllers/orderController');
      const social = require('../controllers/socialController');
      const Review = require('../models/Review');
      const Feedback = require('../models/SellerFeedback');
      const Store = require('../models/StoreSettings');
      const Product = require('../models/Product');
      const Order = require('../models/Order');
      const Notification = require('../models/Notification');
      for (const model of [Review, Feedback, Store, Notification]) await model.createIndexes();
      const seller = { _id: id(), isSeller: true }, buyer = { _id: id() }, other = { _id: id() };
      const sellerId = seller._id, productId = id();
      await Product.collection.insertOne({ _id: productId, title: 'Sample', sellerId, slug: 'sample', status: 'active' });
      await Store.create({ sellerId });
      const seed = async (status, account = buyer, fields = {}) => {
        const _id = id();
        await Order.collection.insertOne({ _id, status, buyerId: account._id, payment: { paidAt: new Date() }, items: [{ sellerId, productId }], ...fields });
        return _id;
      };
      const submit = (orderId, rating, user = buyer) =>
        invoke(product.addReview, user, { id: productId }, { orderId, rating, title: 'Test' });
      const rate = (orderId, rating, user = buyer) =>
        invoke(orders.submitSellerFeedback, user, { id: orderId }, { sellerId, rating, arrivedOnTime: 'Yes',
          asDescribed: 'No', comments: 'Private comment' });
      const first = await seed('delivered', buyer, { total: 0, payment: { paidAt: new Date(), method: 'free' } }), second = await seed('completed', buyer, { returnRefundCount: 1 });
      const rejected = [await seed('delivered', buyer, { payment: {} }),
        await seed('completed', buyer, { buyerHiddenAt: new Date() }), await seed('cancelled'), await seed('refunded'), await seed('paid')];
      const self = await seed('delivered', seller);
      for (const write of [submit, rate]) {
        for (const key of rejected) assert.equal((await write(key, 4)).code, 403);
        assert.equal((await write(first, 3, other)).code, 403);
        assert.equal((await write(self, 3, seller)).code, 403);
        for (const value of ['5junk', 3.4, [5], 0]) assert.equal((await write(first, value)).code, 400);
      }
      const original = Notification.create;
      try {
        Notification.create = async () => { throw Error('notification unavailable'); };
        assert.equal((await submit(first, 5)).code, 500);
        assert.equal((await rate(first, 5)).code, 500);
      } finally { Notification.create = original; }
      assert.equal(await Review.countDocuments(), 0);
      assert.equal(await Feedback.countDocuments(), 0);
      assert.equal((await Store.findOne({ sellerId })).stats.ratingCount, 0);
      assert.equal((await Product.findById(productId)).reviewCount, 0);
      const results = await Promise.all([submit(first, '5'), submit(first, '5'), submit(second, 2),
        rate(first, 3), rate(first, 3), rate(second, '1')]);
      assert.deepEqual(results.map(r => r.code).sort(), [201, 201, 201, 201, 400, 400]);
      const listing = await Product.findById(productId), store = await Store.findOne({ sellerId });
      assert.deepEqual([listing.reviewCount, listing.averageRating], [2, 3.5]);
      assert.deepEqual([store.stats.ratingCount, store.stats.averageRating], [2, 2]);
      const alerts = await Notification.find({ recipient: sellerId, type: 'new_review' }).lean();
      assert.equal(alerts.length, 4);
      assert.equal(alerts.filter(a => a.productSlug === 'sample').length, 2);
      assert.ok(alerts.every(a => !a.message.includes('Private comment')));
      const counts = await invoke(social.getUnreadCount, seller, {}, {}, { sellerSections: '1' });
      assert.equal(counts.data.sellerSections.performance, 4);
      const review = await Review.findOne({ orderId: first });
      const reply = (user, text) => invoke(product.replyToReview, user, { id: review._id }, { reply: text });
      assert.equal((await reply(other, 'Wrong owner')).code, 403);
      assert.equal((await reply(seller, ' ')).code, 400);
      try {
        Notification.create = async () => { throw Error('inbox unavailable'); };
        assert.equal((await reply(seller, 'Thank you')).code, 500);
        assert.equal((await Review.findById(review._id)).sellerReply, '');
      } finally { Notification.create = original; }
      const [success, retry] = await Promise.all([reply(seller, 'Thank you'), reply(seller, 'Thank you')]);
      assert.equal(retry.code, 200);
      assert.equal(success.code, 200);
      assert.equal(success.data.review.orderId, undefined);
      assert.equal((await Review.findById(review._id)).sellerReply, 'Thank you');
      assert.equal((await reply(seller, 'Updated response')).code, 200);
      const replies = await Notification.find({ type: 'review_reply' }).lean();
      assert.equal(replies.length, 1);
      assert.ok(replies[0].recipient.equals(buyer._id) && replies[0].sender.equals(sellerId));
      assert.equal(replies[0].productSlug, 'sample');
      assert.ok(!replies[0].message.includes('Thank you'));
      const dualRole = await invoke(social.getUnreadCount, { ...buyer, isSeller: true }, {}, {}, { sellerSections: '1' });
      assert.equal(dualRole.data.unreadCount, 1);
      assert.equal(dualRole.data.sellerSections.performance, 0);

      const activity = require('../services/buyerActivity');
      const { handleStockAlert, processStockAlerts } = require('../services/backInStockAlerts');
      const Sub = require('../models/BackInStockAlert');
      const Returns = require('../models/OrderReturn');
      await Sub.createIndexes();
      await Returns.collection.insertOne({ _id: 'return', orderId: first, buyerId: buyer._id, sellerId, status: 'approved',
        createdAt: new Date(), title: 'Sample', events: [{ note: 'Private' }] });
      const history = (user, view) => invoke(activity, user, { view }, {});
      const visible = (await history(buyer, 'returns')).data.items;
      assert.equal(visible.length, 1);
      assert.equal(visible[0].events, undefined);
      assert.equal((await history({ ...other, role: 'admin' }, 'returns')).data.items.length, 0);
      assert.equal((await history({ ...buyer, isGuest: true }, 'alerts')).code, 403);
      const claims = [{ couponId: id(), code: 'STOREA', amountPaise: 2500 },
        { couponId: id(), code: 'SHIPB', amountPaise: 599 }];
      const receipt = { payment: { paidAt: new Date(), razorpayPaymentId: 'private' }, currency: 'INR',
        couponClaims: claims, couponDiscount: 25, orderNumber: 'Sample', createdAt: new Date() };
      const purchase = await seed('completed', buyer, receipt);
      await seed('completed', other, receipt);
      await seed('refunded', buyer, { ...receipt, buyerHiddenAt: new Date() });
      await seed('pending_payment', buyer, receipt);
      await seed('cancelled', buyer, { ...receipt, payment: {} });
      const coupons = () => history(buyer, 'coupons');
      assert.deepEqual((await coupons()).data, { more: false, items: [{
        _id: purchase, orderNumber: 'Sample', status: 'completed', coupons: [
          { code: 'STOREA', amountPaise: 2500 }, { code: 'SHIPB', amountPaise: 599 }],
      }] });
      assert.equal((await history({ ...buyer, role: 'guest' }, 'coupons')).code, 403);
      assert.equal((await invoke(activity, buyer, { view: 'coupons' }, {}, { page: ['1'] })).code, 400);
      await seed('refunded', buyer, { ...receipt, couponClaims: [{ code: 'BAD', amountPaise: 1.2 }] });
      assert.deepEqual((await coupons()).data.items[0].coupons, []);
      for (let i = 0; i < 19; i++) await seed('paid', buyer, receipt);
      const firstPage = (await coupons()).data;
      const lastPage = (await invoke(activity, buyer, { view: 'coupons' }, {}, { page: '2' })).data;
      assert.ok(firstPage.more && !lastPage.more);
      assert.equal(new Set([...firstPage.items, ...lastPage.items].map(item => String(item._id))).size, 21);
      await Product.collection.updateOne({ _id: productId }, { $set: { type: 'physical', 'physical.stock': 0,
        qcManaged: true, qcBlocked: false, qcApproval: id(), qcValidUntil: new Date(Date.now() + 600000) } });
      const subscribe = async () => {
        const res = { status(code) { this.code = code; return this; }, json(data) { return data; } };
        return handleStockAlert({ user: buyer, params: { id: productId }, method: 'PUT', body: {} }, res);
      };
      await Promise.all([subscribe(), subscribe()]);
      assert.equal((await history(buyer, 'alerts')).data.items.length, 1);
      assert.equal((await history(other, 'alerts')).data.items.length, 0);
      await Product.collection.updateOne({ _id: productId }, { $set: { 'physical.stock': 5, qcBlocked: true } });
      assert.equal((await history(buyer, 'alerts')).data.items[0].title, undefined);
      assert.equal((await processStockAlerts(null)).sent, 0);
      await Product.collection.updateOne({ _id: productId }, { $set: { qcBlocked: false } });
      const due = new Date(Date.now() + 65000);
      const offline = { to() { throw Error('socket offline'); } };
      const runs = await Promise.all([processStockAlerts(offline, due), processStockAlerts(offline, due)]);
      assert.equal(runs[0].sent + runs[1].sent, 1);
      assert.equal(await Notification.countDocuments({ type: 'back_in_stock', recipient: buyer._id }), 1);
      assert.equal(await Sub.countDocuments(), 0);

      // A full batch of failed inserts must not starve later subscribers.
      const backlog = Array.from({ length: 41 }, (_, n) => ({
        recipient: id(), productId, nextCheckAt: new Date(due.getTime() - 1000 + n),
      }));
      await Sub.insertMany(backlog);
      try {
        Notification.create = async () => { throw Error('inbox unavailable'); };
        assert.deepEqual(await processStockAlerts(null, due), { checked: 40, sent: 0, failed: 40 });
      } finally { Notification.create = original; }
      assert.equal(await Sub.countDocuments(), 41);
      assert.equal(await Notification.countDocuments({ type: 'back_in_stock' }), 1);
      const next = new Date(due.getTime() + 1000);
      assert.deepEqual(await processStockAlerts(null, next), { checked: 1, sent: 1, failed: 0 });
      assert.equal(await Notification.countDocuments({ recipient: backlog[40].recipient }), 1);
      // Unsubscribing while waiting for a retry must suppress delivery.
      await handleStockAlert({ method: 'DELETE', user: { _id: backlog[0].recipient },
        params: { id: productId }, query: {} }, { json: data => data });
      const retryAt = new Date(due.getTime() + 65000);
      const recovered = await Promise.all([processStockAlerts(null, retryAt), processStockAlerts(null, retryAt)]);
      assert.equal(recovered[0].sent + recovered[1].sent, 39);
      assert.equal(await Sub.countDocuments(), 0);
      assert.equal(await Notification.countDocuments({ type: 'back_in_stock' }), 41);
      assert.equal(await Notification.countDocuments({ recipient: backlog[0].recipient }), 0);
      assert.equal((await Notification.distinct('recipient', { type: 'back_in_stock' })).length, 41);

      // A restart drains more than one batch. Unavailable subscriptions must
      // be rescheduled only once during this run.
      const wakeup = Array.from({ length: 81 }, () => ({ recipient: id(), productId, nextCheckAt: new Date(0) }));
      await Sub.insertMany(wakeup);
      const { drainStockAlerts } = require('../services/backInStockAlerts');
      assert.deepEqual(await drainStockAlerts(null), { checked: 81, sent: 81, failed: 0 });
      assert.equal(await Sub.countDocuments(), 0);

      // Fake both media operations before passing any bytes to the controller.
      const { uploader } = require('../utils/cloudinary');
      const { upload_stream: upload, destroy } = uploader;
      const tx = mongoose.connection.transaction;
      const destroyed = [];
      const photo = { mimetype: 'image/jpeg', buffer: Buffer.from([255, 216, 255]) };
      const purchaseWithPhoto = await seed('delivered');
      const attach = files => invoke(product.addReview, buyer, { id: productId },
        { orderId: purchaseWithPhoto, rating: 4 }, {}, files);
      let attempts = 0;
      try {
        uploader.upload_stream = (_, done) => ({ end() {
          const n = ++attempts;
          if (n === 2) return done(new Error('synthetic provider rejection'));
          setImmediate(() => done(null, { public_id: 'asset-' + n, secure_url: 'https://example.invalid/' + n }));
        } });
        uploader.destroy = async key => { destroyed.push(key); return { result: 'ok' }; };
        assert.equal((await attach([photo, { buffer: Buffer.alloc(0) }])).code, 400);
        assert.equal(attempts, 0);
        assert.equal((await attach([photo, photo, photo])).code, 500);
        assert.deepEqual(destroyed.sort(), ['asset-1', 'asset-3']);
        assert.equal(await Review.countDocuments({ orderId: purchaseWithPhoto }), 0);
        mongoose.connection.transaction = async function (...args) {
          await tx.apply(this, args);
          throw Object.assign(new Error('synthetic lost acknowledgement'), {
            hasErrorLabel: label => label === 'UnknownTransactionCommitResult',
          });
        };
        const recoveredReview = await attach([photo]);
        assert.equal(recoveredReview.code, 201);
        assert.equal(recoveredReview.data.review.orderId, undefined);
        assert.deepEqual([...recoveredReview.data.review.images], ['https://example.invalid/4']);
        assert.equal((await attach([photo])).code, 400);
        assert.equal(attempts, 4);
        assert.equal(await Review.countDocuments({ orderId: purchaseWithPhoto }), 1);
        assert.deepEqual(destroyed.sort(), ['asset-1', 'asset-3']);
      } finally {
        uploader.upload_stream = upload;
        uploader.destroy = destroy;
        mongoose.connection.transaction = tx;
      }
    } finally { await mongoose.disconnect(); }
  }, { compactCache: true });
});
