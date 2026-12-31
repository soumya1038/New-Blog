// Only the generated Electronics fixture can enter the approved branch. An
// optional public listing projection is isolated and never receives evidence.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const { ModerationFlag } = require('../models/marketplaceModeration');

async function measureReads(label, read) {
  const client = mongoose.connection.getClient();
  const p95 = values => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  for (const concurrency of [1, 10, 50, 100]) {
    const waits = [], times = [];
    const checkout = event => waits.push(event.durationMS);
    client.on('connectionCheckedOut', checkout);
    const cpu = process.cpuUsage();
    const start = performance.now();
    let errors = 0;
    try {
      await Promise.all(Array.from({ length: concurrency }, async () => {
        for (let n = 0; n < (concurrency === 1 ? 20 : 4); n++) {
          const at = performance.now();
          try {
            await read(n);
          } catch {
            errors++;
          }
          times.push(performance.now() - at);
        }
      }));
    } finally {
      client.off('connectionCheckedOut', checkout);
    }
    const usage = process.cpuUsage(cpu);
    console.log(label, JSON.stringify({ concurrency, requests: times.length, errors,
      rps: Math.round(1000 * times.length / (performance.now() - start)), p95Ms: Math.round(p95(times)),
      poolP95Ms: p95(waits), cpuMs: Math.round((usage.user + usage.system) / 1000),
      rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
    assert.equal(errors, 0);
  }
}

module.exports = async function journey({ http, seller, admin, address, approved, binding }) {
  const db = mongoose.connection.db;
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(db.databaseName, 'moderation_test');
  assert.deepEqual(db.client.options.hosts.map(h => h.host), ['127.0.0.1']);
  assert.equal(process.env.OFFER_CAMPAIGNS_ENABLED, 'false');
  assert.equal(process.env.RAZORPAYX_AUTO_PAYOUTS, 'false');
  const { call } = http;
  const ads = async (path, body, status = 200, method) => {
    const reply = await call(seller, 'seller/advertising/' + path, body, status, false, method);
    assert.equal(reply.simulation, true);
    assert.equal(reply.billingEnabled, false);
    assert.equal(reply.servingEnabled, false);
    return reply.result;
  };
  const scope = { productId: approved.id, offerId: binding.qcOfferId, listingId: binding.qcListingId };
  const campaign = item => ({ requestId: randomUUID(), terms: {
    name: 'Local electronics', placement: 'search', campaignType: 'automatic',
    scope: [item], dailyBudgetPaise: 1000, defaultBidPaise: 125,
    startsAt: new Date(Date.now() - 1000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
  } });
  const cart = id => ({ cartItems: [{ productId: id, qty: 1, price: 1 }], shippingAddress: address });
  const checkCoupon = async (id, code) => {
    const terms = { code, discountType: 'flat', discountValue: 100, applicableProducts: [id],
      usageLimit: 1, validUntil: new Date(Date.now() + 3600000).toISOString() };
    const { coupon } = await call(seller, 'coupons', terms, 201);
    const quote = await call(admin, 'coupons/validate', { ...cart(id), codes: [code], discount: 1499 });
    assert.equal(quote.discount, 100);
    assert.equal(quote.breakdown.total, 1399);
    assert.equal(quote.lines[0].discountPaise, 10000);
    assert.ok(!JSON.stringify(quote).includes('floor'));
    await call(seller, 'coupons/' + coupon._id, null, 200, false, 'DELETE');
  };
  // The development management adapter is enabled only on this local replica.
  process.env.NODE_ENV = 'development';
  try {
    const balance = (await ads('account')).availablePaise;
    const ledger = () => db.collection('adSimLedger').countDocuments({});
    const before = await ledger();
    if (process.argv.includes('--legacy-stdin')) {
      const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const { title, description, images, specifications, category, currency, price, countryOfOrigin,
        searchKeywords, physical: { stock, minimumOrderQuantity, shippingFee, estimatedDeliveryDays, returnWindowDays } } = input;
      assert.deepEqual([currency, price, stock, shippingFee], ['INR', 1499, 5, 0]);
      const copy = await Product.create({ type: 'physical', status: 'active', sellerId: seller,
        title, description, images, specifications, category, currency, price, countryOfOrigin, searchKeywords,
        physical: { stock, minimumOrderQuantity, shippingFee, estimatedDeliveryDays, returnWindowDays } });
      const path = 'moderation/seller/legacy/' + copy.id;
      const state = await call(seller, path);
      assert.deepEqual(state.corrections, ['searchKeywords', 'returnWindowDays']);
      assert.equal(state.reclassify && state.category, 'Electronics');
      await call(admin, path, null, 403);
      await call(seller, path, { confirmed: true, requestKey: randomUUID(), version: state.version,
        revision: state.revision, corrections: { returnWindowDays: 7 }, declarations: {} }, 409);
      const proposal = { productId: copy.id, requestedPrice: '1500', reason: 'Disposable price check' };
      const pending = await call(seller, 'price-changes/seller', proposal, 201);
      await call(seller, 'price-changes/seller', proposal, 409);
      await call(seller, 'price-changes/seller/' + pending.request._id + '/cancel', {}, 200, false, 'PATCH');
      await checkCoupon(copy.id, 'LEGACY236');
      assert.equal((await call(seller, 'coupons/invitations')).offers.some(o => o.title === title), false);
      assert.equal((await ads('offers')).items.some(o => o.productId === copy.id), false);
      await ads('campaigns', campaign({ ...scope, productId: copy.id }), 403);
      assert.equal(await ModerationFlag.countDocuments({ productId: copy._id }), 0);
      assert.equal((await call(seller, path)).version, state.version);
      console.log('PASS single legacy copy, incomplete submission held, price cancelled, coupon recalculated, ads denied');
    }

    await checkCoupon(approved.id, 'LOCAL236');
    const target = (await ads('offers')).items.find(o => o.productId === approved.id);
    assert.equal(target?.offerId, scope.offerId);
    assert.equal(target.listingId, scope.listingId);
    const invitations = await call(seller, 'coupons/invitations');
    assert.equal(invitations.billingEnabled, false);
    const choice = invitations.offers.find(o => o.offerId === scope.offerId);
    assert.equal(choice?.price, 149900);
    const { event } = await call(admin, 'coupons/admin/events', {
      requestId: randomUUID(), name: 'Electronics rehearsal', kind: 'percent', value: 1000, states: ['Delhi'],
      minimumBasisPoints: 500, commissionBasisPoints: 100, priority: 2,
      startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000),
    }, 201);
    assert.equal(event.billable, false);
    if (process.env.SELLER_JOURNEY_LOAD === 'true') await measureReads('Invitation load', async () => {
      const page = await call(seller, 'coupons/invitations');
      assert.equal(page.billingEnabled, false);
      assert.equal(page.offers.find(o => o.offerId === scope.offerId)?.price, 149900);
    });
    const join = { eventId: event._id, revision: 1, approval: choice.approval, offerId: choice.offerId, accept: true };
    const quote = await call(seller, 'coupons/participation/quote', { ...join, price: 1 });
    assert.deepEqual(quote.estimate, { eligible: true, merchandisePaise: 134910, eventDiscountPaise: 14990,
      commissionPaise: 150, gatewayPaise: 3184, platformPaise: 0, netPaise: 131576 });
    await call(seller, 'coupons/participation', { ...join, billable: true }, 409);
    await call(seller, 'coupons/participation', join);
    assert.equal((await call(admin, 'coupons/quote', cart(approved.id))).breakdown.total, 1499);
    await call(seller, 'coupons/participation', { ...join, accept: false });
    const create = campaign(scope);
    const saved = await ads('campaigns', create);
    assert.equal(saved.phase, 'paused');
    assert.equal((await ads('campaigns', create)).id, saved.id);
    const path = 'campaigns/' + saved.id;
    const change = (revision, status) => ads(path, { revision, status }, 200, 'PUT');
    await change(1, 'active');
    const search = async () => {
      const result = await call(null, 'sponsored/search', { value: 'electronics' });
      assert.equal(result.billingEnabled, false);
      return result.sponsored;
    };
    const cards = await search();
    assert.equal(cards.length, 1);
    assert.equal(cards[0].pricePaise, 149900);
    assert.equal(cards[0].title, approved.title);
    const stock = qty => Product.updateOne({ _id: approved._id }, { $set: { 'physical.stock': qty } });
    await stock(0);
    assert.deepEqual(await search(), []);
    assert.equal((await ads('offers')).items.some(o => o.offerId === scope.offerId), false);
    assert.equal((await call(seller, 'coupons/invitations')).offers.some(o => o.offerId === scope.offerId), false);
    await call(seller, 'coupons/participation/quote', join, 409);
    await call(admin, 'coupons/quote', cart(approved.id), 409);
    await stock(approved.physical.stock);
    assert.equal((await search()).length, 1);
    await change(2, 'ended');
    assert.deepEqual(await search(), []);
    assert.equal((await ads(path + '/analytics')).netSpendPaise, 0);
    assert.equal((await ads('account')).availablePaise, balance);
    assert.equal(await ledger(), before);
    console.log('PASS synthetic Electronics across checkout, coupon, invitation, ad preview and zero spend');
    await publicationChecks({ call, seller, admin, approved });
  } finally {
    process.env.NODE_ENV = 'test';
  }
};

async function publicationChecks({ call, seller, admin, approved }) {
  const id = approved.id;
  const sellerRow = async () => (await call(seller, 'marketplace/seller/products')).products.find(p => p._id === id);
  const recent = async () => (await call(admin, 'marketplace/personalization')).personalization.recentProducts.some(p => p.id === id);
  const details = 'marketplace/' + approved.slug;
  const review = 'moderation/cases/' + approved.qcApproval;
  const route = 'moderation/seller/publication/' + id;
  const target = row => ({ approval: row.qcApproval, version: row.__v, status: row.status === 'active' ? 'paused' : 'active' });
  await call(admin, 'marketplace/personalization/view', { productId: id });
  const guest = async () => (await call(null, 'marketplace/personalization/recent', { ids: [id] })).recentProducts;
  await call(null, 'marketplace/personalization/recent', { ids: Array(21).fill(id) }, 400);
  assert.equal((await guest())[0].id, id);
  assert.equal(await recent(), true);
  const live = await sellerRow();
  await Product.updateOne({ _id: id }, { $set: { status: 'paused' } });
  assert.equal(await recent(), false, 'paused products must disappear from Recently viewed');
  await call(null, details, null, 404);
  await call(seller, route, target(await sellerRow()), 409);
  await Product.updateOne({ _id: id }, { $set: { status: 'active' } });
  const pause = target(live);
  await call(admin, route, pause, 403);
  await call(seller, route, { ...pause, qcBlocked: false }, 400);
  await call(seller, route, { ...pause, approval: String(admin) }, 409);
  await Promise.all([call(seller, route, pause), call(seller, route, pause)]);
  const paused = await sellerRow();
  assert.equal(paused.qcSellerPaused, true);
  assert.equal(paused.status, 'paused');
  assert.equal(await recent(), false);
  await call(null, details, null, 404);
  const resume = target(paused);
  await Product.updateOne({ _id: id }, { $set: { price: 1500 } });
  await call(seller, route, resume, 409);
  await Product.updateOne({ _id: id }, { $set: { price: 1499 } });
  await call(seller, route, resume);
  await call(seller, route, pause, 409);
  assert.equal(await recent(), true);
  assert.equal((await call(null, details)).product.qcSellerPaused, undefined);
  const revoke = { message: 'Wrong packaging', confirmRevoke: true };
  await call(admin, review + '/revoke', { message: revoke.message }, 400, true);
  await call(admin, review + '/revoke', revoke, 200, true);
  const held = await sellerRow();
  assert.equal(held.qcBlocked, true);
  assert.deepEqual(await guest(), []);
  assert.equal(held.reviewStatus, 'revoked');
  if (process.env.PUBLICATION_LOAD === 'true') await measureReads('Publication load', async n => {
    if (n % 2) assert.equal(await recent(), false);
    else assert.deepEqual(await guest(), []);
  });
  assert.equal((await call(admin, review)).revoked, true);
  await call(seller, route, target(held), 409);
  await call(null, details, null, 404);
  assert.equal(await recent(), false);
  assert.equal((await call(null, 'marketplace')).products.some(p => p._id === id), false);
  console.log('PASS seller pause and resume, hidden recent cards, deliberate revocation and protected hold');
}
