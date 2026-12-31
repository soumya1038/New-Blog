// Replay public default-variant terms on a new replica. No genuine identifiers,
// credentials, evidence, funding or connections are accepted by this script.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed } = require('./smokeAdPreview');
const { setup, transaction, saveCampaign } = require('../services/adCampaignSimulation');
const { account, offers } = require('../services/sellerAdvertising');
const { simulations, analytics } = require('../services/adClickSimulation');
const { credit, reconcile } = require('../services/adSimulationLedger');
const { storefrontCards } = require('../services/adPreview');

async function exercise(db, data) {
  await setup(db);
  const a = fixture(1), wallet = a.adPreviewSellers;
  delete a.adPreviewSellers;
  delete a.adPreviewCampaigns;
  const seller = a.users._id;
  const buyer = new mongoose.mongo.ObjectId();
  const review = { _id: new mongoose.mongo.ObjectId(), userId: seller, reviewerId: new mongoose.mongo.ObjectId(),
    applicationId: a.sellerapplications._id, attemptNumber: data.attempt, confirmed: true,
    action: 'advertising_approved', snapshot: { kyc: true, gst: true, trust: true, validUntil: new Date(data.reviewUntil) } };
  a.sellerapplicationreviewevents = review;
  Object.assign(a.sellerapplications, { advertisingReviewId: review._id, attemptNumber: data.attempt });
  Object.assign(a.products, { title: data.title, category: [data.category], price: data.pricePaise / 100,
    qcValidUntil: new Date(data.qcUntil), physical: { stock: data.stock, minimumOrderQuantity: data.minimum } });
  a.moderationflags.snapshot.product.physical.minimumOrderQuantity = data.minimum;
  a.moderationflags.revision = a.cataloglistings.version = data.revision;
  a.moderationflags.snapshot.compilation.listing.offers[0].sellingPricePaise = data.pricePaise;
  Object.assign(a.catalogoffers, { stock: data.stock, sellingPricePaise: data.pricePaise });
  await seed(db, [a]);
  const info = await account(db, seller);
  assert.ok(info.checks.eligible);
  assert.equal(info.availablePaise, 0);
  const targets = (await offers(db, seller)).items;
  assert.equal(targets.length, 1);
  const [{ productId, offerId, listingId }] = targets;
  const input = { requestId: 'rehearsal', terms: {
    scope: [{ productId: String(productId), offerId, listingId }], placement: 'search',
    campaignType: 'automatic', dailyBudgetPaise: 1000, defaultBidPaise: 250,
    startsAt: new Date(Date.now() - 5000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
  } };
  const draft = await saveCampaign(db, seller, input);
  assert.equal(draft.status, 'paused');
  assert.deepEqual(await saveCampaign(db, seller, input), draft);
  await saveCampaign(db, seller, { status: 'active', revision: draft.revision }, draft.id);
  const search = { placement: 'search', query: data.title, slots: 1 };
  const { render, click } = simulations(db, randomBytes(32));
  assert.equal((await render(buyer, search)).status, 'empty');
  assert.equal(await db.collection('adPreviewSellers').countDocuments(), 0);
  console.log('PASS eligible without a wallet, replay-safe campaign, no unfunded delivery');

  await db.collection('adPreviewSellers').insertOne({ ...wallet, attemptNumber: data.attempt, availablePaise: 0 });
  await credit(db, seller, 'fixture-credit', 1000);
  const cards = await storefrontCards(db, search);
  assert.equal(cards.sponsored[0].pricePaise, data.pricePaise);
  const view = await render(buyer, search);
  const hit = { impressionId: view.impressionId, slotId: view.sponsored[0].slotId };
  const results = await Promise.all([click(buyer, hit), click(buyer, hit)]);
  assert.equal(results.filter(r => r.outcome === 'charged' && !r.replay).length, 1);
  const audit = () => transaction(db, (session, now) => reconcile(db, session, seller, now));
  assert.deepEqual(await audit(), { ok: true, paused: false, availablePaise: 900 });
  assert.equal((await analytics(db, seller, draft.id)).netSpendPaise, 100);
  const other = new mongoose.mongo.ObjectId();
  const next = await render(other, search);
  assert.equal(next.status, 'ok');
  const expired = { ...review, _id: new mongoose.mongo.ObjectId(),
    snapshot: { ...review.snapshot, validUntil: new Date(0) } };
  await db.collection('sellerapplicationreviewevents').insertOne(expired);
  await db.collection('sellerapplications').updateOne({ userId: seller }, { $set: { advertisingReviewId: expired._id } });
  assert.equal((await account(db, seller)).checks.reason, 'clearance_expired');
  assert.deepEqual((await offers(db, seller)).items, []);
  assert.equal((await storefrontCards(db, search)).status, 'empty');
  const late = await click(other, { impressionId: next.impressionId, slotId: next.sponsored[0].slotId });
  assert.equal(late.outcome, 'ineligible');
  assert.equal((await audit()).availablePaise, 900);
  assert.equal((await db.collection('products').findOne({ _id: productId })).price, data.pricePaise / 100);
  console.log('PASS simulated debit, duplicate click, reconciliation, expiry and unchanged retail price');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  const data = process.argv.includes('--public-stdin') ? JSON.parse(require('node:fs').readFileSync(0, 'utf8')) : {
    title: 'Sample mouse', category: 'Electronics', stock: 5, minimum: 1, pricePaise: 150000, variant: 'default',
    attempt: 2, revision: 3, reviewUntil: new Date(Date.now() + 3600000), qcUntil: new Date(Date.now() + 3600000),
  };
  assert.ok(data.variant === 'default' && [data.category, data.title].every(s => typeof s === 'string' && s.trim() && s.length <= 120));
  assert.ok([data.stock, data.minimum, data.pricePaise, data.attempt, data.revision].every(n => Number.isSafeInteger(n) && n > 0));
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false });
    try { await exercise(mongoose.connection.db, data); }
    finally { await mongoose.disconnect(); }
  }, { compactCache: true });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
