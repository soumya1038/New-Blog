const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const prices = require('../controllers/priceChangeController');
const coupons = require('../controllers/couponController');
const Product = require('../models/Product');
const Request = require('../models/PriceChangeRequest');
const Coupon = require('../models/Coupon');
require('../models/User');

test('seller scope, exact amounts, retries and concurrent review on isolated MongoDB', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'seller_pricing_test', autoIndex: false, autoCreate: false });
    try {
      await Request.createIndexes();
      await Coupon.createIndexes();
      const id = () => new mongoose.Types.ObjectId();
      const owner = id(), other = id(), admin = id(), productId = id();
      await Product.collection.insertOne({ _id: productId, sellerId: owner, title: 'Test', status: 'active',
        currency: 'INR', price: 100 });
      const call = async (fn, user, body = {}, key, query = {}) => {
        const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
        await fn({ user: { _id: user }, body, params: { id: key }, query }, res);
        return res;
      };
      const propose = (requestedPrice, user = owner) =>
        call(prices.createPriceChangeRequest, user, { productId, requestedPrice, reason: 'Cost' });
      const price = async () => (await Product.findById(productId)).price;
      for (const invalid of ['105.999', [105], '1e3', '100', '90071992547409.92']) {
        assert.equal((await propose(invalid)).code, 400);
      }
      assert.equal((await propose(105, other)).code, 404);
      const attempts = await Promise.all(Array.from({ length: 5 }, () => propose('105.25')));
      assert.deepEqual(attempts.map(r => r.code).sort(), [201, 409, 409, 409, 409]);
      const key = attempts.find(r => r.code === 201).data.request._id;
      const approve = () => call(prices.approvePriceChangeRequest, admin, {}, key);
      const cancel = user => call(prices.cancelSellerPriceChangeRequest, user, {}, key);
      assert.equal((await cancel(other)).code, 404);
      const original = Request.findOneAndUpdate;
      try {
        Request.findOneAndUpdate = () => ({ maxTimeMS: async () => null });
        assert.equal((await approve()).code, 409);
        assert.equal(await price(), 100);
        assert.equal((await Request.findById(key)).status, 'pending');
      } finally { Request.findOneAndUpdate = original; }
      const race = await Promise.all([approve(), cancel(owner), approve()]);
      assert.equal(race.filter(r => r.code === 200).length, 1);
      const won = (await Request.findById(key)).status;
      assert.ok(['approved', 'cancelled'].includes(won));
      assert.equal(await price(), won === 'approved' ? 105.25 : 100);
      const second = await propose(120);
      assert.equal((await call(prices.approvePriceChangeRequest, admin, {}, second.data.request._id)).code, 200);
      assert.equal(await price(), 120);
      const stale = await propose(130);
      await Product.collection.updateOne({ _id: productId }, { $set: { price: 111 } });
      assert.equal((await call(prices.approvePriceChangeRequest, admin, {}, stale.data.request._id)).code, 409);
      assert.equal(await price(), 111);
      await Request.updateOne({ _id: stale.data.request._id }, { $set: { expiresAt: new Date(0) } });
      const page = async page => (await call(prices.getSellerPriceChangeRequests, owner, {}, null, { limit: 1, page })).data;
      assert.equal((await page(1)).requests[0].status, 'expired');
      assert.equal((await page(2)).pagination.hasMore, true);
      assert.equal((await page(3)).pagination.hasMore, false);

      const terms = { code: 'TESTSAVE', discountType: 'flat', discountValue: '5.25', usageLimit: 1,
        applicableProducts: [String(productId)], validUntil: new Date(Date.now() + 600000).toISOString() };
      for (const invalid of [{ usageLimit: 0 }, { perUserLimit: true }, { discountValue: 2.123 },
        { applicableProducts: [''] }, { applicableTypes: [''] }]) {
        assert.equal((await call(coupons.createCoupon, owner, { ...terms, ...invalid })).code, 400);
      }
      assert.notEqual((await call(coupons.createCoupon, other, terms)).code, 201);
      const created = await call(coupons.createCoupon, owner, terms);
      assert.equal(created.code, 201, created.data.message);
      const couponId = created.data.coupon._id;
      const toggle = (isActive, user = owner) => call(coupons.toggleCoupon, user, { isActive }, couponId);
      assert.equal((await toggle(false, other)).code, 404);
      assert.equal((await toggle('false')).code, 400);
      for (const desired of [false, false, true, true, false]) {
        assert.equal((await toggle(desired)).data.coupon.isActive, desired);
      }
      await Coupon.updateOne({ _id: couponId }, { $set: { usedCount: 1 } });
      assert.equal((await toggle(true)).code, 400);
      assert.equal((await Coupon.findById(couponId)).isActive, false);
    } finally { await mongoose.disconnect(); }
  }, { compactCache: true });
});
