// Called after the moderation rehearsal publishes a real two-variant approval.
// Only operate on the disposable authenticated replica created by that test.
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Product = require('../models/Product');

module.exports = async function sellerWorkflow({ http, seller, admin, junior, product }) {
  const db = mongoose.connection.db;
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(db.databaseName, 'moderation_test');
  assert.deepEqual(db.client.options.hosts.map(h => h.host), ['127.0.0.1']);
  assert.equal(process.env.OFFER_CAMPAIGNS_ENABLED, 'false');
  assert.equal(process.env.RAZORPAYX_AUTO_PAYOUTS, 'false');
  const { call, app } = http;
  app.use('/api/price-changes', require('../routes/priceChangeRoutes'));
  app.use('/api/seller/advertising', require('../routes/sellerAdvertisingRoutes'));
  app.use('/api/sponsored', require('../routes/sponsoredRoutes'));

  const owned = await call(seller, 'marketplace/seller/products/' + product.id);
  assert.deepEqual(owned.product.searchKeywords, ['journal']);
  const marketplace = await call(null, 'marketplace');
  const published = marketplace.products.find(row => row._id === product.id);
  assert.ok(published);
  const inventory = await require('../services/sellerSettings').inventory(seller);
  assert.equal(inventory.items.find(item => String(item.id) === product.id)?.approvedOffers, 2);
  assert.equal(Object.hasOwn(published, 'searchKeywords'), false);

  const pricePath = 'price-changes/seller';
  const proposal = { productId: product.id, requestedPrice: '250.25', reason: 'Material costs' };
  await call(seller, pricePath, proposal, 409);
  const regular = await Product.create({ sellerId: seller, type: 'physical', title: 'Local book',
    price: 100, status: 'active', currency: 'INR', physical: { stock: 4 }, category: ['Books'] });
  const request = { ...proposal, productId: regular.id, requestedPrice: '101.25' };
  const first = await call(seller, pricePath, request, 201);
  await call(seller, pricePath, request, 409);
  await call(seller, pricePath + '/' + first.request._id + '/cancel', {}, 200, false, 'PATCH');
  const second = await call(seller, pricePath, request, 201);
  const approve = 'price-changes/admin/' + second.request._id + '/approve';
  await call(seller, approve, {}, 403, false, 'PATCH');
  await call(admin, approve, {}, 403, false, 'PATCH');
  await call(admin, approve, {}, 200, 'admin_review_price_change', 'PATCH');
  assert.equal((await Product.findById(regular.id)).price, 101.25);
  const history = await call(null, 'marketplace/' + regular.id + '/price-history');
  assert.equal(history.changes.length, 1);
  assert.equal(history.changes[0].price, 101.25);
  assert.equal(history.changes[0].previousPrice, 100);
  const coupon = (await call(seller, 'coupons', { code: 'BOOK235', discountType: 'flat',
    discountValue: '2.25', applicableProducts: [regular.id], usageLimit: 1,
    validUntil: new Date(Date.now() + 3600000).toISOString() }, 201)).coupon;
  const path = 'coupons/' + coupon._id;
  for (const isActive of [false, false, true]) {
    const result = await call(seller, path + '/toggle', { isActive }, 200, false, 'PATCH');
    assert.equal(result.coupon.isActive, isActive);
  }
  await call(seller, path, null, 200, false, 'DELETE');
  assert.equal((await call(seller, 'coupons/seller')).coupons.some(row => row._id === coupon._id), false);
  console.log('PASS seller cancellation, admin step-up, price history and coupon lifecycle');

  const evidence = db.collection('adPreviewSellers');
  await assert.rejects(evidence.updateOne({ _id: seller }, { $set: { trustScore: 99 } }), { code: 13 });
  await assert.rejects(db.collection('adSimHistory').findOne({}), { code: 13 });
  const ads = async (suffix, body, status = 200, method) => {
    const res = await call(seller, 'seller/advertising/' + suffix, body, status, false, method);
    assert.equal(res.simulation, true);
    assert.equal(res.billingEnabled, false);
    assert.equal(res.servingEnabled, false);
    return res.result;
  };
  // Exercise the deployed management path without enabling the test funding or click routes.
  process.env.NODE_ENV = 'development';
  try {
    await call(junior, 'seller/advertising/account', null, 403);
    const account = await ads('account');
    assert.equal(account.checks.eligible, true);
    const approved = (await ads('offers')).items.filter(item => item.productId === product.id);
    assert.deepEqual(approved.map(item => item.variant).sort(), ['Blue', 'Rose']);
    const { productId, listingId, offerId } = approved.find(item => item.variant === 'Rose');
    const invitation = await call(seller, 'coupons/invitations');
    assert.equal(invitation.billingEnabled, false);
    assert.ok(invitation.offers.some(item => item.offerId === offerId && item.price === 20100));
    const terms = { name: 'Bookmark rehearsal', placement: 'search', campaignType: 'automatic',
      scope: [{ productId, listingId, offerId }], dailyBudgetPaise: 1000, defaultBidPaise: 125,
      startsAt: new Date(Date.now() - 1000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString() };
    const create = { requestId: 'bookmark235', terms };
    const campaign = await ads('campaigns', create);
    assert.equal(campaign.phase, 'paused');
    assert.equal((await ads('campaigns', create)).id, campaign.id);
    const key = 'campaigns/' + campaign.id;
    const change = (revision, status, expected = 200) => ads(key, { revision, status }, expected, 'PUT');
    const search = async () => {
      const result = await call(null, 'sponsored/search', { value: 'bookmarks' });
      assert.equal(result.billingEnabled, false);
      return result.sponsored;
    };
    assert.deepEqual(await search(), []);
    assert.equal((await change(1, 'active')).phase, 'active');
    await change(1, 'paused', 409);
    const cards = await search();
    assert.equal(cards.length, 1);
    assert.equal(cards[0].variantId, 'Rose');
    assert.equal(cards[0].pricePaise, 20100);
    assert.equal(cards[0].label, 'Sponsored');
    assert.equal((await ads(key + '/analytics')).netSpendPaise, 0);
    assert.equal((await change(2, 'paused')).phase, 'paused');
    assert.deepEqual(await search(), []);
    assert.equal((await change(3, 'ended')).phase, 'ended');
    await change(4, 'active', 409);
    assert.equal((await ads('account')).availablePaise, account.availablePaise);
    assert.equal(await db.collection('adSimLedger').countDocuments({}), 0);
    console.log('PASS approved variant linked across Offers and Ads, private history, preview and zero debits');
  } finally {
    process.env.NODE_ENV = 'test';
  }
};
