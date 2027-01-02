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
  // Each seller edit, including JSON-only draft saves, consumes a media request.
  const previousLimit = process.env.MEDIA_UPLOAD_RATE_LIMIT_MAX;
  process.env.MEDIA_UPLOAD_RATE_LIMIT_MAX = '32';
  t.after(() => {
    if (previousLimit === undefined) delete process.env.MEDIA_UPLOAD_RATE_LIMIT_MAX;
    else process.env.MEDIA_UPLOAD_RATE_LIMIT_MAX = previousLimit;
  });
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
  await call(null, 'marketplace/seller/product-templates', null, 401);
  assert.equal((await call(seller, 'marketplace/seller/product-templates')).physicalWorkflow, 'review');
  const cases = 'moderation/cases';
  await call(null, cases, null, 401);
  await call(seller, cases, null, 403);
  await call(junior, cases, null, 403);
  const download = (await call(seller, products, {
    type: 'digital', title: 'খাতা', price: '', status: 'draft',
    searchKeywords: ['printable', 'কাগজ', 'café'],
  }, 201)).product;
  const digitalPath = products + '/' + download._id;
  assert.match(download.slug, /^product-[a-f0-9]{24}$/);
  const edit = (fields, code = 200) => call(seller, digitalPath, fields, code, false, 'PUT');
  assert.equal((await edit({ status: 'active', digital: { filePublicId: 'forged' } }, 400)).field, 'digitalFile');
  await edit({ status: 'draft', price: 65 });
  const file = new FormData();
  file.append('file', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'sample.pdf');
  await call(seller, digitalPath + '/upload-file', file);
  await call(null, 'marketplace/' + download.slug, null, 404);
  await edit({ status: 'active' });
  const publicFile = (await call(null, 'marketplace/' + download.slug)).product;
  assert.equal(publicFile.price, 65);
  assert.equal(publicFile.digital.filePublicId, undefined);
  assert.equal(publicFile.digital.fileUrl, undefined);
  for (const term of ['কাগজ', 'cafe\u0301']) {
    const found = await call(null, 'marketplace?search=' + encodeURIComponent(term));
    assert.equal(found.products[0].slug, download.slug);
    assert.equal(found.products[0].searchKeywords, undefined);
  }
  await edit({ status: 'draft' });
  await edit({ price: 80 }, 403);
  const { templates } = await call(seller, 'marketplace/seller/product-templates');
  const mouse = templates.find(t => t.key === 'gaming-mouse-v1');
  assert.equal(mouse.department, 'Tech');
  assert.equal(mouse.fields.find(f => f.key === 'connection').required, true);
  const draft = {
    type: 'physical',
    price: 100,
    title: 'Private first draft',
    brand: 'LumenPaper',
    status: 'draft',
    requestKey: randomBytes(16).toString('hex'),
    physical: { stock: 1 },
    category: ['Books and stationery'],
    templateKey: 'gaming-mouse-v1',
    declarations: { templateKey: 'gaming-mouse-v1', rows: [] },
  };
  await call(seller, products, draft, 400);
  draft.category = ['Electronics'];
  const first = await call(seller, products, draft, 201);
  assert.equal((await call(seller, products, draft, 201)).product._id, first.product._id);
  await call(seller, products, { ...draft, brand: 'Different' }, 409);
  const editor = products + '/' + first.product._id;
  const saved = await call(seller, editor);
  assert.equal(saved.review.revision, 1);
  assert.equal(saved.product.listingIdentity.brand, draft.brand);
  assert.equal(saved.product.catalogue.templateKey, draft.templateKey);
  assert.equal(saved.review.declarations.templateKey, draft.templateKey);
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
      brand: 'LumenPaper', modelNumber: guided ? 'INK11' : 'INK12',
      identifiers: { type: 'EAN', value: '4006381333931' },
      searchKeywords: ['paper', guided ? 'ajournalneedle' : 'notebookneedle'],
      physical: { stock: 7, sku: guided ? 'g-2' : 'r-1', returnWindowDays: 7, shippingZones: ['India'] },
    };
    for (const [k, v] of Object.entries(fields)) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    await call(seller, products, { ...fields, status: 'submitted', searchKeywords: [] }, 400);
    await call(seller, products, { ...fields, declarations: { ...fields.declarations, brand: 'Different' } }, 400);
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
    const lookup = 'marketplace?search=' + fields.searchKeywords[1];
    assert.equal((await call(null, lookup)).products.length, 0);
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
    assert.equal(buyer.product.listingIdentity.modelNumber, fields.modelNumber);
    assert.equal(buyer.product.listingIdentity.identifier.value, fields.identifiers.value);
    for (const query of [lookup, 'marketplace?search=' + fields.modelNumber]) {
      const results = await call(null, query);
      assert.deepEqual(results.products.map(p => p.slug), [product.slug]);
      assert.equal(JSON.stringify(results).includes('needle'), false);
    }
    const { suggestions } = await call(null, 'marketplace/suggestions?q=' + fields.searchKeywords[1]);
    assert.ok(suggestions.some(item => item.label === fields.title));
    assert.equal(JSON.stringify(suggestions).includes('needle'), false);
    assert.equal(JSON.stringify(buyer).includes('floorPricePaise'), false);
    assert.equal(JSON.stringify(buyer).includes(checks.origin), false);
    await call(seller, products + '/' + product._id, { status: 'active' }, 400, false, 'PUT');
    await call(admin, 'marketplace/cart/add', { productId: product._id, qty: 1 });
    const status = await call(seller, 'moderation/seller');
    assert.ok(status.items.some((row) => row.productId === product._id && row.outcome === 'approve'));
  }
  return { call, app, token, origin, refunds };
};
