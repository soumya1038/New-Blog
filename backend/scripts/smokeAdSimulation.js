const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { ObjectId, MongoClient } = mongoose.mongo;
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed } = require('./smokeAdPreview');
const router = require('../routes/adSimulationRoutes');
const { setup, transaction } = require('../services/adCampaignSimulation');
const { simulations } = require('../services/adClickSimulation');
const { budgetDay } = require('../services/adPreview');
const { credit, reverse, reconcile } = require('../services/adSimulationLedger');

async function test(db, other, secret, url) {
  const a = fixture(1), b = fixture(2);
  const seller = a.users._id, competitor = b.users._id;
  for (const row of [a, b]) {
    delete row.adPreviewCampaigns;
    row.adPreviewSellers.availablePaise = 0;
  }
  await seed(db, [a, b]);
  const people = Array.from({ length: 36 }, () => new ObjectId());
  await db.collection('users').insertMany(people.map(_id => ({ _id, isActive: true })));
  const auth = id => jwt.sign({ tokenType: 'access', authVersion: 0, id: String(id) },
    process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  async function request(id, path, body, expected = 200, method = body ? 'POST' : 'GET') {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json', ...(id && { Authorization: 'Bearer ' + auth(id) }) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const json = await response.json();
    assert.equal(response.status, expected, path + ' received ' + response.status + ' ' + json.error);
    if (expected === 200) {
      assert.equal(json.billingEnabled, false);
      assert.equal(json.simulation, true);
    }
    return json.result;
  }
  const terms = {
    placement: 'search', campaignType: 'automatic',
    startsAt: new Date(Date.now() - 10000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
    defaultBidPaise: 500, dailyBudgetPaise: 5000,
    scope: [{ productId: String(a.products._id), offerId: 'offer-1', listingId: 'listing-1' }],
  };
  const create = { requestId: 'first', terms };
  const campaigns = db.collection('adPreviewCampaigns'), accounts = db.collection('adPreviewSellers');
  const balance = async id => (await accounts.findOne({ _id: id })).availablePaise;
  const audit = () => transaction(db, (session, now) => reconcile(db, session, seller, now));
  await request(null, '/campaigns', create, 401);
  await request(people[0], '/campaigns', create, 403);
  await db.collection('users').updateOne({ _id: people[0] }, { $set: { authVersion: 1 } });
  await request(people[0], '/impressions', { placement: 'search', query: 'mug', slots: 1 }, 401);
  await db.collection('users').updateOne({ _id: people[0] }, { $set: { authVersion: 0 } });
  await request(competitor, '/campaigns', create, 403);
  await request(seller, '/campaigns', { ...create, sellerId: competitor }, 400);
  await request(seller, '/campaigns', { ...create, terms: { ...terms, defaultBidPaise: 100.1 } }, 400);
  await accounts.updateOne({ _id: seller }, { $unset: { gstVerified: '' } });
  await request(seller, '/campaigns', create, 403);
  await accounts.updateOne({ _id: seller }, { $set: { gstVerified: true } });
  const created = await request(seller, '/campaigns', create);
  assert.equal(created.status, 'paused');
  const id = created.id, path = '/campaigns/' + id;
  assert.deepEqual(await request(seller, '/campaigns', create), created);
  await request(seller, '/campaigns', { ...create, terms: { ...terms, dailyBudgetPaise: 9000 } }, 409);
  assert.deepEqual(await request(competitor, '/campaigns'), []);
  await request(competitor, path + '/analytics', undefined, 404);
  const activate = { status: 'active', revision: 1 };
  await request(competitor, path, activate, 404, 'PUT');
  await request(seller, path, activate, 200, 'PUT');
  await request(seller, path, activate, 409, 'PUT');
  assert.equal(await db.collection('adSimHistory').countDocuments({ campaignId: id }), 2);
  console.log('PASS authenticated campaign ownership, verification, validation, retry and stale edit');
  const funding = await Promise.all([credit(db, seller, 'test-credit', 10000),
    credit(other, seller, 'test-credit', 10000)]);
  assert.deepEqual(funding.sort(), ['credited', 'replay']);
  await assert.rejects(credit(db, competitor, 'test-credit', 10000), /funding_conflict/);
  assert.equal(await balance(seller), 10000);
  const stats = () => request(seller, path + '/analytics');
  const render = async person => {
    const result = await request(person, '/impressions', { placement: 'search', slots: 2, query: 'Mug' });
    assert.equal(result.status, 'ok');
    assert.ok(!/estimatedCpc|campaignId|sellerId|revision|trustScore/.test(JSON.stringify(result)));
    return { impressionId: result.impressionId, slotId: result.sponsored[0].slotId };
  };
  const hit = (person, slot, expected) => request(person, '/clicks', slot, expected);
  const initial = await render(people[0]);
  await hit(people[1], initial, 403);
  await hit(people[0], { ...initial, amount: 1 }, 400);
  await hit(people[0], { ...initial, slotId: 'fake' }, 404);
  assert.equal((await hit(seller, await render(seller))).outcome, 'self');
  const expired = await render(people[1]);
  await db.collection('adSimImpressions').updateOne({ _id: expired.impressionId }, { $set: { expiresAt: new Date(0) } });
  await hit(people[1], expired, 410);
  const revoked = await render(people[2]);
  await accounts.updateOne({ _id: seller }, { $set: { kycVerified: false } });
  assert.equal((await hit(people[2], revoked)).outcome, 'ineligible');
  await accounts.updateOne({ _id: seller }, { $set: { kycVerified: true } });
  assert.equal(await balance(seller), 10000);
  const replay = await Promise.all(Array.from({ length: 10 }, () => hit(people[0], initial)));
  assert.equal(replay.filter(r => !r.replay && r.outcome === 'charged').length, 1);
  assert.ok(replay.every(r => r.outcome === 'charged'));
  assert.equal((await hit(people[0], await render(people[0]))).outcome, 'duplicate');
  assert.equal(await balance(seller), 9900);
  const orderId = new ObjectId();
  await db.collection('orders').insertOne({ _id: orderId, status: 'paid', buyerId: people[0],
    payment: { paidAt: new Date() }, items: [{ productId: a.products._id, sellerId: seller, qcOfferId: 'offer-1' }] });
  const instance = simulations(other, secret);
  assert.equal(await instance.attribute(orderId, id), true);
  assert.equal(await instance.attribute(orderId, id), false);
  const report = await stats();
  assert.equal(report.impressions, 5);
  assert.equal(report.clicks.charged, 1);
  assert.equal(report.clicks.duplicate, 1);
  assert.equal(report.clicks.self, 1);
  assert.equal(report.netSpendPaise, 100);
  assert.equal(report.paidOrders, 1);
  assert.equal(report.chargedClickRateBps, 2000);
  const dashboard = '/seller/advertising' + path + '/analytics';
  assert.deepEqual(await request(seller, dashboard), report);
  await request(competitor, dashboard, undefined, 404);
  const corrupted = await render(people[3]);
  await db.collection('adSimImpressions').updateOne({ _id: corrupted.impressionId },
    { $set: { 'slots.0.estimatedCpcPaise': 400 } });
  await hit(people[3], corrupted, 409);
  assert.equal(await balance(seller), 9900);
  assert.equal(await db.collection('adSimLedger').countDocuments({ _id: 'charge:' + corrupted.slotId }), 0);
  console.log('PASS altered stored price rejected without simulated debit');
  const refunds = await Promise.all([reverse(db, initial.slotId), reverse(other, initial.slotId)]);
  assert.deepEqual(refunds.sort(), ['replay', 'reversed']);
  assert.equal(await balance(seller), 10000);
  assert.equal((await stats()).netSpendPaise, 0);
  assert.equal((await request(seller, dashboard)).netSpendPaise, 0);
  console.log('PASS seller dashboard reports attributed orders, click outcomes and net spend after reversal');
  console.log('PASS funding, actor and quote binding, expiry, replay, fraud exclusions, attribution and reversal');

  const edit = async (newTerms, status = 'active', campaign = id) => {
    const current = await campaigns.findOne({ _id: campaign });
    return request(seller, '/campaigns/' + campaign, {
      revision: current.revision, status, ...(newTerms && { terms: newTerms }),
    }, 200, 'PUT');
  };
  const competitorTerms = { ...terms, defaultBidPaise: 400, scope: [
    { productId: String(b.products._id), offerId: 'offer-2', listingId: 'listing-2' },
  ] };
  await credit(db, competitor, 'second-funding', 4000);
  const second = await request(competitor, '/campaigns', { requestId: 'second', terms: competitorTerms });
  await request(competitor, '/campaigns/' + second.id, activate, 200, 'PUT');
  const simultaneous = await render(people[1]);
  const impression = await db.collection('adSimImpressions').findOne({ _id: simultaneous.impressionId });
  assert.equal(impression.slots.length, 2);
  assert.equal(impression.slots[0].estimatedCpcPaise, 372);
  assert.equal(impression.slots[1].estimatedCpcPaise, 100);
  assert.ok(!JSON.stringify(impression).includes('Mug'));
  await request(competitor, '/campaigns/' + second.id, { revision: 2, status: 'ended' }, 200, 'PUT');
  assert.equal((await hit(people[1], simultaneous)).outcome, 'charged');
  assert.equal(await balance(seller), 9628);
  await reverse(db, simultaneous.slotId);
  const stale = await render(people[2]);
  await edit(null, 'paused');
  assert.equal((await hit(people[2], stale)).outcome, 'ineligible');
  await edit({ ...terms, dailyBudgetPaise: 100, defaultBidPaise: 100 });
  console.log('PASS batched slots, original second price after competitor exit and paused revision rejection');

  const local = simulations(db, secret);
  const duplicateSlots = [await render(people[1]), await render(people[1])];
  const sameBuyer = await Promise.all(duplicateSlots.map((slot, i) =>
    (i ? instance : local).click(people[1], slot)));
  assert.ok(sameBuyer.every(row => row.outcome === 'duplicate'));
  const newSlots = [await render(people[2]), await render(people[2])];
  const newBuyer = await Promise.all(newSlots.map((slot, i) =>
    (i ? instance : local).click(people[2], slot)));
  assert.deepEqual(newBuyer.map(r => r.outcome).sort(), ['charged', 'duplicate']);
  await reverse(db, newSlots[newBuyer.findIndex(r => r.outcome === 'charged')].slotId);
  assert.equal(await balance(seller), 10000);
  console.log('PASS concurrent same-buyer clicks across distinct impressions');
  const race = async buyers => {
    const slots = [];
    for (const person of buyers) slots.push(await render(person));
    return Promise.all(buyers.map(async (person, i) => ({
      ...await (i % 2 ? instance : local).click(person, slots[i]), ...slots[i],
    })));
  };
  const started = Date.now();
  const results = await race(people.slice(3, 23));
  assert.equal(results.filter(r => r.outcome === 'charged').length, 1);
  assert.equal(results.filter(r => r.outcome === 'budget_exhausted').length, 19);
  assert.equal(await balance(seller), 9900);
  assert.equal((await campaigns.findOne({ _id: id })).spentPaise, 100);
  assert.equal((await audit()).ok, true);
  console.log('PASS two clients, 20 buyers, one last-budget debit', { elapsedMsIncludingRenders: Date.now() - started });
  await reverse(other, results.find(r => r.outcome === 'charged').slotId);

  // Force an actual database error after wallet and campaign updates.
  const retrySlot = await render(people[24]);
  await db.command({ collMod: 'adSimLedger', validator: { kind: { $ne: 'charge' } } });
  try {
    await hit(people[24], retrySlot, 503);
    assert.equal(await balance(seller), 10000);
    assert.equal((await campaigns.findOne({ _id: id })).spentPaise, 0);
    assert.equal(await db.collection('adSimClicks').countDocuments({ _id: retrySlot.slotId }), 0);
  } finally {
    await db.command({ collMod: 'adSimLedger', validator: {} });
  }
  assert.equal((await hit(people[24], retrySlot)).outcome, 'charged');
  await reverse(db, retrySlot.slotId);
  await edit(null, 'ended');
  console.log('PASS injected ledger write failure, rollback and safe retry');

  const startNew = async (requestId, config = terms) => {
    const created = await request(seller, '/campaigns', { requestId, terms: config });
    await request(seller, '/campaigns/' + created.id, activate, 200, 'PUT');
    return created.id;
  };
  const midnight = new Date('2026-12-17T18:30:00.000Z');
  assert.equal(+budgetDay(new Date(+midnight - 1)).budgetUntil, +midnight);
  assert.equal(+budgetDay(midnight).budgetFrom, +midnight);
  const rollover = await startNew('rollover', { ...terms, defaultBidPaise: 100, dailyBudgetPaise: 100 });
  const yesterday = budgetDay(new Date(Date.now() - 86400000));
  // Import a fully consumed previous day in the disposable fixture.
  await transaction(db, async session => {
    await campaigns.updateOne({ _id: rollover }, { $set: { ...yesterday, spentPaise: 100 } }, { session });
    await accounts.updateOne({ _id: seller }, { $inc: { availablePaise: -100 } }, { session });
    await db.collection('adSimClicks').insertOne({ _id: 'yesterday', sellerId: seller, campaignId: rollover,
      createdAt: yesterday.budgetFrom, chargeId: 'charge:yesterday', amountPaise: 100, outcome: 'charged' }, { session });
    await db.collection('adSimLedger').insertOne({ _id: 'charge:yesterday', kind: 'charge',
      delta: -100, day: yesterday.budgetFrom, sellerId: seller, campaignId: rollover }, { session });
  });
  const today = await render(people[2]);
  assert.equal(await balance(seller), 9900);
  assert.equal((await hit(people[2], today)).outcome, 'charged');
  assert.equal(await balance(seller), 9800);
  await reverse(db, 'yesterday');
  assert.equal((await campaigns.findOne({ _id: rollover })).spentPaise, 100);
  await reverse(db, today.slotId);
  assert.equal(await balance(seller), 10000);
  await edit(null, 'ended', rollover);
  console.log('PASS IST rollover, no wallet reset and previous-day reversal isolation');

  const fraud = await startNew('spike');
  const suspicious = await race(people.slice(25, 35));
  assert.equal(suspicious.filter(r => r.outcome === 'charged').length, 8);
  assert.equal(suspicious.filter(r => r.outcome === 'review').length, 1);
  assert.equal(await balance(seller), 9200);
  const spike = await db.collection('adSimFlags').findOne({ campaignId: fraud });
  assert.equal(spike.kind, 'click_fraud_signal');
  assert.equal(spike.reason, 'no_orders');
  assert.equal(spike.tier, 'junior');
  assert.equal((await campaigns.findOne({ _id: fraud })).reviewHold, true);
  await request(seller, '/campaigns/' + fraud, { status: 'active', revision: 2 }, 409, 'PUT');
  console.log('PASS high-rate zero-conversion hold and fraud review flag');

  // Use a separate small prepaid account for the last-wallet race.
  assert.equal(await balance(competitor), 4000);
  const third = fixture(3);
  delete third.adPreviewCampaigns;
  third.adPreviewSellers.availablePaise = 0;
  await seed(db, [third]);
  const thirdId = third.users._id;
  await credit(db, thirdId, 'final-wallet', 100);
  const manual = { ...terms, campaignType: 'manual', keywords: [{ term: 'mug', bidPaise: 100 }],
    scope: [{ productId: String(third.products._id), listingId: 'listing-3', offerId: 'offer-3' }] };
  delete manual.defaultBidPaise;
  const last = await request(thirdId, '/campaigns', { requestId: 'manual', terms: manual });
  await request(thirdId, '/campaigns/' + last.id, activate, 200, 'PUT');
  const lastWallet = await race(people.slice(0, 10));
  assert.equal(lastWallet.filter(r => r.outcome === 'charged').length, 1);
  assert.equal(lastWallet.filter(r => r.outcome === 'insufficient_funds').length, 9);
  assert.equal(await balance(thirdId), 0);
  const walletWinner = lastWallet.find(r => r.outcome === 'charged');
  // Damage the click link without changing balances. Totals alone cannot catch this.
  await db.collection('adSimClicks').updateOne({ _id: walletWinner.slotId }, { $set: { chargeId: 'charge:missing' } });
  assert.equal((await transaction(db, (session, now) => reconcile(db, session, thirdId, now))).ok, false);
  assert.equal(await reverse(db, walletWinner.slotId), 'paused');
  assert.equal(await balance(thirdId), 0);
  assert.equal((await audit()).ok, true);
  console.log('PASS manual campaign, 10 buyers, one last-wallet debit');

  await startNew('mismatch');
  const mismatch = await render(people[35]);
  await accounts.updateOne({ _id: seller }, { $inc: { availablePaise: 1 } });
  assert.equal((await hit(people[35], mismatch)).outcome, 'paused');
  assert.equal((await audit()).ok, false);
  assert.equal(await balance(seller), 9201);
  assert.equal(await db.collection('adSimFlags').countDocuments({ kind: 'ledger_mismatch' }), 2);
  assert.equal(await db.collection('sellerearnings').countDocuments(), 0);
  assert.equal(await db.collection('orders').countDocuments(), 1);
  assert.equal((await db.collection('orders').findOne({ _id: orderId })).status, 'paid');
  assert.equal(await db.collection('adSimLedger').countDocuments({ kind: 'charge' }),
    await db.collection('adSimClicks').countDocuments({ outcome: 'charged' }));
  console.log('PASS ledger mismatch paused without a debit, no seller earnings written');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  const secret = randomBytes(32);
  await withReplica(async uri => {
    const other = new MongoClient(uri);
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false });
    let server;
    try {
      await other.connect();
      const db = mongoose.connection.db;
      assert.throws(() => router(db.client.db('wrong'), secret), /simulation_disabled/);
      await setup(db);
      const app = express();
      app.use('/seller/advertising', require('../routes/sellerAdvertisingRoutes'));
      app.use(router(db, secret));
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await test(db, other.db(db.databaseName), secret, 'http://127.0.0.1:' + server.address().port);
    } finally {
      server?.close();
      await other.close();
      await mongoose.disconnect();
    }
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
