const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Product = require('../models/Product');
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const { createProduct, getSellerProductById } = require('../controllers/productController');
const models = require('../models/catalogFoundation');
const { planLegacyProduct, assessLegacyPublication, rehearseLegacyProduct, newIdentity } = require('../services/catalogFoundationService');
const { POLICY_VERSION, PILOT_POLICY_VERSION, MAX_BUNDLE_COMPONENTS, ROLLOUT_CATEGORIES, EVIDENCE_FIELDS, isRolloutCategory } = require('../utils/catalogQcPolicy');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { buildCatalogVariantOptions } = require('../utils/catalogVariantOptions');
const { summarizeSellerSkus } = require('./auditCatalogSellerSkus');
const registerSellerEligibilityFixture = require('./catalogSellerEligibilityFixture');
const registerListingAccuracyFixture = require('./catalogListingAccuracyFixture');
const registerCategoryComplianceFixture = require('./catalogCategoryComplianceFixture');
const { registerOriginFixture, registerDeliveryFixture, registerContentsFixture } = require('./catalogPhysicalEvidenceFixture');
const { listingAccuracySnapshot, listingAccuracyVersion } = require('../utils/catalogListingAccuracy');
const { FIXTURE_RULE_VERSION, complianceTargets, fixtureRuleFor, categoryComplianceVersion } = require('../utils/catalogCategoryCompliance');

const { CatalogProduct, CatalogVariant, CatalogOffer, LegacyCatalogLink, CatalogListing, CatalogQcDecision } = models;
const assessmentRef = { assessmentId: 'fixture-assessment-1', reviewerRef: 'fixture-reviewer', evidenceRef: 'fixture-evidence' };
const connectOptions = { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 };
const fixtureItemMeasurements = { weightGrams: 237, lengthMm: 255, widthMm: 150, heightMm: 42 };
const fixturePackageMeasurements = { weightGrams: 300, lengthMm: 280, widthMm: 170, heightMm: 60 };
const pngPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGP8YG7DAAZMEIqBgQEAGeYBZyHVxXMAAAAASUVORK5CYII=', 'base64');
const webpPhoto = Buffer.from('UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoDAAIAAUAmJaACdLoB+AAF9AAA/vFNr/xDPR6l4f/zBK/INyoAAA==', 'base64');
const jpegPhoto = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8ASH//2Q==', 'base64');
const fixture = {
  sellerId: new mongoose.Types.ObjectId(),
  type: 'physical',
  title: 'Bananas',
  slug: 'bananas',
  category: ['Handmade and local goods'],
  countryOfOrigin: 'India',
  status: 'active',
  price: 129.99,
  compareAtPrice: 150,
  currency: 'INR',
  physical: { stock: 17, sku: 'BANANA', shippingZones: ['India'] },
  searchKeywords: ['কলা', 'केला'],
};

const callSellerHandler = async (handler, request) => {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = JSON.parse(JSON.stringify(body)); return this; },
  };
  await handler({ user: { _id: fixture.sellerId }, ...request }, response);
  return response;
};

test('legacy products with ambiguous mappings are blocked before any writes', () => {
  for (const [patch, expected] of [
    [{ type: 'service' }, 'unsupported_type'],
    [{ status: 'archived' }, 'unsupported_status'],
    [{ category: 'A' }, 'category_mapping_required'],
    [{ category: ['Grocery', 'Fruit'] }, 'category_mapping_required'],
    [{ currency: 'USD' }, 'unsupported_currency'],
    [{ price: 129.991 }, 'invalid_price'],
    [{ compareAtPrice: 120 }, 'invalid_price'],
    [{ physical: { stock: -1 } }, 'invalid_stock'],
    [{ variantListings: [{ id: 'large' }] }, 'variant_mapping_required'],
  ]) {
    assert.equal(planLegacyProduct({ ...fixture, ...patch }).status, expected);
  }
  assert.equal(planLegacyProduct(null).status, 'source_missing');
  assert.equal(planLegacyProduct(fixture).offer.sellingPricePaise, 12999);
});

test('carryover requires a matching mandatory-check assessment and active status', () => {
  const plan = planLegacyProduct(fixture);
  const clear = { ...assessmentRef, fingerprint: plan.publicationFingerprint, policyVersion: POLICY_VERSION, outcome: 'clear' };
  assert.equal(assessLegacyPublication(fixture, plan), 'qc_assessment_required');
  assert.equal(assessLegacyPublication(fixture, plan, clear), 'eligible_for_carryover');
  assert.equal(assessLegacyPublication(fixture, plan, { ...clear, outcome: 'required' }), 'mandatory_qc_required');
  assert.equal(assessLegacyPublication(fixture, plan, { ...clear, fingerprint: 'stale' }), 'qc_assessment_stale');
  assert.equal(assessLegacyPublication({ ...fixture, status: 'draft' }, plan, clear), 'draft');
  assert.equal(assessLegacyPublication(fixture, plan, { ...clear, policyVersion: 'obsolete' }), 'qc_assessment_stale');
  const pending = { ...fixture, category: ['Grocery'] };
  assert.equal(assessLegacyPublication(pending, planLegacyProduct(pending), clear), 'qc_policy_pending');
});

test('legacy Product and catalog models have distinct names and MongoDB collections', () => {
  assert.equal(Product.modelName, 'Product');
  assert.equal(Product.collection.name, 'products');
  assert.equal(mongoose.model('Product'), Product);
  assert.deepEqual(Object.values(models).map(model => model.modelName), [
    'CatalogProduct', 'CatalogVariant', 'CatalogOffer', 'LegacyCatalogLink', 'CatalogListing', 'CatalogDraft', 'CatalogQcDecision', 'CatalogPhoto', 'CatalogEvidenceReference',
  ]);
  assert.equal(new Set([Product, ...Object.values(models)].map(model => model.collection.name)).size, 10);
});

test('only the three approved physical categories are in rollout', () => {
  assert.deepEqual(ROLLOUT_CATEGORIES, ['Handmade and local goods', 'Books and stationery', 'Home decor']);
  assert.ok(ROLLOUT_CATEGORIES.every(category => isRolloutCategory(` ${category.toUpperCase()} `)));
  assert.equal(isRolloutCategory('Home decor and electronics'), false);
  assert.equal(isRolloutCategory('Technology'), false);
});

test('variant option rules preserve the default and key explicit combinations independently of display order', () => {
  assert.deepEqual(buildCatalogVariantOptions('Other'), [{ key: 'default', options: {} }]);
  const original = buildCatalogVariantOptions(' home decor ', [
    { key: 'size', values: ['Small', 'Large'] }, { key: 'color', values: [' Cafe\u0301 ', 'নীল'] },
  ]);
  const reordered = buildCatalogVariantOptions('Home decor', [
    { key: 'color', values: ['নীল', 'CAFÉ'] }, { key: 'size', values: ['large', 'small'] },
  ]);
  assert.equal(original.length, 4);
  assert.equal(new Set(original.map(row => row.key)).size, 4);
  assert.deepEqual(original[0].options, { size: 'Small', color: 'Café' });
  assert.deepEqual(original.map(row => row.key).sort(), reordered.map(row => row.key).sort());
  assert.deepEqual(buildCatalogVariantOptions('Books and stationery', [{ key: 'packQuantity', values: [2, 5] }])
    .map(row => row.options), [{ packQuantity: 2 }, { packQuantity: 5 }]);
});

test('typed wallet slots allow zero and reject an option from another product type', () => {
  const { buildCatalogVariantOptions } = require('../utils/catalogVariantOptions');
  const category = 'Handmade and local goods';
  assert.deepEqual(buildCatalogVariantOptions(category, [{ key: 'cardSlots', values: [0, 7] }], 'wallet-v1').map(row => row.options), [{ cardSlots: 0 }, { cardSlots: 7 }]);
  assert.throws(() => buildCatalogVariantOptions(category, [{ key: 'binding', values: ['Hardback'] }], 'wallet-v1'), /distinct variant options/);
  assert.throws(() => buildCatalogVariantOptions(category, [{ key: 'cardSlots', values: [41] }], 'wallet-v1'), /from 0 to 40/);
});

test('seller option names are validated without changing variant identity', () => {
  const category = 'Handmade and local goods';
  const key = 'custom_' + 'a'.repeat(32);
  const axis = { key, label: ' Paper   texture ', values: ['Smooth'] };
  const original = buildCatalogVariantOptions(category, [axis], 'wallet-v1');
  assert.deepEqual(original, buildCatalogVariantOptions(category, [{ ...axis, label: 'Surface' }], 'wallet-v1'));
  assert.deepEqual(original[0].options, { [key]: 'Smooth' });
  assert.throws(() => buildCatalogVariantOptions(category, [{ ...axis, label: 'OUTER MATERIAL' }], 'wallet-v1'), /differs/);
  assert.throws(() => buildCatalogVariantOptions(category, [axis, { ...axis, key: 'custom_' + 'b'.repeat(32), label: 'paper texture' }], 'wallet-v1'), /differs/);
  assert.throws(() => buildCatalogVariantOptions('Electronics', [axis]), /primary category/);
});

test('variant option rules reject invalid combinations before expanding the matrix', () => {
  const sizes = { key: 'size', values: Array.from({ length: 6 }, (_, index) => String(index)) };
  const colors = count => ({ key: 'color', values: Array.from({ length: count }, (_, index) => String(index)) });
  assert.equal(buildCatalogVariantOptions('Handmade and local goods', [sizes, colors(4)]).length, 24);
  for (const [category, axes] of [
    ['Home decor', null], ['Home decor', [sizes, sizes]], ['Home decor', [sizes, colors(5)]],
    ['Home decor', [{ key: 'color', values: ['Red', ' red '] }]],
    ['Home decor', [{ key: 'size', values: ['x'.repeat(49)] }]],
    ['Home decor', [{ key: 'color', values: ['red\n'] }]],
    ['Books and stationery', [{ key: 'packQuantity', values: [0] }]],
    ['Books and stationery', [{ key: 'packQuantity', values: ['2'] }]],
    ['Other', [sizes]],
  ]) {
    assert.throws(() => buildCatalogVariantOptions(category, axes), { statusCode: 400 });
  }
});

const uri = process.env.CATALOG_REHEARSAL_MONGODB_URI;
test('SKU audit separates sellers, mapped copies and detached offers', () => {
  const seller = new mongoose.Types.ObjectId();
  const otherSeller = new mongoose.Types.ObjectId();
  const result = summarizeSellerSkus({
    products: [
      { _id: 'legacy-copy', sellerId: seller, physical: { sku: ' Café ' } },
      { _id: 'variant-parent', sellerId: seller, physical: { sku: 'BOX' }, variantListings: [{ sku: 'BOX' }, {}] },
      { _id: 'other-seller', sellerId: otherSeller, physical: { sku: 'CAFÉ' } },
    ],
    offers: [
      { _id: 'mapped', sellerId: seller, sellerSku: 'CAFE\u0301' },
      { _id: 'detached', sellerId: seller, sellerSku: 'box' },
    ],
    links: [{ _id: 'legacy-copy', offerId: 'mapped' }], drafts: [],
  });
  assert.equal(result.matchingCopies, 1);
  assert.equal(result.legacyVariantParentsWithSku, 1);
  assert.equal(result.missingSku, 1);
  assert.equal(result.duplicateGroups, 1);
  assert.equal(result.duplicateGroupsRequiringDetachedOffer, 1);
});
const setupCli = (setupUri) => execFileSync(process.execPath, [path.join(__dirname, 'provisionCatalogStorage.js')], {
  encoding: 'utf8', env: { ...process.env, CATALOG_PILOT_SETUP_MONGODB_URI: setupUri },
});
test('catalog rehearsal preserves legacy references and commits or rolls back as a unit', {
  skip: !uri && 'requires a dedicated empty loopback MongoDB replica set',
}, async (t) => {
  assert.ok(isCatalogRehearsalUri(uri));
  await mongoose.connect(uri, connectOptions);
  t.after(() => mongoose.disconnect());
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(topology.setName && topology.isWritablePrimary);
  assert.equal((await mongoose.connection.db.listCollections().toArray()).length, 0, 'use an empty fixture database');
  const setupUri = process.env.CATALOG_PILOT_SETUP_MONGODB_URI || uri;
  assert.ok(isCatalogRehearsalUri(setupUri) && new URL(setupUri).host === new URL(uri).host);
  const setupResult = setupCli(setupUri).trim();
  assert.equal(setupResult, 'Catalog storage is ready (9 collections).');
  assert.equal(setupCli(setupUri).trim(), setupResult);
  t.diagnostic(setupResult);

  const created = await callSellerHandler(createProduct, {
    body: { ...fixture, searchKeywords: JSON.stringify(fixture.searchKeywords) },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.product.slug, fixture.slug);
  const published = await Product.findById(created.body.product._id);
  const sellerDetail = await callSellerHandler(getSellerProductById, { params: { id: published.id } });
  assert.equal(sellerDetail.statusCode, 200);
  assert.deepEqual(sellerDetail.body.product.searchKeywords, fixture.searchKeywords);
  const draft = await Product.create({
    ...fixture, sellerId: new mongoose.Types.ObjectId(), slug: 'draft-bananas', status: 'draft',
  });
  const held = await Product.create({ ...fixture, slug: 'held-bananas' });
  const unsupported = await Product.create({ ...fixture, slug: 'ambiguous-bananas', category: ['Fruit', 'Grocery'] });
  const buyerId = new mongoose.Types.ObjectId();
  const cartId = (await Cart.create({ userId: buyerId, items: [{ productId: published._id, qty: 1 }] }))._id;
  const { insertedId: orderId } = await Order.collection.insertOne({
    buyerId, items: [{ productId: published._id, qty: 1, sellerId: fixture.sellerId }],
  });
  const original = await Product.findById(published._id).select('+searchKeywords').lean();

  const runCli = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.join(__dirname, 'rehearseCatalogFoundation.js'), ...args,
  ], { encoding: 'utf8' }));
  const firstPage = runCli('--limit', '1', '--show-qc-candidates');
  assert.deepEqual(firstPage.counts, { eligible: 1 });
  assert.equal(firstPage.mode, 'read-only');
  assert.equal(firstPage.nextAfter, String(published._id));
  assert.deepEqual(firstPage.publicationCounts, { qc_assessment_required: 1 });
  const after = runCli('--after', firstPage.nextAfter, '--show-qc-candidates');
  assert.deepEqual(after.counts, { eligible: 2, category_mapping_required: 1 });
  assert.deepEqual(after.qcCandidates.map(item => item.legacyId), [held.id]);
  const counts = () => Promise.all([CatalogProduct, CatalogVariant, CatalogOffer, LegacyCatalogLink, CatalogListing]
    .map(model => model.countDocuments()));
  assert.deepEqual(await counts(), [0, 0, 0, 0, 0]);

  const clear = { ...firstPage.qcCandidates[0], ...assessmentRef, outcome: 'clear', policyVersion: POLICY_VERSION };
  const failedInsert = t.mock.method(CatalogListing.collection, 'insertOne', async () => {
    throw new Error('fixture failure after mapping writes');
  });
  await assert.rejects(rehearseLegacyProduct(published._id, clear), /fixture failure/);
  failedInsert.mock.restore();
  assert.deepEqual(await counts(), [0, 0, 0, 0, 0]);
  assert.equal(await CatalogQcDecision.countDocuments(), 0);

  const concurrent = await Promise.all([rehearseLegacyProduct(published._id, clear), rehearseLegacyProduct(published._id, clear)]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), ['already_imported', 'imported']);
  assert.deepEqual(concurrent.map(result => result.publication).sort(), ['already_listed', 'listed']);
  assert.deepEqual(await counts(), [1, 1, 1, 1, 1]);
  const link = await LegacyCatalogLink.findById(published._id).lean();
  const [product, variant, offer, listing] = await Promise.all([
    CatalogProduct.findById(link.productId).lean(),
    CatalogVariant.findById(link.variantId).lean(),
    CatalogOffer.findById(link.offerId).lean(),
    CatalogListing.findOne({ offerId: link.offerId }).select('+searchKeywords').lean(),
  ]);
  for (const [document, prefix] of [[product, 'LKP'], [variant, 'LKV'], [offer, 'LKO'], [listing, 'LKL']]) {
    assert.match(document._id, /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const [, first, second, check] = document.publicId.split('-');
    const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    assert.match(document.publicId, new RegExp(`^${prefix}-[${digits}]{8}-[${digits}]{5}-[0-9]{2}$`));
    assert.equal(Number(check), [...first + second].reduce((sum, char) => (sum * 32 + digits.indexOf(char)) % 97, 0));
  }
  assert.equal(variant.productId, product._id);
  assert.equal(offer.variantId, variant._id);
  assert.equal(offer.sellingPricePaise, 12999);
  assert.equal(offer.mrpPaise, 15000);
  assert.equal(offer.stock, 17);
  assert.equal(String(offer.sellerId), String(fixture.sellerId));

  assert.equal(listing.slug, fixture.slug);
  assert.deepEqual(listing.searchKeywords, fixture.searchKeywords);
  assert.equal(listing.approval.source, 'legacy_active');
  assert.equal(listing.approval.policyVersion, clear.policyVersion);
  assert.equal((await CatalogListing.findById(listing._id).lean()).searchKeywords, undefined);

  const assessmentDir = mkdtempSync(path.join(tmpdir(), 'lekhon-qc-fixture-'));
  const assessmentFile = path.join(assessmentDir, 'qc.json');
  t.after(() => { unlinkSync(assessmentFile); rmdirSync(assessmentDir); });
  writeFileSync(assessmentFile, JSON.stringify({
    policyVersion: clear.policyVersion,
    assessments: [clear, { ...after.qcCandidates[0], ...assessmentRef, outcome: 'required' }],
  }));
  const migrated = runCli('--execute', '--qc-assessments', assessmentFile);
  assert.deepEqual(migrated.counts, { already_imported: 1, imported: 2, category_mapping_required: 1 });
  assert.deepEqual(migrated.publicationCounts, { already_listed: 1, draft: 1, mandatory_qc_required: 1, mapping_blocked: 1 });
  assert.deepEqual(await counts(), [3, 3, 3, 3, 1]);
  assert.equal((await CatalogListing.findOne({ offerId: link.offerId })).publicId, listing.publicId);
  await assert.rejects(rehearseLegacyProduct(published._id, { ...clear, outcome: 'required' }), /different details/);
  const hold = { ...clear, assessmentId: 'fixture-assessment-2', outcome: 'required' };
  assert.equal((await rehearseLegacyProduct(published._id, hold)).publication, 'mandatory_qc_required');
  assert.equal((await rehearseLegacyProduct(published._id, clear)).publication, 'qc_assessment_superseded');
  assert.equal((await CatalogListing.findOne({ offerId: link.offerId })).publicId, listing.publicId);
  const legacyEvents = await CatalogQcDecision.find({ scope: 'legacy', subjectId: published._id }).sort({ _id: 1 }).lean();
  assert.deepEqual(legacyEvents.map(event => event.outcome), ['approved', 'required']);
  assert.equal(String(listing.approval.decisionId), String(legacyEvents[0]._id));
  assert.notEqual((await LegacyCatalogLink.findById(draft._id)).productId, product._id);
  assert.equal(await LegacyCatalogLink.findById(unsupported._id), null);
  assert.deepEqual(await Product.findById(published._id).select('+searchKeywords').lean(), original);
  assert.equal(String((await Cart.findById(cartId)).items[0].productId), String(published._id));
  assert.equal(String((await Order.findById(orderId)).items[0].productId), String(published._id));

  await Product.updateOne({ _id: published._id }, { $set: { 'physical.stock': 18 } });
  assert.equal((await rehearseLegacyProduct(published._id)).status, 'source_changed');
  assert.equal((await CatalogOffer.findById(offer._id)).stock, 17);
  assert.equal((await LegacyCatalogLink.findById(published._id)).offerId, offer._id);
});

test('seller and admin HTTP routes save, review and publish one physical listing', {
  skip: !uri && 'requires a dedicated empty loopback MongoDB replica set',
}, async (t) => {
  assert.ok(isCatalogRehearsalUri(uri));
  await mongoose.connect(uri, connectOptions);
  t.after(() => mongoose.disconnect());
  const pilotEnv = {
    CATALOG_PHYSICAL_PILOT_ENABLED: 'false', NODE_ENV: 'test', JWT_SECRET: 'disposable-local-catalog-pilot-fixture-signing-key',
    MEDIA_UPLOAD_RATE_LIMIT_MAX: '200', CATALOG_TEST_LEGACY_DRAFTS: 'true',
  };
  const previousEnv = Object.fromEntries(Object.keys(pilotEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, pilotEnv);
  t.after(() => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const [seller, otherSeller, admin, nextAdmin, formerPilotSeller] = [true, true, false, false, true].map(isSeller => ({
    _id: new mongoose.Types.ObjectId(), role: isSeller ? 'user' : 'admin', isSeller, isActive: true, isVerified: true, isGuest: false, authVersion: 0,
  }));
  await User.collection.insertMany([seller, otherSeller, admin, nextAdmin, formerPilotSeller]);
  const { createDraft, submitDraft } = require('../services/catalogDraftService');
  const earlierApprovals = [];
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
    const policyVersion = `physical-qc-v${version}`;
    const usesRegistry = version >= 6;
    const origin = policyVersion === POLICY_VERSION ? undefined : { countryCode: 'IN', importedStock: false };
    const delivery = ![POLICY_VERSION, 'physical-qc-v2'].includes(policyVersion) ? { dispatchCountryCode: 'IN', scope: 'domestic_only' } : undefined;
    const packageContents = version >= 4 ? { kind: 'single', components: [] } : undefined;
    const earlierDraft = await createDraft(formerPilotSeller._id, {
      clientRequestId: `former-pilot-approval-${policyVersion}`, title: 'Earlier paper ornament', category: 'Handmade and local goods',
      description: 'This older synthetic approval predates the package contents declaration.',
      sellingPricePaise: 100, sellerSku: 'FORMER', stock: 1, origin, delivery, packageContents,
      ...(version === 13 && { categoryAttributes: { material: 'Paper' } }),
    });
    const submitted = await submitDraft(formerPilotSeller._id, earlierDraft.id, { revision: earlierDraft.revision });
    const requestBody = {
      outcome: 'approved', revision: submitted.revision, compliance: 'not_applicable',
      sellerEvidence: 'former-seller', qualityEvidence: 'former-quality', complianceEvidence: 'former-compliance',
      ...(origin && { originEvidence: 'former-origin' }),
      ...(delivery && { deliveryEvidence: 'former-delivery' }),
      ...(packageContents && { contentsEvidence: 'former-contents' }),
    };
    if (usesRegistry) {
      for (const field of Object.keys(EVIDENCE_FIELDS)) requestBody[field] = String(new mongoose.Types.ObjectId());
    }
    const checks = [
      { check: 'seller_store', outcome: 'passed', evidenceRef: requestBody.sellerEvidence },
      { check: 'listing_accuracy', outcome: 'passed', evidenceRef: requestBody.qualityEvidence },
      { check: 'product_identity', outcome: 'not_applicable', evidenceRef: 'new_catalog_product' },
      { check: 'category_compliance', outcome: 'not_applicable', evidenceRef: requestBody.complianceEvidence },
    ];
    const draft = await models.CatalogDraft.findById(earlierDraft.id);
    let photoIds;
    if (version >= 5) {
      const photo = await models.CatalogPhoto.create({
        draftId: draft.id, sellerId: formerPilotSeller._id, uploadKey: 'former-fixture-photo',
        bytes: pngPhoto, mimeType: 'image/png', byteSize: pngPhoto.length, sha256: createHash('sha256').update(pngPhoto).digest('hex'),
      });
      photoIds = [photo._id];
      draft.photoIds = photoIds;
    }
    const actorRef = String(admin._id);
    const assessment = {
      checks,
      ...(origin && { originEvidence: requestBody.originEvidence }),
      ...(delivery && { deliveryEvidence: requestBody.deliveryEvidence }),
      ...(packageContents && { contentsEvidence: requestBody.contentsEvidence }),
    };
    const fingerprint = createHash('sha256').update(JSON.stringify([
      earlierDraft.id, submitted.revision, policyVersion, actorRef, requestBody.outcome, assessment,
    ])).digest('hex');
    const linkedEvidence = usesRegistry ? Object.entries(EVIDENCE_FIELDS).map(([field, kind]) => ({
      kind, referenceId: requestBody[field], sourceSystem: 'synthetic_fixture', sourceRecordId: `former-${kind}`, sourceVersion: 'r1',
    })) : undefined;
    if (version >= 7) {
      const quality = linkedEvidence.find(record => record.kind === 'listing_accuracy');
      const snapshotFields = { ...submitted, photoIds, returnWindowDays: version >= 12 ? 7 : undefined };
      quality.listingAccuracy = listingAccuracySnapshot(snapshotFields);
      quality.sourceVersion = createHash('sha256').update(JSON.stringify([draft.id, submitted.revision, quality.listingAccuracy])).digest('hex');
    }
    if (version >= 8) {
      const categoryEvidence = linkedEvidence.find(record => record.kind === 'category_compliance');
      categoryEvidence.categoryCompliance = {
        listingVersion: linkedEvidence.find(record => record.kind === 'listing_accuracy').sourceVersion,
        checks: [{
          category: submitted.category, ruleId: fixtureRuleFor(submitted.category), ruleVersion: FIXTURE_RULE_VERSION,
          outcome: 'not_applicable', rationale: 'The former review found the synthetic rule inapplicable.',
        }],
      };
      categoryEvidence.sourceVersion = categoryComplianceVersion(categoryEvidence.categoryCompliance);
    }
    if (version >= 9) {
      linkedEvidence.find(record => record.kind === 'origin').originVerification = {
        listingVersion: linkedEvidence.find(record => record.kind === 'listing_accuracy').sourceVersion,
        sourceType: 'batch_record', ...origin, verifiedAt: new Date('2025-01-01'),
      };
    }
    if (version >= 10) {
      linkedEvidence.find(record => record.kind === 'delivery').deliveryVerification = {
        listingVersion: linkedEvidence.find(record => record.kind === 'listing_accuracy').sourceVersion,
        sourceType: 'fulfillment_config', dispatchCountryCode: 'IN', destinationCountries: ['IN'], verifiedAt: new Date('2025-01-01'),
      };
    }
    if (version >= 11) {
      linkedEvidence.find(record => record.kind === 'package_contents').contentsVerification = {
        listingVersion: linkedEvidence.find(record => record.kind === 'listing_accuracy').sourceVersion,
        sourceType: 'pack_specification', packageContents, verifiedAt: new Date('2025-01-01'),
      };
    }
    const decision = await CatalogQcDecision.create({
      eventKey: `draft:${draft.id}:${submitted.revision}`, scope: 'draft', subjectId: draft._id,
      revision: submitted.revision, outcome: 'approved', policyVersion, actorRef, fingerprint, origin, delivery, packageContents, photoIds, linkedEvidence, ...assessment,
    });
    const listing = await CatalogListing.create({
      ...newIdentity('LKL'), offerId: draft.offerId, version: 1, slug: draft.slug, origin, delivery, packageContents, photoIds,
      approval: { source: 'pilot_qc', policyVersion, fingerprint, decisionId: decision._id },
    });
    draft.status = 'approved';
    draft.listingId = listing._id;
    draft.lastDecisionId = decision._id;
    await draft.save();
    earlierApprovals.push({ draft, requestBody, listing, policyVersion });
  }
  const runtimeUri = process.env.CATALOG_PILOT_RUNTIME_MONGODB_URI;
  if (runtimeUri) {
    assert.ok(isCatalogRehearsalUri(runtimeUri) && new URL(runtimeUri).host === new URL(uri).host);
    await mongoose.disconnect();
    await mongoose.connect(runtimeUri, connectOptions);
  }
  const fixtureWriter = new mongoose.mongo.MongoClient(uri);
  await fixtureWriter.connect();
  t.after(() => fixtureWriter.close());
  const registry = fixtureWriter.db().collection(models.CatalogEvidenceReference.collection.name);
  const checkedAt = new Date('2025-01-03T00:00:00Z');
  const fixtureOriginSource = draft => ({
    status: 'verified', sourceType: 'batch_record', countryCode: 'IN', importedStock: false, verifiedAt: checkedAt,
    listingVersion: listingAccuracyVersion(draft.id, draft.revision, draft),
    sourceRecordId: `fixture-origin-${draft.id}`, sourceVersion: `r${draft.revision}`,
  });
  const fixtureDeliverySource = draft => ({
    status: 'verified', sourceType: 'fulfillment_config', dispatchCountryCode: 'IN', destinationCountries: ['IN'], verifiedAt: checkedAt,
    listingVersion: listingAccuracyVersion(draft.id, draft.revision, draft),
    sourceRecordId: `fixture-delivery-${draft.id}`, sourceVersion: `r${draft.revision}`,
  });
  const fixtureContentsSource = draft => ({
    status: 'verified', packageContents: draft.packageContents, verifiedAt: checkedAt,
    listingVersion: listingAccuracyVersion(draft.id, draft.revision, draft),
    sourceRecordId: `fixture-package_contents-${draft.id}`, sourceVersion: `r${draft.revision}`,
    ...(draft.packageContents?.kind === 'single' && draft.photoIds.length
      ? { sourceType: 'pack_photos', photoIds: draft.photoIds.slice(0, 1) }
      : { sourceType: 'pack_specification' }),
  });
  const sellerSources = new Map([seller, otherSeller].map(({ _id: sellerId }) => {
    const application = {
      _id: new mongoose.Types.ObjectId(), userId: sellerId, status: 'approved', attemptNumber: 1,
      reviewedAt: new Date('2025-01-01T00:00:00Z'), legalName: 'Synthetic private name', phone: 'Synthetic private phone',
    };
    const store = { _id: new mongoose.Types.ObjectId(), sellerId, status: 'verified', version: 'store-v1', name: 'Synthetic private profile' };
    const payout = { _id: new mongoose.Types.ObjectId(), sellerId, status: 'verified', version: 'payout-v1', account: 'Synthetic private payout' };
    return [String(sellerId), { application, store, payout }];
  }));
  const eligibilityInputsFor = async (draftId) => {
    const draft = await models.CatalogDraft.findById(draftId).lean();
    const variantOffers = draft.variantOfferIds?.length
      ? await CatalogOffer.find({ _id: { $in: draft.variantOfferIds } }).select('sellerId').lean() : undefined;
    const offer = variantOffers ? undefined : await CatalogOffer.findById(draft.offerId).select('sellerId').lean();
    const account = await fixtureWriter.db().collection(User.collection.name).findOne({ _id: draft.sellerId }, {
      projection: { isSeller: 1, isActive: 1, isVerified: 1, isGuest: 1, suspendedUntil: 1 },
    });
    return { draft, offer, variantOffers, account, checkedAt, ...sellerSources.get(String(draft.sellerId)) };
  };
  const credentialExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const fixtureComplianceChecks = (draft, outcome) => complianceTargets(draft).map(({ category, variantKey }, index) => ({
    category, ...(variantKey !== undefined && { variantKey }), ruleId: fixtureRuleFor(category), ruleVersion: FIXTURE_RULE_VERSION, outcome,
    ...(outcome === 'passed' ? { evidenceRef: `fixture-credential-${draft.id}-${index}`, validUntil: credentialExpiry } :
      { rationale: 'The reviewer marked this synthetic rule inapplicable for the submitted item.' }),
  }));
  const approvalFor = async (draft, compliance = 'not_applicable', overrides = {}) => {
    const fields = {};
    const draftId = new mongoose.Types.ObjectId(draft.id);
    const inputs = await eligibilityInputsFor(draftId);
    const eligibility = inputs.draft.revision === draft.revision && await registerSellerEligibilityFixture(registry, { ...inputs, ...overrides });
    if (eligibility) fields.sellerEvidence = String(eligibility._id);
    if (inputs.draft.status === 'submitted') {
      const review = await request('GET', `/reviews/${draft.id}`, admin);
      assert.equal(review.status, 200);
      if (review.draft.revision === draft.revision) {
        const quality = await registerListingAccuracyFixture(registry, review.draft);
        if (quality) fields.qualityEvidence = String(quality._id);
        const complianceRef = await registerCategoryComplianceFixture(registry, review.draft, fixtureComplianceChecks(review.draft, compliance));
        if (complianceRef) fields.complianceEvidence = String(complianceRef._id);
        const originRef = await registerOriginFixture(registry, review.draft, fixtureOriginSource(review.draft));
        if (originRef) fields.originEvidence = String(originRef._id);
        const deliveryRef = await registerDeliveryFixture(registry, review.draft, fixtureDeliverySource(review.draft));
        if (deliveryRef) fields.deliveryEvidence = String(deliveryRef._id);
        const contentsRef = await registerContentsFixture(registry, review.draft, fixtureContentsSource(review.draft));
        if (contentsRef) fields.contentsEvidence = String(contentsRef._id);
      }
    }
    return { outcome: 'approved', revision: draft.revision, compliance, ...fields };
  };
  const accessToken = (user) => jwt.sign({ id: String(user._id), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json()).use('/catalog-pilot', require('../routes/catalogPilotRoutes'));
  app.use((error, req, res, next) => res.status(500).json({ success: false, message: 'Test server error' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const send = (method, route, actor, body) => {
    const multipart = body instanceof FormData;
    return fetch(`http://127.0.0.1:${server.address().port}/catalog-pilot${route}`, {
      method,
      signal: AbortSignal.timeout(10000),
      headers: { ...(!multipart && { 'Content-Type': 'application/json' }), ...(actor && { Authorization: `Bearer ${accessToken(actor)}` }) },
      ...(body !== undefined && { body: multipart ? body : JSON.stringify(body) }),
    });
  };
  const request = async (...args) => {
    const response = await send(...args);
    return { status: response.status, ...await response.json() };
  };
  const upload = (draft, actor, uploadKey, bytes = pngPhoto, mimeType = 'image/png', alt) => {
    const form = new FormData();
    form.append('revision', String(draft.revision));
    form.append('uploadKey', uploadKey);
    if (alt) form.append('alt', alt);
    form.append('photo', new Blob([bytes], { type: mimeType }), 'fixture-photo');
    return request('POST', `/drafts/${draft.id}/photos`, actor, form);
  };
  const attachFixturePhoto = async (draft, actor, data) => {
    const staged = await upload(draft, actor, 'default-fixture-photo');
    assert.equal(staged.status, 200, JSON.stringify(staged));
    const saved = await request('PUT', `/drafts/${draft.id}`, actor, { ...data, revision: draft.revision, photoIds: [staged.photo.id] });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    return saved.draft;
  };
  const input = {
    clientRequestId: 'catalog-pilot-fixture-001',
    title: 'Handmade banana-shaped bookmark',
    description: 'A banana-shaped bookmark made of folded yellow card.',
    category: 'Handmade and local goods',
    sellingPricePaise: 12999, mrpPaise: 14999, stock: 17, sellerSku: 'BOOKMARK-001',
    origin: { countryCode: ' in ', importedStock: false },
    delivery: { dispatchCountryCode: ' in ', scope: 'domestic_only' },
    packageContents: { kind: 'single', components: [] },
    searchKeywords: ['বুকমার্ক', 'बुकमार्क', ' বুকমার্ক '],
  };
  assert.equal((await request('POST', '/drafts', seller, input)).status, 404);
  assert.equal((await request('GET', '/availability', seller)).status, 404);
  process.env.CATALOG_PHYSICAL_PILOT_ENABLED = 'true';
  process.env.NODE_ENV = 'production';
  assert.equal((await request('GET', '/availability', seller)).status, 404);
  assert.equal((await request('POST', '/drafts', seller, input)).status, 404);
  assert.equal((await request('POST', `/reviews/${earlierApprovals[0].draft.id}`, admin, earlierApprovals[0].requestBody)).status, 404);
  assert.equal((await request('GET', `/reviews/${earlierApprovals.at(-1).draft.id}/approved-preview`, admin)).status, 404);
  process.env.NODE_ENV = 'test';
  const db = mongoose.connection.db;
  const collection = db.collection.bind(db);
  const missingUniqueIndex = t.mock.method(db, 'collection', name => name === CatalogQcDecision.collection.name ? {
    listIndexes: () => ({ toArray: async () => [{ key: { _id: 1 } }, { key: { eventKey: 1 } }] }),
  } : collection(name));
  assert.equal((await request('POST', '/drafts', seller, input)).status, 503);
  missingUniqueIndex.mock.restore();
  assert.equal((await request('GET', '/availability', seller)).status, 200);
  assert.equal((await request('POST', '/drafts', null, input)).status, 401);
  for (const origin of [{ countryCode: 'India' }, { countryCode: 'ın' }, { importedStock: 'false' }]) {
    assert.equal((await request('POST', '/drafts', seller, { ...input, origin })).status, 400);
  }
  for (const { draft, requestBody, listing, policyVersion } of earlierApprovals) {
    const replay = await request('POST', `/reviews/${draft.id}`, admin, requestBody);
    assert.equal(replay.status, 200, JSON.stringify(replay));
    assert.equal(replay.draft.llid, listing.publicId);
    assert.deepEqual(replay.draft.photoIds, (listing.photoIds || []).map(String));
    const decisions = await CatalogQcDecision.find({ subjectId: draft._id }).lean();
    assert.deepEqual(decisions.map(decision => decision.policyVersion), [policyVersion]);
    const preview = await request('GET', `/reviews/${draft.id}/approved-preview`, admin);
    const reviewed = decisions[0].linkedEvidence?.some(record => record.listingAccuracy);
    assert.equal(preview.status, reviewed ? 200 : 404);
    if (reviewed) {
      assert.equal(preview.preview.revision, requestBody.revision);
      assert.equal(preview.preview.returnWindowDays, ['physical-qc-v12', 'physical-qc-v13'].includes(policyVersion) ? 7 : undefined);
      assert.deepEqual(preview.preview.specifications, policyVersion === 'physical-qc-v13'
        ? [{ key: 'material', label: 'Material', value: 'Paper' }] : undefined);
    }
  }
  for (const delivery of [[], { dispatchCountryCode: 'India' }, { dispatchCountryCode: 'ın' }, { scope: 'worldwide' }]) {
    assert.equal((await request('POST', '/drafts', seller, { ...input, delivery })).status, 400);
  }
  const created = await request('POST', '/drafts', seller, input);
  assert.equal(created.status, 200, JSON.stringify(created));
  const initial = created.draft;
  assert.equal(initial.status, 'draft');
  assert.equal(initial.llid, null);
  const defaultVariant = await CatalogVariant.findOne({ publicId: initial.lvid }).lean();
  assert.equal(defaultVariant.key, 'default');
  assert.equal((await CatalogOffer.findOne({ publicId: initial.loid }).lean()).variantId, defaultVariant._id);
  assert.equal(initial.returnWindowDays, 7);
  assert.deepEqual(initial.origin, { countryCode: 'IN', importedStock: false });
  assert.deepEqual(initial.delivery, { dispatchCountryCode: 'IN', scope: 'domestic_only' });
  assert.deepEqual(initial.packageContents, input.packageContents);
  assert.deepEqual(initial.searchKeywords, ['বুকমার্ক', 'बुकमार्क']);
  assert.equal((await request('POST', '/drafts', seller, input)).draft.id, initial.id);
  assert.equal((await request('POST', '/drafts', seller, { ...input, returnWindowDays: 7 })).draft.id, initial.id);
  assert.equal((await request('POST', '/drafts', seller, { ...input, returnWindowDays: 14 })).status, 409);
  for (const returnWindowDays of [6, 7.5, '14', null]) {
    assert.equal((await request('POST', '/drafts', seller, { ...input, returnWindowDays })).status, 400);
  }
  assert.equal((await request('POST', '/drafts', seller, { ...input, stock: 18 })).status, 409);
  assert.equal((await request('POST', '/drafts', seller, { ...input, origin: { countryCode: 'IN', importedStock: true } })).status, 409);
  assert.equal((await request('POST', '/drafts', seller, { ...input, delivery: { ...input.delivery, scope: 'includes_cross_border' } })).status, 409);

  const draftRoute = `/drafts/${initial.id}`;
  const reviewRoute = `/reviews/${initial.id}`;
  assert.deepEqual((await request('GET', '/drafts', seller)).page.items, [{
    id: initial.id, title: input.title, status: 'draft',
  }]);
  const sellerPage = (await request('GET', '/drafts', seller)).page;
  assert.deepEqual(sellerPage.rolloutCategories, ROLLOUT_CATEGORIES);
  assert.deepEqual(Object.keys(sellerPage.variantOptions.categories), ROLLOUT_CATEGORIES.map(category => category.toLowerCase()));
  assert.deepEqual(sellerPage.variantOptions.categories['books and stationery'].map(({ key }) => key), ['packQuantity']);
  assert.equal(sellerPage.variantOptions.maxCombinations, 24);
  assert.equal((await request('GET', '/drafts', seller)).page.minimumReturnWindowDays, 7);
  assert.deepEqual((await request('GET', '/drafts', otherSeller)).page.items, []);
  assert.equal((await request('GET', '/reviews', seller)).status, 403);
  assert.deepEqual((await request('GET', '/reviews', admin)).page.items, []);
  assert.equal((await request('GET', draftRoute, otherSeller)).status, 404);
  assert.equal((await request('GET', reviewRoute, seller)).status, 403);
  assert.equal((await upload(initial, otherSeller, 'not-owner-fixture')).status, 404);
  assert.equal((await upload(initial, seller, 'wrong-mime-fixture', pngPhoto, 'image/jpeg')).status, 400);
  assert.equal((await upload(initial, seller, 'truncated-fixture', pngPhoto.subarray(0, -12))).status, 400);
  assert.equal((await upload(initial, seller, 'oversize-fixture-1', Buffer.alloc(4 * 1024 * 1024 + 1))).status, 400);
  const uploadKey = 'main-photo-fixture';
  const retries = await Promise.all([upload(initial, seller, uploadKey), upload(initial, seller, uploadKey)]);
  assert.ok(retries.every(result => result.status === 200), JSON.stringify(retries));
  const firstPhoto = retries[0].photo.id;
  assert.equal(retries[1].photo.id, firstPhoto);
  assert.equal(await models.CatalogPhoto.countDocuments({ draftId: initial.id }), 1);
  assert.equal((await upload(initial, seller, uploadKey, webpPhoto, 'image/webp')).status, 409);
  const mockInsert = t.mock.method(models.CatalogPhoto.collection, 'insertOne', async () => { throw new Error('Fixture photo storage unavailable'); });
  assert.equal((await upload(initial, seller, 'second-photo-fixture', webpPhoto, 'image/webp')).status, 500);
  mockInsert.mock.restore();
  assert.deepEqual((await request('GET', draftRoute, seller)).draft.photoIds, []);
  const second = await upload(initial, seller, 'second-photo-fixture', webpPhoto, 'image/webp');
  assert.equal(second.status, 200, JSON.stringify(second));
  const secondPhoto = second.photo.id;
  const stagedReplacement = await upload(initial, seller, 'fixture-jpeg-replacement', jpegPhoto, 'image/jpeg');
  assert.equal(stagedReplacement.status, 200, JSON.stringify(stagedReplacement));
  const replacementPhoto = stagedReplacement.photo.id;
  const gallery = [firstPhoto, secondPhoto];
  const bookInput = { ...input, category: 'Books and stationery', clientRequestId: 'other-photo-draft' };
  for (const categoryAttributes of [[], null, { material: 'Paper' }, { pageCount: '128' }, { pageCount: 0 },
    { pageCount: 100001 }, { author: 'a'.repeat(121) }, { author: 'Example\nName' }, JSON.parse('{"__proto__":"Paper"}')]) {
    assert.equal((await request('POST', '/drafts', otherSeller, { ...bookInput, categoryAttributes })).status, 400);
  }
  assert.equal((await request('POST', '/drafts', otherSeller, {
    ...bookInput, category: 'Other', categoryAttributes: { author: 'Example author' },
  })).status, 400);
  const book = (await request('POST', '/drafts', otherSeller, {
    ...bookInput, categoryAttributes: { author: '  Example author  ', pageCount: 128 },
  })).draft;
  assert.deepEqual(book.categoryAttributes, { author: 'Example author', pageCount: 128 });
  assert.equal((await request('POST', '/drafts', otherSeller, {
    ...bookInput, categoryAttributes: { pageCount: 128, author: 'Example author' },
  })).draft.id, book.id);
  const bookEdited = (await request('PUT', `/drafts/${book.id}`, otherSeller, {
    ...bookInput, category: 'books and stationery', revision: book.revision,
  })).draft;
  assert.deepEqual(bookEdited.categoryAttributes, book.categoryAttributes);
  const otherDraft = (await request('PUT', `/drafts/${book.id}`, otherSeller, {
    ...input, revision: bookEdited.revision,
  })).draft;
  assert.equal(otherDraft.categoryAttributes, undefined);
  assert.equal((await request('PUT', `/drafts/${otherDraft.id}`, otherSeller, { ...input, revision: otherDraft.revision, photoIds: [firstPhoto] })).status, 409);
  assert.equal((await request('GET', `${draftRoute}/photos/${firstPhoto}`, otherSeller)).status, 404);
  assert.equal((await request('GET', `${reviewRoute}/photos/${firstPhoto}?revision=${initial.revision}`, admin)).status, 404);
  assert.equal((await request('PUT', draftRoute, seller, { ...input, revision: initial.revision, returnWindowDays: 6 })).status, 400);
  const savedGallery = await request('PUT', draftRoute, seller, {
    ...input, revision: initial.revision, photoIds: gallery, returnWindowDays: 14, categoryAttributes: { material: 'Paper' },
  });
  assert.equal(savedGallery.status, 200, JSON.stringify(savedGallery));
  assert.deepEqual(savedGallery.draft.photoIds, gallery);
  assert.equal(savedGallery.draft.returnWindowDays, 14);
  const submit = (draft) => request('POST', `${draftRoute}/submit`, seller, { revision: draft.revision });
  const submitted = (await submit(savedGallery.draft)).draft;
  const approvedPreviewPath = `${reviewRoute}/approved-preview`;
  assert.equal(submitted.status, 'submitted');
  assert.equal((await request('GET', approvedPreviewPath, admin)).status, 404);
  assert.equal((await request('GET', `${approvedPreviewPath}/photos/${firstPhoto}`, admin)).status, 404);
  assert.equal((await request('GET', '/reviews', admin)).page.items[0].id, initial.id);
  assert.equal((await submit(savedGallery.draft)).draft.revision, submitted.revision);
  assert.equal((await request('GET', `${reviewRoute}/photos/${firstPhoto}?revision=${submitted.revision}`, seller)).status, 403);
  const image = await send('GET', `${reviewRoute}/photos/${firstPhoto}?revision=${submitted.revision}`, admin);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), pngPhoto);
  assert.equal((await request('GET', `${reviewRoute}/photos/${firstPhoto}?revision=${savedGallery.draft.revision}`, admin)).status, 409);
  assert.equal((await request('GET', `${reviewRoute}/photos/${replacementPhoto}?revision=${submitted.revision}`, admin)).status, 404);
  assert.equal((await request('PUT', draftRoute, seller, { ...input, revision: submitted.revision })).status, 409);
  assert.equal((await request('POST', reviewRoute, seller, { outcome: 'approved', revision: submitted.revision })).status, 403);
  assert.equal((await request('POST', reviewRoute, admin, { outcome: 'approved', revision: submitted.revision })).status, 400);

  const earlierEvidence = await approvalFor(submitted);
  const firstQualityEvidenceId = new mongoose.Types.ObjectId(earlierEvidence.qualityEvidence);
  const firstQualityEvidence = await registry.findOne({ _id: firstQualityEvidenceId });
  assert.equal(firstQualityEvidence.listingAccuracy.title, input.title);
  assert.deepEqual(firstQualityEvidence.listingAccuracy.photoIds.map(String), gallery);
  assert.ok(earlierEvidence.sellerEvidence);
  const firstSellerEvidenceId = new mongoose.Types.ObjectId(earlierEvidence.sellerEvidence);
  const firstSellerEvidence = await registry.findOne({ _id: firstSellerEvidenceId });
  assert.equal(firstSellerEvidence.sellerEligibility.applicationAttempt, 1);
  const firstEligibility = await eligibilityInputsFor(submitted.id);
  assert.equal(await registerSellerEligibilityFixture(registry, {
    ...firstEligibility, payout: { ...firstEligibility.payout, version: 'payout-v2' },
  }), null);
  const rejected = (await request('POST', reviewRoute, admin, {
    revision: submitted.revision, outcome: 'rejected', reason: 'Clarify the package quantity.',
  })).draft;
  assert.equal((await request('GET', approvedPreviewPath, admin)).status, 404);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.rejectionReason, 'Clarify the package quantity.');
  assert.equal(rejected.llid, null);
  const changes = await Promise.all([18, 19].map(stock => request('PUT', draftRoute, seller, {
    ...input, stock, title: 'Folded banana-shaped bookmark', sellingPricePaise: 11999,
    revision: rejected.revision, searchKeywords: undefined, origin: undefined, delivery: undefined, packageContents: undefined,
    categoryAttributes: { material: 'Recycled paper' },
    photoIds: [secondPhoto, replacementPhoto],
  })));
  assert.deepEqual(changes.map(change => change.status).sort(), [200, 409]);
  const edited = changes.find(result => result.status === 200).draft;
  assert.deepEqual(edited.searchKeywords, initial.searchKeywords);
  assert.deepEqual(edited.origin, initial.origin);
  assert.deepEqual(edited.delivery, initial.delivery);
  assert.deepEqual(edited.packageContents, initial.packageContents);
  assert.equal(edited.loid, initial.loid);
  const ready = (await submit(edited)).draft;
  assert.equal(ready.returnWindowDays, 14);
  assert.equal((await request('GET', `${reviewRoute}/photos/${firstPhoto}?revision=${ready.revision}`, admin)).status, 404);
  assert.deepEqual((await request('GET', reviewRoute, admin)).draft.evidenceOptions, []);
  const provenance = fixtureOriginSource(ready);
  for (const source of [undefined,
    { ...provenance, status: 'pending' },
    { ...provenance, sourceType: 'dispatch_address' },
    { ...provenance, listingVersion: fixtureOriginSource(submitted).listingVersion },
    { ...provenance, countryCode: 'BD' },
    { ...provenance, importedStock: true },
    { ...provenance, importedStock: null },
    { ...provenance, verifiedAt: new Date('2100-01-01') },
  ]) assert.equal(await registerOriginFixture(registry, ready, source), null);
  const fulfillment = fixtureDeliverySource(ready);
  for (const source of [undefined,
    { ...fulfillment, status: 'pending' },
    { ...fulfillment, sourceType: 'order_shipment' },
    { ...fulfillment, listingVersion: fixtureDeliverySource(submitted).listingVersion },
    { ...fulfillment, dispatchCountryCode: 'BD' },
    { ...fulfillment, destinationCountries: ['IN', 'BD'] },
    { ...fulfillment, destinationCountries: [] },
  ]) assert.equal(await registerDeliveryFixture(registry, ready, source), null);
  const packageSource = fixtureContentsSource(ready);
  for (const source of [undefined,
    { ...packageSource, status: 'pending' },
    { ...packageSource, listingVersion: fixtureContentsSource(submitted).listingVersion },
    { ...packageSource, photoIds: [firstPhoto] },
    { ...packageSource, photoIds: [secondPhoto, secondPhoto] },
    { ...packageSource, photoIds: [] },
    { ...packageSource, packageContents: { kind: 'bundle', components: [] } },
  ]) assert.equal(await registerContentsFixture(registry, ready, source), null);
  const incompleteApproval = await approvalFor(ready, 'not_applicable', { payout: undefined });
  assert.equal(incompleteApproval.sellerEvidence, undefined);
  assert.equal((await request('POST', reviewRoute, admin, incompleteApproval)).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...incompleteApproval, sellerEvidence: earlierEvidence.sellerEvidence })).status, 409);
  const eligibility = await eligibilityInputsFor(ready.id);
  Object.assign(eligibility.application, { attemptNumber: 2, reviewedAt: new Date('2025-01-02T00:00:00Z') });
  eligibility.payout.version = 'payout-v2';
  for (const change of [
    { application: undefined },
    { application: { ...eligibility.application, status: 'pending' } },
    { application: { ...eligibility.application, reviewedAt: null } },
    { offer: { ...eligibility.offer, sellerId: otherSeller._id } },
    { account: { ...eligibility.account, isActive: false } },
    { account: { ...eligibility.account, isVerified: false } },
    { account: { ...eligibility.account, isGuest: true } },
    { account: { ...eligibility.account, suspendedUntil: new Date('2025-01-04T00:00:00Z') } },
    { store: undefined },
    { store: { ...eligibility.store, status: 'pending' } },
    { payout: undefined },
    { payout: { ...eligibility.payout, status: 'failed' } },
    { payout: { ...eligibility.payout, sellerId: otherSeller._id } },
  ]) {
    assert.equal(await registerSellerEligibilityFixture(registry, { ...eligibility, ...change }), null);
  }
  assert.equal(await registry.findOne({ draftId: eligibility.draft._id, revision: ready.revision, kind: 'seller_store' }), null);
  assert.equal((await request('GET', draftRoute, seller)).draft.status, 'submitted');
  assert.equal(await CatalogListing.exists({ offerId: eligibility.offer._id }), null);
  const approval = await approvalFor(ready);
  const options = (await request('GET', reviewRoute, admin)).draft.evidenceOptions;
  assert.equal(options.length, 6);
  assert.ok(options.filter(option => ['origin', 'delivery', 'package_contents'].includes(option.kind)).every(option => option.sourceVersion === `r${ready.revision}`));
  const qualityId = new mongoose.Types.ObjectId(approval.qualityEvidence);
  const qualityEvidence = await registry.findOne({ _id: qualityId });
  assert.equal(qualityEvidence.listingAccuracy.title, 'Folded banana-shaped bookmark');
  assert.equal(qualityEvidence.listingAccuracy.sellingPricePaise, 11999);
  assert.equal(qualityEvidence.listingAccuracy.returnWindowDays, 14);
  assert.deepEqual(qualityEvidence.listingAccuracy.categoryAttributes, { material: 'Recycled paper' });
  assert.deepEqual(qualityEvidence.listingAccuracy.photoIds.map(String), [secondPhoto, replacementPhoto]);
  assert.notEqual(qualityEvidence.sourceVersion, firstQualityEvidence.sourceVersion);
  assert.deepEqual(await registry.findOne({ _id: firstQualityEvidenceId }), firstQualityEvidence);
  const repeatedQuality = await registerListingAccuracyFixture(registry, ready);
  assert.equal(String(repeatedQuality._id), approval.qualityEvidence);
  assert.equal(await registerListingAccuracyFixture(registry, { ...ready, photoIds: [replacementPhoto, secondPhoto] }), null);
  assert.deepEqual(await registry.findOne({ _id: qualityId }), qualityEvidence);
  assert.equal(options.find(option => option.kind === 'listing_accuracy').listingAccuracy, undefined);
  const sellerEvidence = await registry.findOne({ _id: new mongoose.Types.ObjectId(approval.sellerEvidence) });
  assert.notEqual(sellerEvidence.sourceVersion, firstSellerEvidence.sourceVersion);
  assert.deepEqual(await registry.findOne({ _id: firstSellerEvidenceId }), firstSellerEvidence);
  assert.equal(String((await registerSellerEligibilityFixture(registry, eligibility))._id), approval.sellerEvidence);
  assert.deepEqual(sellerEvidence.sellerEligibility, {
    result: 'verified', applicationAttempt: 2, applicationReviewedAt: eligibility.application.reviewedAt, accountCheckedAt: checkedAt,
    store: { sourceRecordId: eligibility.store._id, sourceVersion: 'store-v1' },
    payout: { sourceRecordId: eligibility.payout._id, sourceVersion: 'payout-v2' },
  });
  assert.equal(options.find(option => option.kind === 'seller_store').sellerEligibility, undefined);
  assert.equal((await request('GET', draftRoute, seller)).draft.evidenceOptions, undefined);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, sellerEvidence: 'https://example.test/file' })).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, sellerEvidence: String(new mongoose.Types.ObjectId()) })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, sellerEvidence: approval.qualityEvidence })).status, 409);
  const otherDraftPath = `/drafts/${otherDraft.id}`;
  const otherReviewPath = `/reviews/${otherDraft.id}`;
  const otherSubmitted = await request('POST', `${otherDraftPath}/submit`, otherSeller, { revision: otherDraft.revision });
  assert.equal(otherSubmitted.status, 200);
  const otherEvidence = await approvalFor(otherSubmitted.draft);
  assert.ok(otherEvidence.contentsEvidence);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, contentsEvidence: otherEvidence.contentsEvidence })).status, 409);
  assert.equal((await request('POST', otherReviewPath, admin, {
    outcome: 'rejected', revision: otherSubmitted.draft.revision, reason: 'Keep this synthetic cross-draft listing unpublished.',
  })).status, 200);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, qualityEvidence: earlierEvidence.qualityEvidence })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, complianceEvidence: earlierEvidence.complianceEvidence })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, originEvidence: earlierEvidence.originEvidence })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, deliveryEvidence: earlierEvidence.deliveryEvidence })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, contentsEvidence: earlierEvidence.contentsEvidence })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, compliance: 'passed' })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, revision: submitted.revision })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, sellerEvidence: '' })).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, complianceEvidence: '' })).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, originEvidence: undefined })).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, deliveryEvidence: undefined })).status, 400);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, contentsEvidence: undefined })).status, 400);
  const listingCount = await CatalogListing.countDocuments();
  // Check the last legacy reference-only slot before enabling the complete evidence contract.
  await registry.updateOne({ _id: sellerEvidence._id }, { $unset: { sellerEligibility: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: sellerEvidence._id }, { $set: { sellerEligibility: sellerEvidence.sellerEligibility } });
  const contentsId = new mongoose.Types.ObjectId(approval.contentsEvidence);
  const contentsRecord = await registry.findOne({ _id: contentsId });
  assert.equal(contentsRecord.contentsVerification.listingVersion, qualityEvidence.sourceVersion);
  assert.deepEqual(contentsRecord.contentsVerification.photoIds.map(String), [secondPhoto]);
  assert.equal(options.find(option => option.kind === 'package_contents').contentsVerification, undefined);
  await registry.updateOne({ _id: contentsId }, { $unset: { contentsVerification: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: contentsId }, { $set: {
    contentsVerification: { ...contentsRecord.contentsVerification, photoIds: [new mongoose.Types.ObjectId(firstPhoto)] },
  } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: contentsId }, { $set: { contentsVerification: contentsRecord.contentsVerification } });
  const deliveryId = new mongoose.Types.ObjectId(approval.deliveryEvidence);
  const deliveryRecord = await registry.findOne({ _id: deliveryId });
  assert.equal(deliveryRecord.deliveryVerification.listingVersion, qualityEvidence.sourceVersion);
  assert.deepEqual(deliveryRecord.deliveryVerification.destinationCountries, ['IN']);
  assert.equal(options.find(option => option.kind === 'delivery').deliveryVerification, undefined);
  await registry.updateOne({ _id: deliveryId }, { $unset: { deliveryVerification: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: deliveryId }, { $set: {
    deliveryVerification: { ...deliveryRecord.deliveryVerification, destinationCountries: ['IN', 'BD'] },
  } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: deliveryId }, { $set: { deliveryVerification: deliveryRecord.deliveryVerification } });
  const originId = new mongoose.Types.ObjectId(approval.originEvidence);
  const originRecord = await registry.findOne({ _id: originId });
  assert.equal(originRecord.originVerification.sourceType, 'batch_record');
  assert.equal(originRecord.originVerification.listingVersion, qualityEvidence.sourceVersion);
  assert.equal(options.find(option => option.kind === 'origin').originVerification, undefined);
  assert.equal(String((await registerOriginFixture(registry, ready, provenance))._id), approval.originEvidence);
  assert.equal(await registerOriginFixture(registry, ready, { ...provenance, sourceVersion: 'different-source-version' }), null);
  await registry.updateOne({ _id: originId }, { $unset: { originVerification: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: originId }, { $set: { originVerification: { ...originRecord.originVerification, importedStock: true } } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: originId }, { $set: { originVerification: originRecord.originVerification } });
  const complianceId = new mongoose.Types.ObjectId(approval.complianceEvidence);
  const complianceEvidence = await registry.findOne({ _id: complianceId });
  assert.ok(complianceEvidence.categoryCompliance.checks[0].rationale);
  assert.equal(options.find(option => option.kind === 'category_compliance').categoryCompliance, undefined);
  await registry.updateOne({ _id: complianceId }, { $unset: { categoryCompliance: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: complianceId }, { $set: { categoryCompliance: complianceEvidence.categoryCompliance } });
  // Simulate a v6 registration, a corrupt snapshot, and a changed source without going through the normal revision check.
  await registry.updateOne({ _id: qualityId }, { $unset: { listingAccuracy: '' } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: qualityId }, { $set: { listingAccuracy: { ...qualityEvidence.listingAccuracy, stock: 99 } } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: qualityId }, {
    $set: { listingAccuracy: { ...qualityEvidence.listingAccuracy, categoryAttributes: { material: 'Cardboard' } } },
  });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await registry.updateOne({ _id: qualityId }, { $set: { listingAccuracy: qualityEvidence.listingAccuracy } });
  const storedOffers = fixtureWriter.db().collection(CatalogOffer.collection.name);
  await storedOffers.updateOne({ _id: eligibility.offer._id }, { $set: { sellingPricePaise: 12000 } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  assert.ok(!(await request('GET', reviewRoute, admin)).draft.evidenceOptions.some(option => option.kind === 'listing_accuracy'));
  assert.equal(await CatalogListing.countDocuments(), listingCount);
  await storedOffers.updateOne({ _id: eligibility.offer._id }, { $set: { sellingPricePaise: 11999 } });
  await storedOffers.updateOne({ _id: eligibility.offer._id }, { $set: { returnWindowDays: 7 } });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 409);
  await storedOffers.updateOne({ _id: eligibility.offer._id }, { $set: { returnWindowDays: 14 } });
  const failingWrite = t.mock.method(models.CatalogDraft.collection, 'updateOne', async () => {
    throw new Error('Fixture failure after writing listing');
  });
  assert.equal((await request('POST', reviewRoute, admin, approval)).status, 500);
  failingWrite.mock.restore();
  assert.equal(await CatalogListing.countDocuments(), listingCount);
  assert.equal(await CatalogQcDecision.countDocuments({ scope: 'draft', subjectId: initial.id }), 1);
  assert.equal((await request('GET', draftRoute, seller)).draft.status, 'submitted');

  const approvals = await Promise.all([1, 2].map(() => request('POST', reviewRoute, admin, approval)));
  assert.ok(approvals.every(result => result.status === 200), JSON.stringify(approvals));
  const published = approvals[0].draft;
  assert.equal(published.status, 'approved');
  assert.match(published.llid, /^LKL-/);
  assert.equal(approvals[1].draft.llid, published.llid);
  assert.equal(await CatalogListing.countDocuments(), listingCount + 1);
  assert.deepEqual((await request('GET', '/reviews', admin)).page.items, []);
  const listing = await CatalogListing.findOne({ publicId: published.llid }).select('+searchKeywords').lean();
  assert.deepEqual(listing.searchKeywords, ['বুকমার্ক', 'बुकमार्क']);
  assert.equal(listing.approval.source, 'pilot_qc');
  const storedDraft = await models.CatalogDraft.findById(initial.id);
  const decisions = await CatalogQcDecision.find({ scope: 'draft', subjectId: initial.id }).sort({ revision: 1 });
  assert.deepEqual(decisions.map(decision => decision.outcome), ['rejected', 'approved']);
  assert.equal(decisions[0].reason, 'Clarify the package quantity.');
  assert.deepEqual(decisions[1].checks.map(check => check.check), ['seller_store', 'listing_accuracy', 'product_identity', 'category_compliance']);
  assert.equal(String(storedDraft.lastDecisionId), String(decisions[1]._id));
  assert.equal(String(listing.approval.decisionId), String(decisions[1]._id));
  assert.equal(listing.approval.policyVersion, PILOT_POLICY_VERSION);
  const previewResponse = await send('GET', approvedPreviewPath, admin);
  assert.equal(previewResponse.status, 200);
  assert.equal(previewResponse.headers.get('cache-control'), 'private, no-store');
  const { preview } = await previewResponse.json();
  assert.deepEqual(preview, {
    revision: ready.revision, title: 'Folded banana-shaped bookmark', description: ready.description, category: ready.category,
    sellingPricePaise: 11999, mrpPaise: ready.mrpPaise, returnWindowDays: 14, photoIds: [secondPhoto, replacementPhoto],
    origin: { countryCode: 'IN' }, delivery: ready.delivery, packageContents: { kind: 'single', components: [] },
    specifications: [{ key: 'material', label: 'Material', value: 'Recycled paper' }],
  });
  for (const path of [approvedPreviewPath, `${approvedPreviewPath}/photos/${secondPhoto}`]) {
    assert.equal((await request('GET', path)).status, 401);
    for (const actor of [seller, otherSeller]) assert.equal((await request('GET', path, actor)).status, 403);
  }
  assert.equal((await request('GET', `${approvedPreviewPath}/photos/${firstPhoto}`, admin)).status, 404);
  const previewPhoto = await send('GET', `${approvedPreviewPath}/photos/${secondPhoto}`, admin);
  assert.equal(previewPhoto.status, 200);
  assert.equal(previewPhoto.headers.get('cache-control'), 'private, no-store');
  assert.equal(previewPhoto.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await previewPhoto.arrayBuffer()), webpPhoto);
  const storedProducts = fixtureWriter.db().collection(CatalogProduct.collection.name);
  await storedProducts.updateOne({ _id: storedDraft.productId }, { $set: { title: 'Synthetic title edited after review' } });
  await storedOffers.updateOne({ _id: storedDraft.offerId }, { $set: { sellingPricePaise: 500, returnWindowDays: 21 } });
  assert.deepEqual((await request('GET', approvedPreviewPath, admin)).preview, preview);
  await storedProducts.updateOne({ _id: storedDraft.productId }, { $set: { title: preview.title } });
  await storedOffers.updateOne({ _id: storedDraft.offerId }, { $set: { sellingPricePaise: preview.sellingPricePaise, returnWindowDays: 14 } });
  t.diagnostic('The admin-only approved preview used frozen listing fields and gallery photos, and excluded private evidence.');
  t.diagnostic('The return window defaults to seven days, rejects shorter values and preserves seller-selected terms on the approved revision.');
  assert.deepEqual(listing.origin, initial.origin);
  assert.deepEqual(decisions[1].origin.toObject(), initial.origin);
  assert.equal(decisions[1].originEvidence, approval.originEvidence);
  assert.equal(published.originEvidence, undefined);
  assert.deepEqual(listing.delivery, initial.delivery);
  assert.deepEqual(decisions[1].delivery.toObject(), initial.delivery);
  assert.equal(decisions[1].deliveryEvidence, approval.deliveryEvidence);
  assert.equal(published.deliveryEvidence, undefined);
  assert.deepEqual(listing.packageContents, initial.packageContents);
  assert.deepEqual(decisions[1].packageContents.toObject(), initial.packageContents);
  assert.equal(decisions[1].contentsEvidence, approval.contentsEvidence);
  assert.equal(published.contentsEvidence, undefined);
  assert.equal(listing.linkedEvidence, undefined);
  assert.equal(published.evidenceOptions, undefined);
  assert.deepEqual(decisions[1].linkedEvidence.map(record => ({
    id: String(record.referenceId), kind: record.kind, sourceSystem: record.sourceSystem,
    sourceRecordId: record.sourceRecordId, sourceVersion: record.sourceVersion,
  })), Object.entries(EVIDENCE_FIELDS).map(([field, kind]) => ({
    id: approval[field], kind, sourceSystem: 'synthetic_fixture',
    sourceRecordId: kind === 'seller_store' ? String(eligibility.application._id) : `fixture-${kind}-${ready.id}`,
    sourceVersion: ({
      seller_store: sellerEvidence.sourceVersion, listing_accuracy: qualityEvidence.sourceVersion, category_compliance: complianceEvidence.sourceVersion,
    })[kind] || `r${ready.revision}`,
  })));
  assert.deepEqual(decisions[1].linkedEvidence[0].sellerEligibility.toObject(), sellerEvidence.sellerEligibility);
  assert.equal(decisions[1].linkedEvidence[1].sellerEligibility, undefined);
  assert.deepEqual(decisions[1].linkedEvidence[1].listingAccuracy.toObject(), qualityEvidence.listingAccuracy);
  assert.deepEqual(decisions[0].categoryAttributes.toObject(), { material: 'Paper' });
  assert.deepEqual(decisions[1].categoryAttributes.toObject(), { material: 'Recycled paper' });
  assert.equal(listing.listingAccuracy, undefined);
  assert.equal(published.listingAccuracy, undefined);
  assert.deepEqual(decisions[1].linkedEvidence[2].categoryCompliance.toObject(), complianceEvidence.categoryCompliance);
  assert.deepEqual(decisions[1].linkedEvidence[3].originVerification.toObject(), originRecord.originVerification);
  assert.deepEqual(decisions[1].linkedEvidence[4].deliveryVerification.toObject(), deliveryRecord.deliveryVerification);
  assert.deepEqual(decisions[1].linkedEvidence[5].contentsVerification.toObject(), contentsRecord.contentsVerification);
  assert.equal(listing.contentsVerification, undefined);
  assert.equal(listing.deliveryVerification, undefined);
  assert.equal(listing.originVerification, undefined);
  assert.equal(listing.categoryCompliance, undefined);
  t.diagnostic('Listing accuracy rejects earlier revisions, records without snapshots, altered snapshots and stale prices. The approval retains the reviewed fields.');
  t.diagnostic('Seller eligibility requires matching ownership and verified sources. QC retains only version references and the redacted result.');
  assert.deepEqual(decisions[0].photoIds.map(String), gallery);
  assert.deepEqual(decisions[1].photoIds.map(String), [secondPhoto, replacementPhoto]);
  assert.deepEqual(listing.photoIds.map(String), [secondPhoto, replacementPhoto]);
  const retained = await send('GET', `${draftRoute}/photos/${firstPhoto}`, seller);
  assert.equal(retained.status, 200);
  assert.deepEqual(Buffer.from(await retained.arrayBuffer()), pngPhoto);
  assert.equal(storedDraft.decisions.length, 0);
  await assert.rejects(CatalogQcDecision.updateOne({ _id: decisions[0]._id }, { $set: { reason: 'overwrite' } }), /append-only/);
  await assert.rejects(CatalogQcDecision.deleteOne({ _id: decisions[0]._id }), /append-only/);
  await assert.rejects(CatalogQcDecision.bulkWrite([{ deleteOne: { filter: { _id: decisions[0]._id } } }]), /append-only/);
  decisions[0].reason = 'overwrite';
  await assert.rejects(decisions[0].save(), /append-only/);
  assert.equal((await CatalogQcDecision.findById(decisions[0]._id)).reason, 'Clarify the package quantity.');
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, qualityEvidence: 'different-evidence' })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, originEvidence: 'different-origin-evidence' })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, deliveryEvidence: 'different-delivery-evidence' })).status, 409);
  assert.equal((await request('POST', reviewRoute, admin, { ...approval, contentsEvidence: 'different-contents-evidence' })).status, 409);

  if (runtimeUri) {
    const audit = db.collection(CatalogQcDecision.collection.name);
    const id = decisions[0]._id;
    await assert.rejects(audit.updateOne({ _id: id }, { $set: { reason: 'overwrite' } }), { code: 13 });
    await assert.rejects(audit.replaceOne({ _id: id }, { reason: 'overwrite' }), { code: 13 });
    await assert.rejects(audit.deleteOne({ _id: id }), { code: 13 });
    await assert.rejects(audit.createIndex({ reason: 1 }), { code: 13 });
    await assert.rejects(db.command({ dropIndexes: audit.collectionName, index: 'eventKey_1' }), { code: 13 });
    await assert.rejects(audit.drop(), { code: 13 });
    await assert.rejects(db.createCollection('catalogUnexpectedFixtureCollection'), { code: 13 });
    const photos = db.collection(models.CatalogPhoto.collection.name);
    await assert.rejects(photos.deleteOne({ draftId: storedDraft._id }), { code: 13 });
    const evidence = db.collection(models.CatalogEvidenceReference.collection.name);
    const evidenceId = new mongoose.Types.ObjectId(approval.sellerEvidence);
    await assert.rejects(evidence.insertOne({}), { code: 13 });
    await assert.rejects(evidence.updateOne({ _id: evidenceId }, { $set: { sourceVersion: 'replaced' } }), { code: 13 });
    await assert.rejects(evidence.deleteOne({ _id: evidenceId }), { code: 13 });
    assert.equal((await audit.findOne({ _id: id })).reason, 'Clarify the package quantity.');
    t.diagnostic('Restricted runtime cannot change audit records, photos or the evidence registry.');
  }

  const lampInput = {
    ...input, clientRequestId: 'catalog-pilot-hold-lamp', sellerSku: 'LAMP-HOLD-001',
    title: 'Plug-in ceramic wall lamp', category: 'Home decor', searchKeywords: [],
    description: 'Glazed ceramic wall lamp with a mains plug and wall mounting hardware.',
  };
  const lamp = await attachFixturePhoto((await request('POST', '/drafts', seller, lampInput)).draft, seller, lampInput);
  const lampDraftPath = `/drafts/${lamp.id}`;
  const lampReviewPath = `/reviews/${lamp.id}`;
  const submittedLamp = (await request('POST', `${lampDraftPath}/submit`, seller, { revision: lamp.revision })).draft;
  const formerCompliance = {
    _id: new mongoose.Types.ObjectId(), draftId: new mongoose.Types.ObjectId(lamp.id), revision: submittedLamp.revision,
    kind: 'category_compliance', sourceSystem: 'synthetic_fixture', sourceRecordId: 'former-lamp-category',
    sourceVersion: 'r1', label: 'Earlier synthetic category reference',
  };
  await registry.insertOne(formerCompliance);
  assert.ok(!(await request('GET', lampReviewPath, admin)).draft.evidenceOptions.some(option => option.kind === 'category_compliance'));
  const hold = { outcome: 'required', revision: submittedLamp.revision, reason: 'Electrical compliance evidence is awaiting verification.' };
  const reviewLamp = (decision, reviewer = admin) => request('POST', lampReviewPath, reviewer, decision);
  const lampEvents = () => CatalogQcDecision.find({ scope: 'draft', subjectId: lamp.id }).sort({ revision: 1 }).lean();
  assert.equal((await reviewLamp(hold, seller)).status, 403);
  assert.equal((await reviewLamp({ ...hold, reason: ' ' })).status, 400);
  const [lampCheck] = fixtureComplianceChecks(submittedLamp, 'passed');
  for (const changedCheck of [
    { outcome: 'required' }, { ruleVersion: 'unapproved-version' }, { ruleId: 'fixture-books-stationery' },
    { evidenceRef: undefined }, { validUntil: new Date(0) },
  ]) {
    assert.equal(await registerCategoryComplianceFixture(registry, submittedLamp, [{ ...lampCheck, ...changedCheck }]), null);
  }
  assert.equal(await registerCategoryComplianceFixture(registry, submittedLamp, [{
    ...fixtureComplianceChecks(submittedLamp, 'not_applicable')[0], rationale: ' ',
  }]), null);

  const failHoldWrite = t.mock.method(models.CatalogDraft.collection, 'updateOne', async () => {
    throw new Error('Fixture failure after appending the hold');
  });
  assert.equal((await reviewLamp(hold)).status, 500);
  failHoldWrite.mock.restore();
  assert.deepEqual(await lampEvents(), []);
  assert.equal((await request('GET', lampReviewPath, admin)).draft.revision, submittedLamp.revision);

  const holds = await Promise.all([reviewLamp(hold), reviewLamp(hold)]);
  assert.ok(holds.every(result => result.status === 200), JSON.stringify(holds));
  const heldLamp = holds[0].draft;
  assert.equal(heldLamp.status, 'submitted');
  assert.equal(heldLamp.revision, submittedLamp.revision + 1);
  assert.equal(heldLamp.llid, null);
  assert.equal(heldLamp.complianceHoldReason, hold.reason);
  const recordedHold = await lampEvents();
  assert.equal(recordedHold.length, 1);
  assert.equal(recordedHold[0].revision, submittedLamp.revision);
  assert.equal(recordedHold[0].policyVersion, PILOT_POLICY_VERSION);
  assert.equal(recordedHold[0].actorRef, String(admin._id));
  assert.equal(recordedHold[0].outcome, 'required');
  assert.equal(recordedHold[0].reason, hold.reason);
  assert.ok(recordedHold[0].createdAt instanceof Date);
  assert.equal(await CatalogListing.exists({ offerId: (await models.CatalogDraft.findById(lamp.id)).offerId }), null);
  assert.equal((await reviewLamp({ ...hold, reason: 'A different reason' })).status, 409);
  assert.equal((await request('GET', lampDraftPath, seller)).draft.complianceHoldReason, undefined);
  assert.equal((await request('GET', '/reviews', nextAdmin)).page.items[0].id, lamp.id);
  assert.equal((await request('GET', lampReviewPath, nextAdmin)).draft.complianceHoldReason, hold.reason);

  const lampApproval = await approvalFor(heldLamp, 'passed');
  assert.notEqual(lampApproval.complianceEvidence, String(formerCompliance._id));
  assert.equal((await reviewLamp({ ...lampApproval, complianceEvidence: String(formerCompliance._id) }, nextAdmin)).status, 409);
  assert.equal((await reviewLamp({ ...lampApproval, revision: submittedLamp.revision }, nextAdmin)).status, 409);
  assert.equal((await reviewLamp({ ...lampApproval, compliance: 'not_applicable' }, nextAdmin)).status, 409);
  const lampEvidenceId = new mongoose.Types.ObjectId(lampApproval.complianceEvidence);
  const lampEvidence = await registry.findOne({ _id: lampEvidenceId });
  const expiredCompliance = {
    ...lampEvidence.categoryCompliance, checks: [{ ...lampEvidence.categoryCompliance.checks[0], validUntil: new Date(0) }],
  };
  await registry.updateOne({ _id: lampEvidenceId }, { $set: {
    categoryCompliance: expiredCompliance, sourceVersion: categoryComplianceVersion(expiredCompliance),
  } });
  assert.equal((await reviewLamp(lampApproval, nextAdmin)).status, 409);
  assert.equal((await request('GET', lampReviewPath, nextAdmin)).draft.llid, null);
  await registry.updateOne({ _id: lampEvidenceId }, { $set: {
    categoryCompliance: lampEvidence.categoryCompliance, sourceVersion: lampEvidence.sourceVersion,
  } });
  const releasedLamp = (await reviewLamp(lampApproval, nextAdmin)).draft;
  assert.equal(releasedLamp.status, 'approved');
  assert.match(releasedLamp.llid, /^LKL-/);
  assert.equal(releasedLamp.complianceHoldReason, undefined);
  const finalLampEvents = await lampEvents();
  assert.deepEqual(finalLampEvents.map(event => event.outcome), ['required', 'approved']);
  assert.deepEqual(finalLampEvents[0], recordedHold[0]);
  assert.equal(finalLampEvents[1].actorRef, String(nextAdmin._id));
  assert.equal(finalLampEvents[1].linkedEvidence[2].categoryCompliance.checks[0].evidenceRef, lampCheck.evidenceRef);
  assert.deepEqual(await registry.findOne({ _id: formerCompliance._id }), formerCompliance);
  assert.deepEqual((await request('GET', '/reviews', nextAdmin)).page.items, []);
  t.diagnostic('Production rejects the pilot even when enabled. A fresh review can replace an older reference without changing its record or hold.');
  t.diagnostic('Compliance hold survived retries and later approval with its original audit record intact.');

  if (process.env.CATALOG_REHEARSAL_LOAD === 'true') {
    const draftCount = 24;
    for (const concurrency of [1, 4, 8]) {
      const latencies = [];
      const started = performance.now();
      const timedRequest = async (...args) => {
        const requestStarted = performance.now();
        const response = await request(...args);
        latencies.push(performance.now() - requestStarted);
        assert.equal(response.status, 200, JSON.stringify(response));
        return response;
      };
      const runWorkers = async (action) => {
        const results = new Array(draftCount);
        let nextIndex = 0;
        await Promise.all(Array.from({ length: concurrency }, async () => {
          while (nextIndex < draftCount) {
            const index = nextIndex++;
            results[index] = await action(index);
          }
        }));
        return results;
      };
      const pending = await runWorkers(async index => {
        const actor = index % 2 ? seller : otherSeller;
        const key = `catalog-load-${concurrency}-${index}`;
        const loadInput = { ...input, clientRequestId: key, sellerSku: key };
        const created = await timedRequest('POST', '/drafts', actor, loadInput);
        const draft = await attachFixturePhoto(created.draft, actor, loadInput);
        const submittedResult = await timedRequest('POST', `/drafts/${draft.id}/submit`, actor, { revision: draft.revision });
        return submittedResult.draft;
      });
      const first = (await timedRequest('GET', '/reviews', admin)).page;
      assert.equal(first.items.length, 20);
      assert.ok(first.before);
      const second = (await timedRequest('GET', `/reviews?before=${first.before}`, admin)).page;
      assert.equal(second.items.length, draftCount - 20);
      assert.equal(second.before, null);
      const queued = [...first.items, ...second.items].map(row => row.id).sort();
      assert.deepEqual(queued, pending.map(row => row.id).sort());
      assert.ok([...first.items, ...second.items].every(row => !Object.hasOwn(row, 'searchKeywords')));

      const publishedIds = await runWorkers(async index => {
        const draft = pending[index];
        const result = await timedRequest('POST', `/reviews/${draft.id}`, admin, await approvalFor(draft));
        assert.equal(result.draft.status, 'approved');
        return result.draft.llid;
      });
      assert.ok(publishedIds.every(id => typeof id === 'string' && id.startsWith('LKL-')));
      assert.equal(new Set(publishedIds).size, draftCount);
      assert.deepEqual((await timedRequest('GET', '/reviews', admin)).page.items, []);
      const elapsedSeconds = (performance.now() - started) / 1000;
      latencies.sort((a, b) => a - b);
      const percentile = fraction => Number(latencies[Math.ceil(latencies.length * fraction) - 1].toFixed(1));
      t.diagnostic(JSON.stringify({
        concurrency, drafts: draftCount, requests: latencies.length, errors: 0,
        requestsPerSecond: Number((latencies.length / elapsedSeconds).toFixed(1)),
        p50Ms: percentile(0.5), p95Ms: percentile(0.95),
      }));
    }
  }

  const blockedOrigins = [
    { key: 'before-origin-fields', origin: undefined, reason: /declare the country of origin/ },
    { key: 'unknown-import-status', origin: { countryCode: 'IN', importedStock: null }, reason: /declare whether the stock was imported/ },
    { key: 'made-outside-india', origin: { countryCode: 'BD', importedStock: false }, reason: /made outside India/ },
    { key: 'imported-stock', origin: { countryCode: 'IN', importedStock: true }, reason: /stock already in India/ },
  ];
  for (const { key, origin, reason } of blockedOrigins) {
    const response = await request('POST', '/drafts', seller, { ...input, clientRequestId: `origin-fixture-${key}`, origin });
    assert.equal(response.status, 200, JSON.stringify(response));
    const pendingOrigin = response.draft;
    const { draft: submittedOrigin } = await request('POST', `/drafts/${pendingOrigin.id}/submit`, seller, { revision: pendingOrigin.revision });
    const path = `/reviews/${pendingOrigin.id}`;
    const detail = (await request('GET', path, admin)).draft;
    assert.deepEqual(detail.origin, origin);
    assert.match(detail.originApprovalBlock, reason);
    const blocked = await request('POST', path, admin, { ...approval, revision: submittedOrigin.revision });
    assert.equal(blocked.status, 409, JSON.stringify(blocked));
    assert.match(blocked.message, reason);
    assert.equal(await CatalogQcDecision.countDocuments({ subjectId: pendingOrigin.id }), 0);
    const held = await request('POST', path, admin, { outcome: 'required', revision: submittedOrigin.revision, reason: blocked.message });
    assert.equal(held.status, 200, JSON.stringify(held));
    assert.equal(held.draft.status, 'submitted');
    assert.equal(held.draft.llid, null);
    const event = await CatalogQcDecision.findOne({ subjectId: pendingOrigin.id }).lean();
    assert.deepEqual(event.origin, origin ?? { countryCode: null, importedStock: null });
  }
  t.diagnostic('Unknown or conflicting provenance, foreign origin and imported stock stayed pending. The verified source was retained and earlier approvals replayed unchanged.');

  const blockedDeliveries = [
    { key: 'before-delivery-fields', delivery: undefined, reason: /declare the dispatch country/ },
    { key: 'unknown-delivery-scope', delivery: { dispatchCountryCode: 'IN', scope: null }, reason: /confirm India-only delivery/ },
    { key: 'dispatch-outside-india', delivery: { dispatchCountryCode: 'BD', scope: 'domestic_only' }, reason: /dispatched from outside India/ },
    { key: 'overseas-delivery', delivery: { dispatchCountryCode: 'IN', scope: 'includes_cross_border' }, reason: /offered for overseas delivery/ },
  ];
  for (const { key, delivery, reason } of blockedDeliveries) {
    const response = await request('POST', '/drafts', seller, { ...input, clientRequestId: `delivery-fixture-${key}`, delivery });
    assert.equal(response.status, 200, JSON.stringify(response));
    const draftPath = `/drafts/${response.draft.id}`;
    const reviewPath = `/reviews/${response.draft.id}`;
    const { draft: submitted } = await request('POST', `${draftPath}/submit`, seller, { revision: response.draft.revision });
    const { draft: detail } = await request('GET', reviewPath, admin);
    assert.deepEqual(detail.delivery, delivery);
    assert.match(detail.deliveryApprovalBlock, reason);
    const blocked = await request('POST', reviewPath, admin, { ...approval, revision: submitted.revision });
    assert.equal(blocked.status, 409, JSON.stringify(blocked));
    assert.match(blocked.message, reason);
    const filter = { subjectId: submitted.id };
    assert.equal(await CatalogQcDecision.countDocuments(filter), 0);
    const held = await request('POST', reviewPath, admin, { outcome: 'required', revision: submitted.revision, reason: blocked.message });
    assert.equal(held.status, 200, JSON.stringify(held));
    assert.equal(held.draft.status, 'submitted');
    assert.equal(held.draft.llid, null);
    const holdEvent = await CatalogQcDecision.findOne(filter).lean();
    assert.deepEqual(holdEvent.delivery, delivery ?? { dispatchCountryCode: null, scope: null });

    if (key === 'overseas-delivery') {
      const changeRequest = await request('POST', reviewPath, admin, {
        outcome: 'rejected', revision: held.draft.revision, reason: 'Confirm whether this offer will deliver within India only.',
      });
      const corrected = await request('PUT', draftPath, seller, { ...input, revision: changeRequest.draft.revision });
      const withPhoto = await attachFixturePhoto(corrected.draft, seller, input);
      const resubmitted = await request('POST', `${draftPath}/submit`, seller, { revision: withPhoto.revision });
      const stale = await request('POST', reviewPath, admin, { ...approval, revision: submitted.revision });
      assert.equal(stale.status, 409);
      const cleared = await request('POST', reviewPath, admin, await approvalFor(resubmitted.draft));
      assert.equal(cleared.status, 200, JSON.stringify(cleared));
      assert.match(cleared.draft.llid, /^LKL-/);
      const events = await CatalogQcDecision.find(filter).sort({ revision: 1 }).lean();
      assert.deepEqual(events.map(event => event.outcome), ['required', 'rejected', 'approved']);
      assert.deepEqual(events[0], holdEvent);
      assert.deepEqual(events[2].delivery, initial.delivery);
    }
  }
  t.diagnostic('Missing or conflicting fulfillment coverage, foreign dispatch and overseas delivery blocked approval. The verified source and earlier hold were retained.');

  const notebook = { name: 'Paper notebook', category: 'Books and stationery', quantity: 3, countryCode: 'IN', importedStock: false };
  const toy = { name: 'Spinning toy', category: 'Toys', quantity: 1, countryCode: 'IN', importedStock: false };
  const multipack = { kind: 'bundle', components: [notebook] };
  const mixed = { kind: 'bundle', components: [notebook, toy] };
  assert.equal((await request('GET', '/drafts', seller)).page.bundleComponentLimit, MAX_BUNDLE_COMPONENTS);
  for (const packageContents of [
    { kind: 'single', components: [notebook] }, { kind: 'bundle', components: [null] },
    { kind: 'bundle', components: [{ ...notebook, quantity: 0 }] },
    { kind: 'bundle', components: [{ ...notebook, quantity: 1.5 }] },
    { kind: 'bundle', components: [{ ...notebook, importedStock: 'false' }] },
    { kind: 'bundle', components: [{ ...notebook, countryCode: 'ın' }] },
    { kind: 'bundle', components: Array(MAX_BUNDLE_COMPONENTS + 1).fill(notebook) },
  ]) assert.equal((await request('POST', '/drafts', seller, { ...input, packageContents })).status, 400);

  const blockedPackages = [
    { key: 'before-package-fields', packageContents: undefined, reason: /declare the package type/ },
    { key: 'empty-bundle', packageContents: { kind: 'bundle', components: [] }, reason: /list the bundle components/ },
    { key: 'missing-quantity', packageContents: { kind: 'bundle', components: [{ ...notebook, quantity: null }] }, reason: /needs a name and quantity/ },
    { key: 'unknown-category', packageContents: { kind: 'bundle', components: [{ ...notebook, category: null }] }, reason: /category within the approved rollout/ },
    { key: 'mixed-toy-bundle', packageContents: mixed, reason: /Component 2 needs a category within the approved rollout/ },
    { key: 'unknown-component-origin', packageContents: { kind: 'bundle', components: [{ ...notebook, countryCode: null }] }, reason: /declare the country of origin/ },
    { key: 'imported-component', packageContents: { kind: 'bundle', components: [{ ...notebook, importedStock: true }] }, reason: /Imported stock stays pending/ },
  ];
  for (const { key, packageContents, reason } of blockedPackages) {
    const bundleInput = {
      ...input, clientRequestId: `package-fixture-${key}`, packageContents, category: 'Books and stationery',
      title: 'Synthetic stationery bundle', description: 'A synthetic package of stationery with the contents declared by the seller for review.',
    };
    const createdBundle = await request('POST', '/drafts', seller, bundleInput);
    assert.equal(createdBundle.status, 200, JSON.stringify(createdBundle));
    const draftPath = `/drafts/${createdBundle.draft.id}`;
    const reviewPath = `/reviews/${createdBundle.draft.id}`;
    const { draft: submitted } = await request('POST', `${draftPath}/submit`, seller, { revision: createdBundle.draft.revision });
    const { draft: detail } = await request('GET', reviewPath, admin);
    assert.deepEqual(detail.packageContents, packageContents);
    assert.match(detail.contentsApprovalBlock, reason);
    const blocked = await request('POST', reviewPath, admin, { ...approval, revision: submitted.revision });
    assert.equal(blocked.status, 409, JSON.stringify(blocked));
    assert.match(blocked.message, reason);
    const filter = { subjectId: submitted.id };
    assert.equal(await CatalogQcDecision.countDocuments(filter), 0);
    const hold = { outcome: 'required', revision: submitted.revision, reason: blocked.message };
    const held = await request('POST', reviewPath, admin, hold);
    assert.equal(held.status, 200, JSON.stringify(held));
    assert.equal(held.draft.status, 'submitted');
    assert.equal(held.draft.llid, null);
    const holdEvent = await CatalogQcDecision.findOne(filter).lean();
    assert.deepEqual(holdEvent.packageContents, packageContents ?? { kind: null, components: [] });

    if (key === 'mixed-toy-bundle') {
      assert.equal((await request('POST', reviewPath, admin, hold)).status, 200);
      assert.equal(await CatalogQcDecision.countDocuments(filter), 1);
      const changeRequest = await request('POST', reviewPath, admin, {
        outcome: 'rejected', revision: held.draft.revision, reason: 'Submit the notebook pack when the offered package contains only notebooks.',
      });
      const corrected = await request('PUT', draftPath, seller, {
        ...bundleInput, revision: changeRequest.draft.revision, packageContents: multipack,
        description: 'The revised offer contains three identical paper notebooks and no additional components.',
      });
      const revisedInput = { ...bundleInput, packageContents: multipack, description: corrected.draft.description };
      const withPhoto = await attachFixturePhoto(corrected.draft, seller, revisedInput);
      const resubmitted = await request('POST', `${draftPath}/submit`, seller, { revision: withPhoto.revision });
      const stale = await request('POST', reviewPath, admin, { ...approval, revision: submitted.revision });
      assert.equal(stale.status, 409);
      const [listingCheck, notebookCheck] = fixtureComplianceChecks(resubmitted.draft, 'not_applicable');
      assert.ok(notebookCheck);
      assert.equal(await registerCategoryComplianceFixture(registry, resubmitted.draft, [listingCheck]), null);
      assert.equal(await registerCategoryComplianceFixture(registry, resubmitted.draft, [listingCheck, { ...notebookCheck, category: 'Home decor' }]), null);
      const packageSource = fixtureContentsSource(resubmitted.draft);
      for (const changes of [{ quantity: 2 }, { countryCode: 'BD' }, { importedStock: true }]) {
        assert.equal(await registerContentsFixture(registry, resubmitted.draft, {
          ...packageSource, packageContents: { kind: 'bundle', components: [{ ...multipack.components[0], ...changes }] },
        }), null);
      }
      const approved = await request('POST', reviewPath, admin, await approvalFor(resubmitted.draft));
      assert.equal(approved.status, 200, JSON.stringify(approved));
      const listing = await CatalogListing.findOne({ publicId: approved.draft.llid }).lean();
      assert.deepEqual(listing.packageContents, multipack);
      const decisions = await CatalogQcDecision.find(filter).sort({ revision: 1 }).lean();
      assert.deepEqual(decisions.map(decision => decision.outcome), ['required', 'rejected', 'approved']);
      assert.deepEqual(decisions[0], holdEvent);
      assert.deepEqual(decisions[2].packageContents, multipack);
      assert.deepEqual(decisions[2].linkedEvidence[2].categoryCompliance.checks, [listingCheck, notebookCheck]);
      assert.deepEqual(decisions[2].linkedEvidence[5].contentsVerification.packageContents, multipack);
    }
  }
  t.diagnostic('Unknown or out-of-scope bundle components blocked approval. A corrected notebook multipack was approved and its original hold stayed intact.');
  t.diagnostic('Package evidence requires matching contents and current gallery photos when used. Stale photos and conflicting quantities or provenance were rejected.');
  t.diagnostic('Category compliance requires the current rule and every component check. Missing, expired or contradictory evidence blocks approval.');
  const noPhoto = (await request('POST', '/drafts', seller, { ...input, clientRequestId: 'missing-photo-fixture' })).draft;
  const noPhotoSubmitted = (await request('POST', `/drafts/${noPhoto.id}/submit`, seller, { revision: noPhoto.revision })).draft;
  const noPhotoReview = await request('POST', `/reviews/${noPhoto.id}`, admin, { ...approval, revision: noPhotoSubmitted.revision });
  assert.equal(noPhotoReview.status, 409);
  assert.match(noPhotoReview.message, /attach a product photo/);
  assert.equal(await CatalogQcDecision.countDocuments({ subjectId: noPhoto.id }), 0);
  const groupedInput = {
    ...input, clientRequestId: 'grouped-variant-fixture', variantAxes: [{ key: 'color', values: ['Red', 'Blue', 'Green'] }],
    variantOffers: [
      { ...input, options: { color: 'Red' }, sellerSku: 'GROUP-RED', sellingPricePaise: 9999, stock: 0 },
      { ...input, options: { color: 'Blue' }, sellerSku: 'GROUP-BLUE', sellingPricePaise: 10999, stock: 3 },
    ],
  };
  for (const variantOffers of [[], [groupedInput.variantOffers[0], { ...groupedInput.variantOffers[1], sellerSku: 'group-red' }],
    [{ ...groupedInput.variantOffers[0], options: { color: 'Orange' } }]]) {
    assert.equal((await request('POST', '/drafts', seller, { ...groupedInput, variantOffers })).status, 400);
  }
  const groupResult = await request('POST', '/drafts', seller, groupedInput);
  assert.equal(groupResult.status, 200, JSON.stringify(groupResult));
  const group = groupResult.draft;
  const groupPath = `/drafts/${group.id}`;
  const groupReviewPath = `/reviews/${group.id}`;
  const identities = draft => draft.variantOffers.map(({ lvid, loid }) => [lvid, loid]);
  assert.equal(group.variantOffers.length, 2);
  assert.deepEqual(identities((await request('POST', '/drafts', seller, groupedInput)).draft), identities(group));
  assert.equal((await request('GET', groupPath, otherSeller)).status, 404);
  assert.equal((await request('PUT', groupPath, seller, { ...input, revision: group.revision })).status, 409);
  const reorderedGroup = {
    ...groupedInput, revision: group.revision, variantAxes: [{ key: 'color', values: ['Green', 'Blue', 'Red'] }],
  };
  const saves = await Promise.all([groupedInput, reorderedGroup].map(payload =>
    request('PUT', groupPath, seller, { ...payload, revision: group.revision })));
  assert.deepEqual(saves.map(row => row.status).sort(), [200, 409]);
  const savedGroup = saves.find(row => row.status === 200);
  assert.equal(savedGroup.status, 200, JSON.stringify(savedGroup));
  assert.deepEqual(identities(savedGroup.draft), identities(group));
  assert.equal((await request('PUT', groupPath, seller, { ...groupedInput, revision: group.revision })).status, 409);
  const switched = await request('PUT', groupPath, seller, { ...input, revision: savedGroup.draft.revision, variantAxes: [] });
  assert.equal(switched.status, 200, JSON.stringify(switched));
  assert.equal(switched.draft.variantOffers, undefined);
  const regrouped = await request('PUT', groupPath, seller, { ...groupedInput, revision: switched.draft.revision });
  assert.equal(regrouped.status, 200, JSON.stringify(regrouped));
  assert.deepEqual(identities(regrouped.draft), identities(group));
  const groupPhoto = (await upload(regrouped.draft, seller, 'variant-group-gallery-fixture')).photo.id;
  const attached = (await request('PUT', groupPath, seller, { ...groupedInput, revision: regrouped.draft.revision, photoIds: [groupPhoto] })).draft;
  const groupSubmitted = (await request('POST', `${groupPath}/submit`, seller, { revision: attached.revision })).draft;
  const groupChecks = fixtureComplianceChecks(groupSubmitted, 'not_applicable');
  assert.equal(groupChecks.length, 2);
  assert.equal(await registerCategoryComplianceFixture(registry, groupSubmitted, groupChecks.slice(0, 1)), null);
  const groupApproval = await approvalFor(groupSubmitted);
  assert.equal((await request('GET', groupReviewPath, admin)).draft.evidenceOptions.length, 6);
  const groupOfferIds = groupSubmitted.variantOffers.map(row => row.offerId);
  const groupListings = { offerId: { $in: groupOfferIds } };
  await storedOffers.updateOne({ _id: groupOfferIds[1] }, { $set: { stock: 1 } });
  assert.equal((await request('POST', groupReviewPath, admin, groupApproval)).status, 409);
  await storedOffers.updateOne({ _id: groupOfferIds[1] }, { $set: { stock: groupSubmitted.variantOffers[1].stock } });
  const insertListing = models.CatalogListing.collection.insertOne.bind(models.CatalogListing.collection);
  let inserts = 0;
  const failSecondListing = t.mock.method(models.CatalogListing.collection, 'insertOne', async (...args) => {
    if (++inserts === 2) throw new Error('Fixture failure while writing the second variant listing');
    return insertListing(...args);
  });
  assert.equal((await request('POST', groupReviewPath, admin, groupApproval)).status, 500);
  failSecondListing.mock.restore();
  assert.equal(inserts, 2);
  assert.equal(await CatalogListing.countDocuments(groupListings), 0);
  assert.equal(await CatalogQcDecision.countDocuments({ subjectId: group.id }), 0);
  const groupApprovals = await Promise.all([1, 2].map(() => request('POST', groupReviewPath, admin, groupApproval)));
  assert.ok(groupApprovals.every(result => result.status === 200), JSON.stringify(groupApprovals));
  const listingIds = groupApprovals[0].draft.variantOffers.map(row => row.llid);
  assert.ok(listingIds.every(id => /^LKL-/.test(id)));
  assert.deepEqual(groupApprovals[1].draft.variantOffers.map(row => row.llid), listingIds);
  assert.equal(await CatalogListing.countDocuments(groupListings), 2);
  assert.equal(await CatalogQcDecision.countDocuments({ subjectId: group.id }), 1);
  const groupPreview = await request('GET', `${groupReviewPath}/approved-preview`, admin);
  assert.equal(groupPreview.status, 200, JSON.stringify(groupPreview));
  assert.deepEqual(groupPreview.preview.variantOffers.map(row => row.options.color), ['Blue', 'Red']);
  assert.deepEqual(groupPreview.preview.variantOffers.map(row => row.sellingPricePaise), [10999, 9999]);
  assert.deepEqual(groupPreview.preview.variantOffers.map(row => row.inStock), [true, false]);
  assert.equal(groupPreview.preview.variantOffers[0].sellerSku, undefined);
  const customKey = 'custom_' + 'c'.repeat(32);
  const customAxis = { key: customKey, label: 'Texture', values: ['Brushed'] };
  const wizardInput = {
    ...groupedInput, clientRequestId: 'wizard-variant-fixture', photoDetails: [], searchKeywords: [],
    templateKey: 'wallet-v1', categoryAttributes: { material: 'Cork', cardSlots: 6, pocketCount: 0, idWindow: false },
    variantAxes: [...groupedInput.variantAxes, customAxis],
    variantOffers: groupedInput.variantOffers.map((row, index) => ({
      ...row, options: { ...row.options, [customKey]: 'Brushed' }, sellerSku: `WIZARD-${index}`, floorPricePaise: 7500,
      itemMeasurements: { ...fixtureItemMeasurements, widthMm: fixtureItemMeasurements.widthMm + index },
      packageMeasurements: { ...fixturePackageMeasurements, weightGrams: fixturePackageMeasurements.weightGrams + index },
    })),
  };
  for (const [changes, field] of [[{ floorPricePaise: 15000 }, 'floorPrice'], [{ mrpPaise: 1 }, 'mrp']]) {
    const invalid = await request('POST', '/drafts', seller, { ...wizardInput, variantOffers: [
      { ...wizardInput.variantOffers[0], ...changes }, wizardInput.variantOffers[1],
    ] });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.field, field);
  }
  process.env.CATALOG_TEST_LEGACY_DRAFTS = 'false';
  const colors = Array.from({ length: 9 }, (_, index) => `Color ${index + 1}`);
  const tooMany = await request('POST', '/drafts', seller, {
    ...wizardInput, photoDetails: undefined, variantAxes: [{ key: 'color', values: colors }],
    variantOffers: colors.map((color, index) => ({ ...wizardInput.variantOffers[0], options: { color }, sellerSku: `WIZARD-WIDE-${index}` })),
  });
  assert.equal(tooMany.field, 'variants');
  assert.equal((await request('POST', '/drafts', seller, { ...wizardInput, templateKey: 'printed-book-v1' })).field, 'templateKey');
  assert.equal((await request('POST', '/drafts', seller, { ...wizardInput, categoryAttributes: { cardSlots: '6' } })).field, 'specification:cardSlots');
  assert.equal((await request('POST', '/drafts', seller, { ...wizardInput, categoryAttributes: { idWindow: 'false' } })).field, 'specification:idWindow');
  const invalidMeasurements = await request('POST', '/drafts', seller, {
    ...wizardInput, variantOffers: [{ ...wizardInput.variantOffers[0], itemMeasurements: { weightGrams: 0 } }, wizardInput.variantOffers[1]],
  });
  assert.equal(invalidMeasurements.field, 'itemMeasurements');
  const wizardCreated = await request('POST', '/drafts', seller, { ...wizardInput, photoDetails: undefined });
  assert.deepEqual(wizardCreated.draft?.photoDetails, []);
  assert.equal(wizardCreated.status, 200, JSON.stringify(wizardCreated));
  const wizard = wizardCreated.draft;
  assert.deepEqual(wizard.variantGalleries, []);
  assert.equal(wizard.templateKey, 'wallet-v1');
  assert.equal(wizard.productTypeLabel, 'Wallet');
  assert.deepEqual(wizard.categoryAttributes, wizardInput.categoryAttributes);
  const wizardPath = `/drafts/${wizard.id}`;
  const [blue, red] = wizard.variantOffers;
  assert.equal(blue.options[customKey], 'Brushed');
  assert.deepEqual(blue.customOptionLabels, [{ key: customKey, label: 'Texture' }]);
  assert.deepEqual((await CatalogVariant.findById(blue.variantId).lean()).optionValues.custom, [{ key: customKey, value: 'Brushed' }]);
  const staleCustomEditor = await request('PUT', wizardPath, seller, {
    ...wizardInput, revision: wizard.revision, photoIds: [], photoDetails: [], variantAxes: groupedInput.variantAxes,
    variantOffers: wizardInput.variantOffers.map(row => ({ ...row, options: { color: row.options.color } })),
  });
  assert.equal(staleCustomEditor.status, 409);
  assert.equal(staleCustomEditor.field, 'variants');
  const missingTemplate = await request('PUT', wizardPath, seller, { ...wizardInput, templateKey: undefined, categoryAttributes: undefined, revision: wizard.revision, photoIds: [], photoDetails: [], variantGalleries: [] });
  assert.equal(missingTemplate.status, 409);
  assert.equal(missingTemplate.field, 'templateKey');
  assert.equal(blue.floorPricePaise, 7500);
  assert.equal(wizard.requiresMeasurements, true);
  assert.equal(blue.itemMeasurements.widthMm, 151);
  assert.equal(red.packageMeasurements.weightGrams, 300);
  assert.equal((await request('POST', `${wizardPath}/submit`, seller, { revision: wizard.revision })).field, 'searchKeywords');
  assert.equal((await upload(wizard, seller, 'wizard-missing-alt-fixture')).status, 400);
  const photos = await Promise.all([
    upload(wizard, seller, 'wizard-blue-photo-fixture', pngPhoto, 'image/png', 'Blue bookmark'),
    upload(wizard, seller, 'wizard-red-photo-fixture', webpPhoto, 'image/webp', 'Red bookmark'),
    upload(wizard, seller, 'wizard-duplicate-fixture', pngPhoto, 'image/png', 'Duplicate image'),
    upload(wizard, seller, 'wizard-blue-cover-fixture', jpegPhoto, 'image/jpeg', 'Blue bookmark close-up'),
  ]);
  assert.ok(photos.every(photo => photo.status === 200), JSON.stringify(photos));
  const [bluePhoto, redPhoto, duplicate, blueCover] = photos.map(result => result.photo.id);
  const photoDetails = [
    { photoId: bluePhoto, alt: 'Blue bookmark', variantKeys: [blue.key] },
    { photoId: redPhoto, alt: 'Red bookmark', variantKeys: [red.key] },
    { photoId: blueCover, alt: 'Blue bookmark close-up', variantKeys: [blue.key] },
  ];
  const galleries = details => [blue.key, red.key].map(variantKey => ({
    variantKey, photoIds: details.filter(photo => photo.variantKeys.includes(variantKey)).map(photo => photo.photoId),
  }));
  const updateWizard = (previous, details, variantOffers = wizardInput.variantOffers, variantGalleries = galleries(details)) => request('PUT', wizardPath, seller, {
    ...wizardInput, variantAxes: [{ ...customAxis, label: 'Surface finish' }, ...groupedInput.variantAxes], variantOffers, searchKeywords: ['bookmark', 'বুকমার্ক'], revision: previous.revision,
    photoIds: details.map(photo => photo.photoId), photoDetails: details, variantGalleries,
  });
  assert.equal((await updateWizard(wizard, [photoDetails[0], { ...photoDetails[1], photoId: duplicate }])).field, 'photos');
  assert.equal((await updateWizard(wizard, [{ ...photoDetails[0], alt: ' ' }, photoDetails[1]])).field, 'photos');
  assert.equal((await updateWizard(wizard, [{ ...photoDetails[0], variantKeys: ['missing-variant'] }, photoDetails[1]])).field, 'photos');
  const attemptsToShare = [{ ...photoDetails[0], variantKeys: [blue.key, red.key] }, ...photoDetails.slice(1)];
  assert.match((await updateWizard(wizard, attemptsToShare)).message, /directly into the gallery/);
  const wrongGallery = [{ variantKey: blue.key, photoIds: [bluePhoto, redPhoto] }, { variantKey: red.key, photoIds: [blueCover] }];
  assert.match((await updateWizard(wizard, photoDetails, undefined, wrongGallery)).message, /exactly the photos assigned/);
  const badId = await updateWizard(wizard, photoDetails, undefined, [{ variantKey: blue.key, photoIds: [{ toHexString: 1 }] }]);
  assert.equal(badId.status, 400);
  assert.equal(badId.field, 'photos');
  const withoutRed = await updateWizard(wizard, [photoDetails[0], photoDetails[2]]);
  assert.equal(withoutRed.status, 200, JSON.stringify(withoutRed));
  const missingRed = await request('POST', `${wizardPath}/submit`, seller, { revision: withoutRed.draft.revision });
  assert.match(missingRed.message, /Add at least one photo to .*Red/);
  const unassigned = await updateWizard(withoutRed.draft, [photoDetails[0], { ...photoDetails[1], variantKeys: [] }]);
  assert.equal(unassigned.status, 200, JSON.stringify(unassigned));
  assert.deepEqual(identities(unassigned.draft), identities(wizard));
  assert.deepEqual(unassigned.draft.variantOffers[0].customOptionLabels, [{ key: customKey, label: 'Surface finish' }]);
  const blocked = await request('POST', `${wizardPath}/submit`, seller, { revision: unassigned.draft.revision });
  assert.equal(blocked.status, 400);
  assert.match(blocked.message, /Move or remove photos outside the variant galleries/);
  const partial = await updateWizard(unassigned.draft, photoDetails, [
    wizardInput.variantOffers[0], { ...wizardInput.variantOffers[1], packageMeasurements: { weightGrams: 301 } },
  ]);
  assert.equal(partial.status, 200, JSON.stringify(partial));
  const missingMeasurement = await request('POST', `${wizardPath}/submit`, seller, { revision: partial.draft.revision });
  assert.equal(missingMeasurement.status, 400);
  assert.equal(missingMeasurement.field, 'packageMeasurements');
  assert.match(missingMeasurement.message, /for .*Blue/);
  const orderedGalleries = [{ variantKey: blue.key, photoIds: [blueCover, bluePhoto] }, { variantKey: red.key, photoIds: [redPhoto] }];
  const readyWizard = await updateWizard(partial.draft, photoDetails, undefined, orderedGalleries);
  assert.equal(readyWizard.status, 200, JSON.stringify(readyWizard));
  assert.deepEqual(readyWizard.draft.photoDetails, photoDetails);
  assert.deepEqual(readyWizard.draft.variantGalleries, orderedGalleries);
  const wizardSubmitted = await request('POST', `${wizardPath}/submit`, seller, { revision: readyWizard.draft.revision });
  assert.equal(wizardSubmitted.status, 200, JSON.stringify(wizardSubmitted));
  const wizardReviewPath = `/reviews/${wizard.id}`;
  const approvalRequest = await approvalFor(wizardSubmitted.draft);
  const namedDraft = { _id: wizard.id, 'variantAxes.key': customKey };
  await models.CatalogDraft.updateOne(namedDraft, { $set: { 'variantAxes.$.label': 'Unreviewed heading' } });
  assert.equal((await request('POST', wizardReviewPath, admin, approvalRequest)).status, 409);
  await models.CatalogDraft.updateOne(namedDraft, { $set: { 'variantAxes.$.label': 'Surface finish' } });
  await CatalogOffer.updateOne({ _id: blue.offerId }, { $set: { 'packageMeasurements.weightGrams': 302 } });
  assert.equal((await request('POST', wizardReviewPath, admin, approvalRequest)).status, 409);
  await CatalogOffer.updateOne({ _id: blue.offerId }, { $set: { 'packageMeasurements.weightGrams': 301 } });
  await models.CatalogDraft.updateOne({ _id: wizard.id }, { $set: { 'variantGalleries.0.photoIds': [bluePhoto, blueCover] } });
  assert.equal((await request('POST', wizardReviewPath, admin, approvalRequest)).status, 409);
  await models.CatalogDraft.updateOne({ _id: wizard.id }, { $set: { 'variantGalleries.0.photoIds': [blueCover, bluePhoto] } });
  const wizardApproval = await request('POST', wizardReviewPath, admin, approvalRequest);
  assert.equal(wizardApproval.status, 200, JSON.stringify(wizardApproval));
  const typedDecision = await CatalogQcDecision.findOne({ subjectId: wizard.id, outcome: 'approved' }).lean();
  assert.equal(typedDecision.templateKey, 'wallet-v1');
  const reviewedWallet = typedDecision.linkedEvidence.find(row => row.kind === 'listing_accuracy').listingAccuracy;
  assert.equal(reviewedWallet.templateKey, 'wallet-v1');
  const normalized = rows => Object.fromEntries(rows.map(({ variantKey, photoIds }) => [variantKey, photoIds.map(String)]));
  assert.deepEqual(normalized(typedDecision.variantGalleries), normalized(orderedGalleries));
  assert.deepEqual(normalized(reviewedWallet.variantGalleries), normalized(orderedGalleries));
  assert.deepEqual(reviewedWallet.variantOffers[0].customOptionLabels, [{ key: customKey, label: 'Surface finish' }]);
  assert.equal(reviewedWallet.variantOffers.find(row => row.key === blue.key).itemMeasurements.widthMm, 151);
  assert.equal(typedDecision.variantOffers.find(row => row.key === red.key).packageMeasurements.weightGrams, 300);
  t.diagnostic('Partial measurements can be saved. Submission requires both sets per offer, and changed measurements invalidate approval evidence.');
  for (const [offer, photoIds] of [[blue, [blueCover, bluePhoto]], [red, [redPhoto]]]) {
    const listing = await CatalogListing.findOne({ offerId: offer.offerId }).lean();
    assert.deepEqual(listing.photoIds.map(String), photoIds);
  }
  const wizardPreview = await request('GET', `${wizardReviewPath}/approved-preview`, admin);
  assert.equal(wizardPreview.status, 200, JSON.stringify(wizardPreview));
  assert.deepEqual(wizardPreview.preview.photoIds, [bluePhoto, redPhoto, blueCover]);
  assert.deepEqual(normalized(wizardPreview.preview.variantGalleries), normalized(orderedGalleries));
  assert.equal(wizardPreview.preview.photoDetails[0].alt, 'Blue bookmark');
  assert.deepEqual(wizardPreview.preview.specifications.find(row => row.key === 'idWindow'), { key: 'idWindow', label: 'ID window', value: false });
  assert.equal(wizardPreview.preview.floorPricePaise, undefined);
  assert.equal(wizardPreview.preview.variantOffers[0].floorPricePaise, undefined);
  assert.equal(wizardPreview.preview.variantOffers[0].options[customKey], 'Brushed');
  assert.deepEqual(wizardPreview.preview.variantOffers[0].customOptionLabels, [{ key: customKey, label: 'Surface finish' }]);
  const oldInput = { ...wizardInput, clientRequestId: 'wizard-shared-gallery-fixture', searchKeywords: ['wallet'],
    variantOffers: wizardInput.variantOffers.map((row, index) => ({ ...row, sellerSku: `WALLET-SHARED-${index}` })) };
  const legacyVariantPhotos = async () => {
    const old = await request('POST', '/drafts', seller, oldInput);
    assert.equal(old.status, 200, JSON.stringify(old));
    assert.equal(old.draft.variantGalleries, undefined);
    const shared = await upload(old.draft, seller, 'shared-variant-photo-fixture', pngPhoto, 'image/png', 'Both wallets');
    assert.equal(shared.status, 200, JSON.stringify(shared));
    const id = shared.photo.id;
    const detail = { photoId: id, alt: 'Both wallets', variantKeys: [blue.key, red.key] };
    const prior = await request('PUT', `/drafts/${old.draft.id}`, seller, {
      ...oldInput, revision: old.draft.revision, photoIds: [id], photoDetails: [detail],
    });
    assert.equal(prior.status, 200, JSON.stringify(prior));
    return { draft: prior.draft, detail };
  };
  process.env.CATALOG_TEST_LEGACY_DRAFTS = 'true';
  let legacyGallery;
  try {
    legacyGallery = await legacyVariantPhotos();
  } finally {
    process.env.CATALOG_TEST_LEGACY_DRAFTS = 'false';
  }
  const oldPath = `/drafts/${legacyGallery.draft.id}`;
  const sharedDetail = legacyGallery.detail;
  const sharedWrite = { ...oldInput, photoIds: [sharedDetail.photoId] };
  const migratedGallery = await request('PUT', oldPath, seller, {
    ...sharedWrite, revision: legacyGallery.draft.revision, photoDetails: [sharedDetail], variantGalleries: galleries([sharedDetail]),
  });
  assert.equal(migratedGallery.status, 200, JSON.stringify(migratedGallery));
  assert.deepEqual(migratedGallery.draft.variantGalleries.map(row => row.photoIds), [[sharedDetail.photoId], [sharedDetail.photoId]]);
  const blueOnly = { ...sharedDetail, variantKeys: [blue.key] };
  const detachedGallery = await request('PUT', oldPath, seller, {
    ...sharedWrite, revision: migratedGallery.draft.revision, photoDetails: [blueOnly], variantGalleries: galleries([blueOnly]),
  });
  assert.equal(detachedGallery.status, 200, JSON.stringify(detachedGallery));
  assert.deepEqual(detachedGallery.draft.variantGalleries.map(row => row.photoIds), [[sharedDetail.photoId], []]);
  t.diagnostic('An older shared photo kept both memberships after migration, and removing it from one gallery preserved the other.');
  t.diagnostic('Custom option names are frozen in the reviewed snapshot. Renaming and reordering preserve offer and variant identities.');
  t.diagnostic('Updated wizard required private price order, alt text, distinct photos, per-variant coverage and Search Tags. Variant gallery membership and order were enforced and audited, and each Listing and its private preview kept its own cover.');
  t.diagnostic('Grouped QC rejected incomplete evidence and a changed offer, rolled back a failed second listing, and returned the same two IDs on concurrent approval.');
  t.diagnostic('Photo upload retries, private access, stale revision rejection and preservation of the earlier photo snapshot passed.');
  t.diagnostic('New approvals pin the six source versions. Free text and cross-check, cross-draft or stale evidence cannot clear QC.');
});

test('categories outside the approved rollout stay pending without a QC decision', {
  skip: !uri && 'requires a dedicated empty loopback MongoDB replica set',
}, async (t) => {
  assert.ok(isCatalogRehearsalUri(uri));
  await mongoose.connect(uri, connectOptions);
  t.after(() => mongoose.disconnect());
  const { createDraft, editDraft, uploadPhoto, submitDraft, reviewDraft } = require('../services/catalogDraftService');
  const seller = new mongoose.Types.ObjectId();
  const payload = {
    clientRequestId: 'pending-categories-1', title: 'Personal electronics bundle',
    description: 'An example that should remain queued until its category policy is approved.',
    category: 'Electronics', sellerSku: 'PENDING', sellingPricePaise: 100, stock: 1, searchKeywords: ['electronics'],
    itemMeasurements: fixtureItemMeasurements,
  };
  const draft = await createDraft(seller, payload);
  const photos = [];
  for (const [mimetype, buffer, alt] of [['image/png', pngPhoto, 'Front view'], ['image/webp', webpPhoto, 'Rear view']]) {
    const { id } = await uploadPhoto(seller, draft.id, { revision: String(draft.revision), uploadKey: `pending-photo-${mimetype}`, alt }, { mimetype, buffer });
    photos.push({ photoId: id, alt });
  }
  const gallery = { photoIds: photos.map(photo => photo.photoId), photoDetails: photos };
  const partial = await editDraft(seller, draft.id, { ...payload, revision: draft.revision, ...gallery });
  await assert.rejects(submitDraft(seller, draft.id, { revision: partial.revision }), { statusCode: 400, field: 'packageMeasurements' });
  const ready = await editDraft(seller, draft.id, { ...payload, itemMeasurements: undefined, packageMeasurements: fixturePackageMeasurements, revision: partial.revision, ...gallery });
  assert.deepEqual(ready.itemMeasurements, fixtureItemMeasurements);
  assert.deepEqual(ready.packageMeasurements, fixturePackageMeasurements);
  const submitted = await submitDraft(seller, draft.id, { revision: ready.revision });
  assert.equal(submitted.qcPolicyPending, true);
  await assert.rejects(reviewDraft(new mongoose.Types.ObjectId(), draft.id, {
    outcome: 'approved', revision: submitted.revision, compliance: 'passed',
    sellerEvidence: 'fixture-seller', complianceEvidence: 'fixture-compliance', qualityEvidence: 'fixture-quality',
  }), { statusCode: 409 });
  await assert.rejects(reviewDraft(new mongoose.Types.ObjectId(), draft.id, {
    outcome: 'rejected', revision: submitted.revision, reason: 'Fixture decision for a pending category',
  }), { statusCode: 409 });
  await assert.rejects(reviewDraft(new mongoose.Types.ObjectId(), draft.id, {
    outcome: 'required', revision: submitted.revision, reason: 'Fixture hold for a pending category',
  }), { statusCode: 409 });
  assert.equal(await CatalogQcDecision.countDocuments({ scope: 'draft', subjectId: draft.id }), 0);
  assert.equal((await models.CatalogDraft.findById(draft.id)).status, 'submitted');
});
