const express = require('express');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
module.exports = async function fixture(t, { admin, seller, junior, checks, verify, request }) {
  const app = express();
  require('razorpay');
  const refunds = [];
  const payments = new Map();
  require.cache[require.resolve('razorpay')].exports = class TestPayments {
    orders = { create: async ({ amount }) => {
      const id = 'order_test_' + payments.size;
      payments.set(id, amount);
      return { id, amount };
    } };
    payments = {
      fetchRefund: async (payment_id, id) => ({ id, payment_id, status: 'processed', currency: 'INR',
        amount: refunds.find(row => row.id === payment_id)?.amount }),
      fetch: async id => {
        const order_id = id === 'pay_blue' ? 'order_test_1' : 'order_test_0';
        return { id, order_id, status: 'captured', currency: 'INR', created_at: Math.floor(Date.now() / 1000),
          amount: payments.get(order_id) - (id === 'pay_wrong' ? 1 : 0) };
      },
      refund: async (id, { amount }) => {
        refunds.push({ id, amount });
        return { id: 'refund_test_' + refunds.length };
      },
    };
  };
  process.env.RAZORPAY_KEY_ID = 'isolated_test_key';
  process.env.RAZORPAY_KEY_SECRET = 'isolated_test_secret';
  app.use(express.json());
  const cloud = require('../utils/cloudinary');
  let uploads = 0;
  t.mock.method(
    cloud.uploader,
    'upload_stream',
    (_, done) =>
      new Writable({
        write(chunk, enc, cb) {
          cb();
        },
        final(cb) {
          const key = 'gallery-' + ++uploads;
          done(null, { public_id: key, secure_url: 'https://example.invalid/' + key });
          cb();
        },
      })
  );
  t.mock.method(cloud.uploader, 'destroy', async () => ({ result: 'ok' }));
  app.use('/api/marketplace', require('../routes/productRoutes'));
  app.use('/api/moderation', require('../routes/moderationRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const token = (actor) =>
    jwt.sign({ id: String(actor), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET, {
      expiresIn: '15m',
    });
  const call = async (actor, path, body, code = 200, step = false, method = body ? 'POST' : 'GET') => {
    const headers = {};
    if (actor) headers.authorization = 'Bearer ' + token(actor);
    if (step)
      headers['x-sensitive-action-token'] = (
        await require('../utils/twoFactor').createVerifiedActionToken({
          action: step === true ? 'moderate_listing' : step,
          userId: actor,
        })
      ).token;
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(origin + '/api/' + path, { headers, method, body });
    const result = await response.json();
    assert.equal(response.status, code, path + ' ' + result.message);
    return result;
  };
  const products = 'marketplace/seller/products';
  const cases = 'moderation/cases';
  await call(null, cases, null, 401);
  await call(seller, cases, null, 403);
  await call(junior, cases, null, 403);
  const draft = {
    type: 'physical',
    price: 100,
    title: 'Private first draft',
    status: 'draft',
    requestKey: randomBytes(16).toString('hex'),
    physical: { stock: 1 },
    category: ['Books and stationery'],
    declarations: { rows: [] },
  };
  const first = await call(seller, products, draft, 201);
  assert.equal((await call(seller, products, draft, 201)).product._id, first.product._id);
  const editor = products + '/' + first.product._id;
  const saved = await call(seller, editor);
  assert.equal(saved.review.revision, 1);
  await call(null, 'marketplace/' + first.product.slug, null, 404);
  await call(
    seller,
    editor,
    { ...draft, title: 'Saved change', revision: 1, requestKey: randomBytes(16).toString('hex') },
    200,
    false,
    'PUT'
  );
  await call(
    seller,
    editor,
    { ...draft, revision: 1, requestKey: randomBytes(16).toString('hex') },
    409,
    false,
    'PUT'
  );
  assert.equal((await call(admin, cases + '?q=' + first.product._id)).items.length, 0);
  for (const guided of [false, true]) {
    const body = new FormData();
    const { declarations } = request();
    if (!guided) declarations.templateKey = '';
    const fields = {
      title: guided ? 'Auburn paper notebook' : 'Ocean blue paper journal',
      type: 'physical',
      price: '250',
      countryOfOrigin: 'India',
      currency: 'INR',
      description: 'A linen covered journal with one hundred blank pages, hand bound in Delhi.',
      requestKey: randomBytes(18).toString('hex'),
      declarations,
      status: guided ? 'submitted' : 'active',
      category: ['Books and stationery'],
      searchKeywords: ['paper'],
      physical: { stock: 7, sku: guided ? 'g-2' : 'r-1', returnWindowDays: 7, shippingZones: ['India'] },
    };
    for (const [k, v] of Object.entries(fields)) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    for (const color of ['red', 'blue']) {
      const image = await require('sharp')({ create: { width: 30, height: 30, channels: 3, background: color } })
        .png()
        .toBuffer();
      body.append('images', new Blob([image], { type: 'image/png' }), color + '.png');
    }
    let product;
    if (guided) {
      body.set('revision', '2');
      product = (await call(seller, editor, body, 200, false, 'PUT')).product;
      assert.equal(product.qcDraftRevision, undefined);
      assert.equal((await call(seller, editor)).product.qcDraft, undefined);
    } else product = (await call(seller, products, body, 201)).product;
    assert.equal(product.status, 'draft');
    const path = 'marketplace/' + product.slug;
    await call(null, path, null, 404);
    const page = await call(admin, cases + '?q=' + product._id);
    const review = page.items[0];
    assert.equal(
      (await call(seller, products)).products.find((p) => p._id === product._id).reviewStatus,
      'pending'
    );
    assert.equal(review.source, guided ? 'notebook' : 'regular');
    const url = cases + '/' + review._id;
    const inspect = await call(admin, url);
    assert.deepEqual(inspect.blocks, []);
    assert.ok(inspect.seller.ready);
    await call(admin, url + '/decide', { version: 0, ...verify }, 403);
    await call(admin, url + '/decide', { version: 0, ...verify }, 200, true);
    await call(admin, url + '/decide', { version: 1, action: 'approve', confirmed: true }, 200, true);
    const buyer = await call(null, path);
    assert.equal(buyer.product.title, fields.title);
    assert.equal(JSON.stringify(buyer).includes('floorPricePaise'), false);
    assert.equal(JSON.stringify(buyer).includes(checks.origin), false);
    await call(seller, products + '/' + product._id, { status: 'active' }, 400, false, 'PUT');
    await call(admin, 'marketplace/cart/add', { productId: product._id, qty: 1 });
    const status = await call(seller, 'moderation/seller');
    assert.ok(status.items.some((row) => row.productId === product._id && row.outcome === 'approve'));
  }
  return { call, app, token, origin, refunds };
};
