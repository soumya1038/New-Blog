const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const User = require('../models/User');
const {
  createProduct,
  updateProduct,
  getSellerProductById,
  getProducts,
} = require('../controllers/productController');

const call = async (handler, request) => {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = JSON.parse(JSON.stringify(body)); return this; },
  };
  await handler({ body: {}, params: {}, query: {}, ...request }, response);
  return response;
};

test('physical publication fails closed without moderation storage', async ({ mock }) => {
  mock.method(require('../services/moderationListing'), 'enabled', () => true);
  const result = await call(createProduct, {
    user: { _id: new mongoose.Types.ObjectId() },
    body: { type: 'physical', title: 'Bananas', price: 100, status: 'active', searchKeywords: ['fruit'] },
  });
  assert.equal(result.statusCode, 503);
});

test('seller identity and digital activation reject invalid inputs before writing', async ({ mock }) => {
  const user = { _id: new mongoose.Types.ObjectId() };
  const body = { type: 'digital', title: 'Guide', price: 50, status: 'draft', searchKeywords: ['manual'] };
  mock.method(Product.collection, 'insertOne', () => assert.fail('unexpected insert'));
  for (const [key, value] of [['brand', { name: 'Brand' }], ['condition', 'invented'],
    ['identifiers', '{'], ['modelNumber', 'x'.repeat(121)], ['title', '   '], ['price', '123x']]) {
    const result = await call(createProduct, { user, body: { ...body, [key]: value } });
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.field, key);
  }
  const forged = await call(createProduct, { user, body: { ...body, status: 'active',
    digital: { fileUrl: 'https://example.invalid/file', filePublicId: 'fake' } } });
  assert.equal(forged.statusCode, 400);
  assert.equal(forged.body.field, 'digitalFile');
});

test('direct publishing enforces selected type and required facts before writing', async ({ mock }) => {
  mock.method(require('../services/moderationListing'), 'enabled', () => false);
  mock.method(Product.collection, 'insertOne', () => assert.fail('unexpected insert'));
  const user = { _id: new mongoose.Types.ObjectId() };
  const body = { type: 'physical', title: 'Mouse', category: ['Electronics'], status: 'active',
    physical: { stock: 2 }, price: 100, searchKeywords: ['mouse'], templateKey: 'gaming-mouse-v1' };
  for (const [changes, field] of [
    [{}, 'specifications'], [{ templateKey: 'shirt-v1' }, 'templateKey'],
    [{ templateKey: {} }, 'category'], [{ type: 'service' }, 'category'],
  ]) {
    const result = await call(createProduct, { user, body: { ...body, ...changes } });
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.field, field);
  }
});

test('manual Search Tags round-trip through legacy listing handlers and stay private', async ({ mock }) => {
  // This in-memory double covers legacy listing writes and public reads. QC runs
  // separately in smokeModeration against an authenticated replica.
  mock.method(require('../services/moderationListing'), 'enabled', () => false);
  const sellerId = new mongoose.Types.ObjectId();
  let stored;
  const writes = [];
  const matches = filter => Object.entries(filter).every(([key,value]) => {
    if (key === '$and') return value.every(matches);
    if (key === '$or') return value.some(matches);
    if (key === '_id' && value?.$in) return value.$in.some(id => stored._id.equals(id));
    if (key === 'qcManaged' && value?.$ne === true) return stored.qcManaged !== true;
    return String(stored[key]) === String(value);
  });
  const matchingProduct = (filter, { projection } = {}) => {
    if (!stored || !matches(filter)) return null;
    const product = { ...stored, searchKeywords: stored.searchKeywords?.slice() };
    if (projection?.searchKeywords === 0) delete product.searchKeywords;
    return product;
  };

  mock.method(Product.collection, 'insertOne', async (document) => {
    writes.push('insert');
    stored = document;
    return { acknowledged: true, insertedId: document._id };
  });
  mock.method(Product.collection, 'findOne', async (filter, options) => matchingProduct(filter, options));
  mock.method(Product.collection, 'updateOne', async (filter, update) => {
    assert.ok(matchingProduct({ _id: filter._id }));
    writes.push('update');
    Object.assign(stored, update.$set);
    stored.__v += update.$inc?.__v || 0;
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  // The catalogue ranks IDs and hydrates the requested cards in one snapshot.
  // Mongoose clones plain option objects, while driver sessions retain identity.
  class SnapshotSession {}
  const session = new SnapshotSession();
  mock.method(Product.db, 'getClient', () => ({
    withSession: async (options, read) => {
      assert.equal(options.snapshot, true);
      return read(session);
    },
  }));
  mock.method(Product.collection, 'aggregate', (pipeline, options) => ({
    toArray: async () => {
      assert.equal(options.session, session);
      assert.ok(pipeline.at(-1).$facet.page);
      assert.equal(stored.status, 'active');
      assert.ok(stored.physical.stock > 0);
      return [{ page: [{ _id: stored._id }], count: [{ total: 1 }] }];
    },
  }));
  mock.method(Product.collection, 'find', (filter, options) => ({
    toArray: async () => {
      assert.equal(options.session, session);
      assert.equal(options.projection.searchKeywords, 0);
      return [matchingProduct(filter, options)].filter(Boolean);
    },
  }));
  mock.method(User.collection, 'find', () => ({ toArray: async () => [] }));

  const user = { _id: sellerId };
  const body = { type: 'physical', title: 'Bananas', price: 100, tags: ['fruit'], physical: { stock: 5 },
    brand: '  Orchard ', manufacturer: 'Farm', condition: 'New', modelNumber: 'B1', safetyWarning: 'Keep cool',
    identifiers: JSON.stringify({ type: 'EAN', value: '4006381333931' }) };
  for (const invalid of ['[', [123], null, ['क'.repeat(84)]]) {
    const rejected = await call(createProduct, { user, body: { ...body, searchKeywords: invalid } });
    assert.equal(rejected.statusCode, 400);
    assert.equal(rejected.body.field, 'searchKeywords');
  }
  const missing = await call(createProduct, { user, body: { ...body, status: 'active' } });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body.field, 'searchKeywords');
  assert.deepEqual(writes, []);

  const expected = ['কলা', 'केला', 'कोला', 'बनानियो', 'Café'];
  const saved = await call(createProduct, {
    user,
    body: { ...body, searchKeywords: JSON.stringify([...expected, ' কলা ', 'CAFE\u0301', '']) },
  });
  assert.equal(saved.statusCode, 201);
  assert.deepEqual(stored.searchKeywords, expected);
  assert.deepEqual(saved.body.product.searchKeywords, expected);
  assert.deepEqual(saved.body.product.tags, ['fruit']);
  assert.deepEqual(saved.body.product.listingIdentity, { brand: 'Orchard', manufacturer: 'Farm', condition: 'New',
    modelNumber: 'B1', safetyWarning: 'Keep cool', identifier: { type: 'EAN', value: '4006381333931' } });
  assert.equal(saved.body.product.status, 'draft');

  const request = { user, params: { id: saved.body.product._id } };
  const otherRequest = { ...request, user: { _id: new mongoose.Types.ObjectId() } };
  assert.deepEqual((await call(getSellerProductById, request)).body.product.searchKeywords, expected);
  assert.equal((await call(getSellerProductById, otherRequest)).statusCode, 404);
  assert.equal((await call(updateProduct, { ...otherRequest, body: { searchKeywords: [] } })).statusCode, 404);

  const published = await call(updateProduct, { ...request, body: { status: 'active' } });
  assert.equal(published.statusCode, 200);
  assert.deepEqual(published.body.product.searchKeywords, expected);
  assert.deepEqual(published.body.product.tags, ['fruit']);
  const publicResult = await call(getProducts, {});
  assert.equal(publicResult.statusCode, 200);
  assert.equal(publicResult.body.total, 1);
  assert.equal(publicResult.body.products.length, 1);
  assert.equal(publicResult.body.products[0]._id, saved.body.product._id);
  assert.equal(Object.hasOwn(publicResult.body.products[0], 'searchKeywords'), false);

  const rejectedUpdate = await call(updateProduct, { ...request, body: { searchKeywords: ['ক'.repeat(84)] } });
  assert.equal(rejectedUpdate.statusCode, 400);
  assert.deepEqual(stored.searchKeywords, expected);
  const cleared = await call(updateProduct, { ...request, body: { searchKeywords: [] } });
  assert.equal(cleared.statusCode, 200);
  assert.deepEqual(stored.searchKeywords, []);
  assert.deepEqual(writes, ['insert', 'update', 'update']);
});
