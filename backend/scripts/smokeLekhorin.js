const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed } = require('./smokeAdPreview');
const { budgetDay } = require('../services/adPreview');
const { setup } = require('../services/adCampaignSimulation');

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.LEKHORIN_TEST = '1';
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoCreate: false, autoIndex: false });
    const db = mongoose.connection.db;
    let server;
    try {
      await setup(db);
      const a = fixture(1);
      const seller = a.users._id;
      const buyer = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
      const guest = new mongoose.Types.ObjectId();
      Object.assign(a.adPreviewCampaigns, { calendar: 'IST', ...budgetDay(new Date()), dailyBudgetPaise: 600 });
      await seed(db, [a]);
      await db.collection('users').insertMany([buyer, other, guest].map(_id => ({
        _id, isActive: true, isGuest: _id === guest, authVersion: 0,
      })));
      const app = express();
      app.use(express.json(), require('../routes/lekhorinRoutes'));
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      async function call(id, path, body = {}, status = 200) {
        const token = jwt.sign({ id: String(id), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET);
        const r = await fetch('http://127.0.0.1:' + server.address().port + '/' + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify(body),
        });
        assert.equal(r.status, status, path + ' ' + r.status);
        if (status !== 200) return;
        const data = await r.json();
        assert.equal(data.billingEnabled, false);
        return data;
      }
      const balance = async id => (await call(id, 'wallet')).balanceMinor;
      await call(guest, 'wallet', {}, 403);
      await call(buyer, 'wallet', { amount: 999 }, 400);
      const grants = await Promise.all(Array.from({ length: 12 }, () => balance(seller)));
      assert.ok(grants.every(n => n === 100000));
      assert.equal(await db.collection('adSimLedger').countDocuments(), 1);
      assert.equal(await balance(buyer), 100000);
      const preview = async id => (await call(id, 'preview/search', { value: 'mug' })).sponsored;
      async function ticket(id) {
        const [card] = await preview(id);
        assert.equal(card.slug, 'item-1');
        assert.equal(card.pricePaise, 10000);
        assert.equal(card.sellerId, undefined);
        return { impressionId: card.impressionId, slotId: card.slotId };
      }
      const click = (id, body) => call(id, 'click', body);
      assert.equal((await click(seller, await ticket(seller))).outcome, 'self');
      const t = await ticket(buyer);
      await call(other, 'click', t, 403);
      await call(buyer, 'click', { ...t, amount: 0 }, 400);
      const clicks = await Promise.all(Array.from({ length: 8 }, () => click(buyer, t)));
      assert.equal(clicks.filter(c => !c.replay && c.outcome === 'charged').length, 1);
      assert.equal((await click(buyer, await ticket(buyer))).outcome, 'duplicate');
      assert.equal(await balance(seller), 99900);
      assert.equal(await balance(buyer), 100000);
      assert.equal((await db.collection('adPreviewSellers').findOne({ _id: seller })).availablePaise, 10000);
      await db.collection('adPreviewCampaigns').updateOne({}, { $set: { dailyBudgetPaise: 100 } });
      assert.deepEqual(await preview(other), []);
      await db.collection('adPreviewCampaigns').updateOne({}, { $set: { dailyBudgetPaise: 600 } });
      await db.collection('adPreviewSellers').deleteOne({ _id: seller });
      assert.deepEqual(await preview(other), []);
      const review = { _id: new mongoose.Types.ObjectId(), userId: seller, reviewerId: other,
        applicationId: a.sellerapplications._id, attemptNumber: 1, confirmed: true, action: 'advertising_approved',
        snapshot: { kyc: true, gst: true, trust: true, validUntil: new Date(Date.now() + 60000) } };
      await db.collection('sellerapplicationreviewevents').insertOne(review);
      await db.collection('sellerapplications').updateOne({ userId: seller }, { $set: { advertisingReviewId: review._id } });
      assert.equal((await click(other, await ticket(other))).outcome, 'charged');
      assert.equal(await balance(seller), 99800);
      const stale = await ticket(other);
      await db.collection('sellerapplicationreviewevents').updateOne({ _id: review._id }, { $set: { action: 'advertising_revoked' } });
      assert.deepEqual(await preview(other), []);
      assert.equal((await click(other, stale)).outcome, 'duplicate');
      assert.equal(await balance(seller), 99800);
      for (const name of ['orders', 'payments', 'payouts', 'sellerearnings']) {
        assert.equal(await db.collection(name).countDocuments(), 0);
      }
      process.env.NODE_ENV = 'production';
      await call(seller, 'wallet', {}, 404);
      console.log('PASS one grant, ownership, click replay, budget exhaustion, production denial and zero cash writes');
    } finally {
      process.env.NODE_ENV = 'test';
      server?.close();
      await mongoose.disconnect();
    }
  }, { compactCache: true });
}
run().catch(error => { console.error(error); process.exitCode = 1; });
