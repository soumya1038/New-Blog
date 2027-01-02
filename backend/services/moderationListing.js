const { newIdentity, runCatalogTransaction } = require('./catalogFoundationService');
const { compileListing } = require('./catalogListingCompiler');
const { categoryPayload, canonicalHash, categories, fail } = require('../utils/catalogSchemaRules');
const { getPhysicalTemplate } = require('../utils/catalogCategoryAttributes');
const { classify, legacyTemplates, proposeLegacyType } = require('../utils/marketplaceTaxonomy');
const { parseMeasurements } = require('../utils/catalogMeasurements');
const { MIN_RETURN_WINDOW_DAYS, MAX_OFFER_PINCODES, OFFER_PINCODE } = require('../utils/catalogQcPolicy');
const categoryQc = require('../utils/marketplaceCategoryQc');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { normalizeSellerSku } = require('../utils/catalogSellerSku');
const {
  normalizeVariantAxes,
  categoryVariantOptions,
  optionsForStorage,
} = require('../utils/catalogVariantOptions');
const { createHash } = require('node:crypto');
const { CatalogProduct, CatalogVariant, CatalogOffer, CatalogListing } = require('../models/catalogFoundation');
const {
  ModerationFlag: Flag,
  ModerationWork: Work,
  ModerationSettings: Settings,
  ModerationEvent: Event,
} = require('../models/marketplaceModeration');
const Product = require('../models/Product');
const policy = 'marketplace-physical-v1';
const enabled = () =>
  ['development', 'test'].includes(process.env.NODE_ENV) &&
  !require('../utils/catalogStorage').isCatalogRehearsalConnection(require('mongoose').connection);
const settings = async (session) =>
  (await Settings.findById('default').session(session).lean()) || {
    hours: { low: 48, medium: 24, high: 4, critical: 1 },
    samplePercent: 10,
  };
const deadline = async (severity, session) =>
  new Date(Date.now() + 3600000 * (await settings(session)).hours[severity]);
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const fields =
  'title description listingIdentity specifications warranty countryOfOrigin category tags searchKeywords images imagePublicIds variantListings thumbnail price compareAtPrice currency isFree physical seoTitle seoDescription decoration'.split(
    ' '
  );
const snapshotFields = (product) =>
  JSON.parse(JSON.stringify(pick(product.toObject(), fields), (k, v) => (k === '_id' ? undefined : v)));
const rows = (p) =>
  p.variantListings?.length
    ? p.variantListings.filter((v) => v.active !== false)
    : [
        {
          ...pick(p, ['price', 'compareAtPrice', 'images']),
          stock: p.physical.stock,
          sku: p.physical.sku,
          id: 'default',
        },
      ];
const stock = (p) => rows(p).map((v) => [v.id, v.stock]);
const requestHash = (req) =>
  canonicalHash({
    body: req.body,
    files: Object.fromEntries(
      Object.entries(req.files || {}).map(([name, files]) => [
        name,
        files.map((file) => createHash('sha256').update(file.buffer).digest('hex')),
      ])
    ),
  });
const paise = (n) => {
  if (n == null || n === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(String(n))) fail(400, 'Use positive INR amounts with at most two decimal places.');
  return Math.round(Number(n) * 100);
};
const tidy = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
function declarations(raw) {
  let input;
  try {
    input = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    fail(400, 'Invalid product declarations.');
  }
  if (!input || typeof input !== 'object') fail(400, 'Include product declarations.');
  if (input.templateKey !== undefined && (typeof input.templateKey !== 'string' || input.templateKey.length > 80))
    fail(400, 'Choose a valid product type.');
  const measure = (v) => parseMeasurements(v, 'measurements', 'Physical');
  if (input.rows && (!Array.isArray(input.rows) || input.rows.some((row) => !row || typeof row.id !== 'string')))
    fail(400, 'Invalid offer declarations.');
  const readRow = (row) => ({
    id: tidy(row.id, 120),
    ...(row.categoryDetails != null && { categoryDetails: categoryQc.details(row.categoryDetails) }),
    itemMeasurements: measure(row.itemMeasurements),
    packageMeasurements: measure(row.packageMeasurements),
    floorPricePaise: paise(row.floor),
    alt: Array.isArray(row.alt) ? row.alt.map((v) => tidy(v, 240)) : [],
  });
  const sellingStates = input.sellingStates || [];
  if (
    !Array.isArray(sellingStates) ||
    sellingStates.length > deliveryStates.length ||
    sellingStates.some((s) => !deliveryStates.includes(s))
  )
    fail(400, 'Choose a listed state or territory.');
  const destinationPincodes = pinList(input.destinationPincodes);
  const method = input.method === 'platform_partner' ? 'platform_partner' : 'seller_managed';
  return {
    templateKey: tidy(input.templateKey, 80),
    ...(input.confirmElectronics === true && { confirmElectronics: true }),
    imported: tidy(input.imported, 12),
    method,
    dispatchPincode: tidy(input.dispatchPincode, 10),
    destinationPincodes: method === 'seller_managed' ? destinationPincodes : [],
    sellingStates: [...new Set(sellingStates)].sort(),
    dispatch: tidy(input.dispatch, 2),
    contents: tidy(input.contents, 500),
    packageKind: tidy(input.packageKind, 16),
    domestic: input.domestic === true,
    brand: tidy(input.brand, 100),
    manufacturer: tidy(input.manufacturer, 150),
    identifier: tidy(input.identifier, 100),
    condition: tidy(input.condition, 80),
    rows: Array.isArray(input.rows) ? input.rows.map(readRow) : [],
  };
}
function pinList(value) {
  const pins =
    typeof value === 'string'
      ? value
          .trim()
          .split(/[\s,]+/)
          .filter(Boolean)
      : value || [];
  if (
    !Array.isArray(pins) ||
    pins.length > MAX_OFFER_PINCODES ||
    pins.some((v) => typeof v !== 'string' || !OFFER_PINCODE.test(v))
  )
    fail(400, 'Enter up to 256 six-digit destination PINs.');
  return [...new Set(pins)].sort();
}
function variantAxes(product, template, key) {
  if (!product.variantListings.length) return [];
  const category = product.category[0];
  const known = template?.axes || categoryVariantOptions[category.trim().toLowerCase()] || [];
  const variants = rows(product);
  const names = Object.keys(variants[0].values || {});
  if (!names.length || variants.some((v) => Object.keys(v.values || {}).length !== names.length))
    fail(400, 'Check variant option names.');
  const axes = names.map((name) => {
    const field = known.find((f) => [f.key, f.label].some((v) => v.toLowerCase() === name.trim().toLowerCase()));
    const values = [...new Set(variants.map((v) => v.values[name]))];
    return {
      key: field?.key || 'custom_' + canonicalHash(name).slice(0, 32),
      label: name,
      values: field?.type === 'number' ? values.map(Number) : values,
    };
  });
  if (categoryQc.categoryPlan(product.category)) normalizeVariantAxes(category, axes, key || undefined, true);
  return axes;
}
function compile(productId, revision, p, d) {
  if (!p.category?.length || p.category.some((c) => !c.trim()) || p.currency !== 'INR')
    fail(400, 'Select a category and INR.');
  if (p.isFree && p.price !== 0) fail(400, 'A free listing must have a zero selling price.');
  if (
    !p.countryOfOrigin ||
    !['yes', 'no'].includes(d.imported) ||
    !d.contents ||
    !['single', 'multipack', 'bundle'].includes(d.packageKind) ||
    !/^[A-Z]{2}$/.test(d.dispatch)
  )
    fail(400, 'Complete origin, dispatch and package declarations.');
  const plan = categoryQc.categoryPlan(p.category);
  const rule = plan && categoryQc.rules[plan.category];
  const template = getPhysicalTemplate(p.category[0], d.templateKey || undefined);
  const categoryKey = [...categories].find(([, v]) => v.templateKey === d.templateKey)?.[0] || 'regular';
  const derived = template ? classify(p.category, d.templateKey, p.specifications) : null;
  if (p.catalogue !== undefined && canonicalHash(p.catalogue) !== canonicalHash(derived))
    fail(400, 'Catalogue details changed. Request a fresh revision.');
  const attrs = derived?.attributes || {};
  const payload = {
    ...categoryPayload(template || { label: 'Physical product', fields: [], axes: [] }),
    policyVersion: policy,
  };
  const schema = { categoryKey, version: 1, payload, payloadHash: canonicalHash(payload) };
  const claims = Object.entries({ title: p.title, description: p.description, ...attrs }).map(
    ([field, value]) => ({ id: field, field, value, source: 'seller_confirmed' })
  );
  const variants = rows(p);
  if (!variants.length || variants.length > 8) fail(400, 'Select one to eight enabled offers.');
  if (rule && (new Set(d.rows.map(r => r.id)).size !== d.rows.length ||
      new Set(variants.map(v => v.id)).size !== variants.length))
    fail(400, 'Each category declaration must identify a unique offer.');
  const axes = variantAxes(p, template, d.templateKey);
  if (
    p.variantListings.length &&
    (!variants.some((v) => v.price === p.price) || variants.some((v) => v.price < p.price))
  )
    fail(400, 'Use the lowest enabled variant price as the product price.');
  if (
    !Number.isSafeInteger(p.physical.minimumOrderQuantity) ||
    p.physical.minimumOrderQuantity < 1 ||
    !Number.isSafeInteger(p.physical.estimatedDeliveryDays) ||
    p.physical.estimatedDeliveryDays < 1 ||
    paise(p.physical.shippingFee) == null
  )
    fail(400, 'Check minimum quantity and shipping terms.');
  const photos = [];
  const offers = variants.map((v) => {
    const info = d.rows.find((r) => r.id === v.id);
    if (rule) categoryQc.requireDetails(rule, info);
    if (!info || !v.images?.length || info.alt.length !== v.images.length || info.alt.some((a) => !a))
      fail(400, 'Give each enabled offer a photo and describe each photo.');
    v.images.forEach((url, i) => photos.push({ url, alt: info.alt[i], variantId: v.id }));
    const options = Object.fromEntries(
      axes.map((axis) => [
        axis.key,
        typeof axis.values[0] === 'number' ? Number(v.values[axis.label]) : v.values[axis.label],
      ])
    );
    return {
      ...info,
      key: axes.length ? canonicalHash(options) : 'default',
      variantId: v.id,
      options,
      stock: v.stock,
      sellerSku: v.sku,
      sellingPricePaise: paise(v.price),
      mrpPaise: paise(v.compareAtPrice),
      returnWindowDays: p.physical.returnWindowDays,
    };
  });
  if (photos.length > 8 || new Set(photos.map((v) => v.url)).size < 2)
    fail(400, 'Use two to eight gallery photos in total.');
  const listing = {
    axes,
    offers,
    photos,
    variantGalleries: offers.map((o) => ({
      variantKey: o.key,
      photoIds: photos.filter((v) => v.variantId === o.variantId).map((v) => v.url),
    })),
    searchKeywords: p.searchKeywords,
  };
  const result = compileListing({
    schema,
    current: true,
    draftId: String(productId),
    revision,
    claims,
    asOf: new Date(),
    listing,
  });
  if (!result.eligible) fail(400, result.diagnostics.map((v) => v.field + ' — ' + v.explanation).join(' '));
  return { compilation: result.snapshot, schemaHash: schema.payloadHash, attrs, ...(rule && { categoryRule: rule }) };
}
function blocks(snapshot) {
  const { product: p, declarations: d } = snapshot;
  const reasons = [];
  if (d.packageKind !== 'single') reasons.push('Only a verified single item can be approved in this rollout.');
  if (!categoryQc.categoryPlan(p.category)) reasons.push('Category outside the approved rollout.');
  else if (!categoryQc.matchesRule(snapshot)) reasons.push('Category rules changed. Request a revision.');
  if (!/^(india|in)$/i.test(p.countryOfOrigin) || d.imported !== 'no')
    reasons.push('Only India-made, non-imported goods are eligible.');
  if (!d.domestic || d.dispatch !== 'IN' || p.physical.shippingZones.some((z) => !/^(india|in)$/i.test(z)))
    reasons.push('Confirm domestic dispatch and delivery.');
  if (!OFFER_PINCODE.test(d.dispatchPincode) || (d.method === 'seller_managed' && !d.destinationPincodes.length))
    reasons.push('Dispatch PIN and verified destination coverage required.');
  try {
    const current = compile(snapshot.id, snapshot.revision, p, d);
    if (
      snapshot.schemaHash !== current.schemaHash ||
      canonicalHash(snapshot.attrs || {}) !== canonicalHash(current.attrs) ||
      canonicalHash(snapshot.compilation) !== canonicalHash(current.compilation)
    )
      reasons.push('Product template changed. Request a revision.');
  } catch (err) {
    if (!err.statusCode) throw err;
    reasons.push('The current listing rules require a new submission.');
  }
  return reasons;
}
const audit = (f, actor, action, detail, session) =>
  new Event({
    eventKey: [f.id, f.__v, action].join(':'),
    actor,
    action,
    productId: f.productId,
    flagId: f._id,
    revision: f.revision,
    policyReference: f.policyReference,
    fingerprint: f.fingerprint,
    detail,
  }).save({ session });
// Legacy records remain live and unmanaged until the normal evidence-backed
// publication transaction succeeds. Bind the proposal to the actual sale terms.
const correctionFields = {
  title_too_short: 'title', description_too_short: 'description', origin_required: 'countryOfOrigin',
  search_keywords_required: 'searchKeywords', return_window_required: 'returnWindowDays',
};
function completeLegacy(p, check, corrections = {}) {
  const allowed = check.blockers.map(key => correctionFields[key]);
  if (!corrections || Object.getPrototypeOf(corrections) !== Object.prototype ||
      Object.keys(corrections).some(key => !allowed.includes(key)))
    fail(400, 'Only supply the requested listing corrections.');
  if (allowed.some(key => !Object.hasOwn(corrections, key))) fail(409, 'Complete the missing listing details first.');
  for (const key of allowed) {
    const value = corrections[key];
    if (key === 'searchKeywords') {
      p.searchKeywords = require('../utils/productSearchKeywords').normalizeSearchKeywords(value);
      if (!p.searchKeywords?.length) fail(400, 'Enter at least one search tag.');
    } else if (key === 'returnWindowDays') {
      if (!Number.isSafeInteger(value) || value < MIN_RETURN_WINDOW_DAYS)
        fail(400, 'Enter a return window of at least seven whole days.');
      p.physical.returnWindowDays = value;
    } else {
      const [min, max] = { title: [10, 200], description: [50, 6000], countryOfOrigin: [1, 100] }[key];
      if (typeof value !== 'string' || value.trim().length < min || value.length > max)
        fail(400, 'Check the requested ' + key + '.');
      p[key] = value.trim();
    }
  }
}

function legacyCheck(doc) {
  if (!doc || doc.type !== 'physical' || doc.status !== 'active' || doc.qcManaged ||
      doc.qcApproval || doc.qcBlocked || doc.qcDraftRevision || doc.qcValidUntil)
    fail(409, 'Only active, unreviewed physical products can enter this review.');
  const p = snapshotFields(doc);
  // Bind a pre-existing direct listing's type to the review without changing
  // the version of older untyped submissions.
  if (doc.catalogue?.templateKey) p.templateKey = doc.catalogue.templateKey;
  return { ...legacyRequirements(p), version: canonicalHash([doc.id, String(doc.sellerId), p]) };
}

function legacyRequirements(p) {
  const blockers = [];
  const plan = categoryQc.categoryPlan(p.category, true);
  if (!plan) blockers.push('category_outside_rollout');
  if (!p.title || p.title.trim().length < 10) blockers.push('title_too_short');
  if (!p.description || p.description.trim().length < 50) blockers.push('description_too_short');
  if (!p.countryOfOrigin) blockers.push('origin_required');
  if (!p.searchKeywords?.length) blockers.push('search_keywords_required');
  if (!Number.isSafeInteger(p.physical?.returnWindowDays) || p.physical.returnWindowDays < MIN_RETURN_WINDOW_DAYS)
    blockers.push('return_window_required');
  const photos = rows(p).flatMap(v => v.images || []);
  if (new Set(photos).size < 2 || photos.length > 8) blockers.push('gallery_required');
  return { blockers, category: plan?.category, reclassify: !!plan?.reclassify };
}

async function legacyReview(id, sellerId, body) {
  if (!enabled()) fail(409, 'Marketplace review is unavailable.');
  const product = await Product.findOne({ _id: id, sellerId }).select('+searchKeywords');
  if (!product) fail(404, 'Product not found.');
  if (body === undefined) {
    const check = legacyCheck(product);
    const work = await Work.findOne({ _id: id, sellerId }).select('current revision').lean();
    const review = work?.current && await Flag.findById(work.current).select('status').lean();
    if (review && review.status !== 'resolved') check.blockers.push('in_review');
    if (check.blockers.some(key => !correctionFields[key])) return { ...check, revision: work?.revision || 0 };
    const { title, description, countryOfOrigin, images, variantListings, price, physical, specifications } = snapshotFields(product);
    const templateKey = product.catalogue?.templateKey || '';
    return { ...check, revision: work?.revision || 0,
      templates: legacyTemplates(check.category, specifications, templateKey),
      corrections: check.blockers.map(key => correctionFields[key]),
      product: { title, description, countryOfOrigin, images, price, templateKey, stock: physical.stock, returnWindowDays: physical.returnWindowDays,
        variants: variantListings.filter(v => v.active !== false).map(v => pick(v, ['id', 'values', 'images', 'price', 'stock'])) } };
  }
  if (!body || body.confirmed !== true || typeof body.version !== 'string' ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 || typeof body.requestKey !== 'string' ||
      Object.keys(body).some(k => !['confirmed', 'requestKey', 'revision', 'version', 'declarations', 'corrections', 'catalogueAttributes'].includes(k)))
    fail(400, 'Confirm the current product and include only its QC declarations.');
  const result = await stage(product, { ...body, status: 'submitted' }, false,
    canonicalHash({ legacy: id, body }), true);
  return { submitted: true, replay: !!result.replay };
}

async function stage(doc, body, creating, payloadHash, legacy = false) {
  if (!enabled()) fail(409, 'Marketplace review is unavailable.');
  const submit = ['submitted', 'active'].includes(body.status);
  if (!submit && body.status !== 'draft') fail(400, 'Save a draft or submit for QC.');
  const key = String(body.requestKey || '');
  if (!/^[\w-]{12,80}$/.test(key)) fail(400, 'A submission key is required.');
  const p = snapshotFields(doc);
  p.physical.minimumOrderQuantity ??= 1;
  p.physical.shippingFee ??= 0;
  p.physical.estimatedDeliveryDays ??= 7;
  p.physical.shippingZones ??= [];
  if (doc.$isValid('price') === false || doc.$isValid('physical') === false)
    fail(400, 'Invalid price or physical details.');
  const d = declarations(body.declarations);
  if (legacy && doc.catalogue?.templateKey) {
    if (d.templateKey && d.templateKey !== doc.catalogue.templateKey)
      fail(400, 'Edit the product type before requesting verification.');
    d.templateKey = doc.catalogue.templateKey;
  }
  if (body.templateKey !== undefined && body.templateKey !== d.templateKey)
    throw Object.assign(new Error('Select the same product type in the listing and verification step.'),
      { statusCode: 400, field: 'category' });
  if (!legacy) p.catalogue = d.templateKey ? classify(p.category, d.templateKey, p.specifications, !submit) : null;
  // The same values must reach the reviewer and the approved storefront.
  if (p.listingIdentity) {
    const { brand, manufacturer, condition, identifier } = p.listingIdentity;
    for (const [key, value] of Object.entries({ brand, manufacturer, condition, identifier: identifier?.value })) {
      if (value === undefined) continue;
      if (d[key] && tidy(d[key], 150).replace(/\s+/g, ' ').normalize('NFC') !== value)
        fail(400, 'Product identity does not match the verification details.');
      d[key] = value;
    }
  }
  const hash = payloadHash || canonicalHash({ p, d, submit });
  const eventKey = 'submission:' + doc.sellerId + ':' + key;
  // An unsubmitted draft has no moderation record. It can be saved before the review store is provisioned.
  if (!submit && (creating || doc.qcDraftRevision)) {
    if (creating) doc._id = canonicalHash(eventKey).slice(0, 24);
    return runCatalogTransaction(async (session) => {
      const existing = await Product.findById(doc._id).select('+qcDraft').session(session);
      if (
        existing?.qcDraft?.key === key &&
        existing.sellerId.equals(doc.sellerId) &&
        existing.qcDraft.hash === hash
      )
        return { product: existing, submitted: false, replay: true };
      if (
        creating
          ? existing
          : !existing?.qcManaged ||
            existing.status !== 'draft' ||
            !existing.sellerId.equals(doc.sellerId) ||
            !existing.qcDraft ||
            existing.qcDraftRevision !== Number(body.revision)
      )
        fail(409, 'Draft changed. Load the latest version before saving.');
      const draft = existing || doc;
      draft.set(p);
      draft.status = 'draft';
      draft.qcDraftRevision = (draft.qcDraftRevision || 0) + 1;
      draft.qcDraft = { key, hash, revision: draft.qcDraftRevision, declarations: d };
      await draft.save({ session });
      return { product: draft, submitted: false };
    });
  }
  await require('./moderationStorage').requireStorage();
  return runCatalogTransaction(async (session) => {
    const receipt = await Event.findOne({ eventKey }).session(session);
    if (receipt) {
      if (
        receipt.fingerprint !== hash ||
        receipt.detail.creating !== creating ||
        (!creating && !receipt.productId.equals(doc._id))
      )
        fail(409, 'Submission key already used. Reload the draft.');
      return {
        product: await Product.findById(receipt.productId).session(session),
        replay: true,
        submitted: submit,
      };
    }
    const live = creating ? doc : await Product.findById(doc._id).select('+searchKeywords').session(session);
    let work = !creating && (await Work.findOne({ _id: doc._id, sellerId: doc.sellerId }).session(session));
    if (legacy) {
      const check = legacyCheck(live);
      if (check.blockers.some(key => !correctionFields[key]) || check.version !== body.version || legacyCheck(doc).version !== body.version ||
          work?.published || (work?.revision || 0) !== body.revision)
        fail(409, 'Resolve the inventory checks and reload the latest product before submitting.');
      completeLegacy(p, check, body.corrections);
      if (!(await require('./moderationEvidence').eligibility(doc.sellerId, session)).ready)
        fail(409, 'Complete seller verification and payout details before submitting.');
      if (check.reclassify) {
        if (!d.confirmElectronics) fail(400, 'Confirm this is an electronic product before requesting reclassification.');
        p.category = [check.category];
      }
      proposeLegacyType(p, d.templateKey, body.catalogueAttributes, live.catalogue?.templateKey);
      work ||= new Work({ _id: doc._id, sellerId: doc.sellerId, revision: 0 });
    } else if (creating) {
      work = new Work({ _id: doc._id, sellerId: doc.sellerId, revision: 0 });
    } else if (
      !work &&
      live?.status === 'draft' &&
      live.sellerId.equals(doc.sellerId) &&
      live.qcDraftRevision &&
      live.qcDraftRevision === Number(body.revision)
    ) {
      work = new Work({ _id: doc._id, sellerId: doc.sellerId, revision: live.qcDraftRevision });
      live.set('qcDraft', undefined);
      live.markModified('qcDraft');
      live.qcDraftRevision = undefined;
    } else if (!work || work.revision !== Number(body.revision))
      fail(409, 'Listing changed. Reload it before editing.');
    const old = work.current && (await Flag.findById(work.current).session(session));
    if (old && old.status !== 'resolved') fail(409, 'This revision is already in review.');
    if ((!legacy && !live?.qcManaged) || live.status === 'archived') fail(409, 'Listing unavailable.');
    if (!creating && work.published && JSON.stringify(stock(live)) !== body.baseStock)
      fail(409, 'Stock changed. Reload current stock before saving.');
    if (p.variantListings?.length) {
      p.physical.stock = rows(p).reduce((sum, v) => sum + v.stock, 0);
      for (const row of p.variantListings)
        if (!row.sku) row.sku = 'SKU-' + canonicalHash([live.id, row.id]).slice(0, 16);
    } else if (!p.physical.sku) p.physical.sku = 'SKU-' + live.id;
    work.requestKey = key;
    work.requestHash = hash;
    work.revision++;
    work.declarations = d;
    work.proposal = p;
    work.baseStock = stock(live);
    work.current = undefined;
    if (!work.published && !legacy) {
      live.set(p);
      live.status = 'draft';
      await live.save({ session });
    }
    if (submit) {
      const result = compile(live.id, work.revision, p, d);
      const ids = work.identities || { product: newIdentity('LKP'), variants: [] };
      for (const offer of result.compilation.listing.offers) {
        const existing = ids.variants.find((v) => v.id === offer.variantId);
        if (existing && existing.key !== offer.key) fail(409, 'Variant identity changed.');
        if (!existing)
          ids.variants.push({
            id: offer.variantId,
            key: offer.key,
            variant: newIdentity('LKV'),
            offer: newIdentity('LKO'),
          });
      }
      work.identities = ids;
      work.markModified('identities');
      const snapshot = {
        id: live.id,
        ...(legacy && { legacyVersion: body.version, originalCategories: [...live.category] }),
        revision: work.revision,
        product: p,
        declarations: d,
        identities: ids,
        baseStock: stock(live),
        ...result,
      };
      const flag = await new Flag({
        flagType: blocks(snapshot).length ? 'compliance_doc' : 'qc_review',
        tier: 'junior',
        severity: 'medium',
        sellerId: live.sellerId,
        productId: live._id,
        revision: work.revision,
        policyReference: policy,
        title: p.title,
        status: 'pending',
        source: result.compilation.categoryKey,
        snapshot,
        fingerprint: canonicalHash(snapshot),
        slaDeadline: await deadline('medium', session),
      }).save({ session });
      work.current = flag._id;
      await audit(flag, live.sellerId, 'submitted', legacy ? { legacy: true } : {}, session);
    }
    await work.save({ session });
    await new Event({
      eventKey,
      actor: doc.sellerId,
      action: submit ? 'submit_receipt' : 'save',
      productId: work._id,
      revision: work.revision,
      fingerprint: hash,
      detail: { creating },
    }).save({ session });
    return { product: live, submitted: submit };
  });
}

async function publish(f, work, decision, evidence, session) {
  const { product: p, declarations: d, identities: ids, compilation, attrs, baseStock } = f.snapshot;
  let live = await Product.findById(f.productId).select('+searchKeywords').session(session);
  if (f.snapshot.legacyVersion) {
    if (work.published || !live?.sellerId.equals(f.sellerId) || legacyCheck(live).version !== f.snapshot.legacyVersion)
      fail(409, 'Legacy listing changed. Request a fresh submission.');
    // qcManaged is immutable for normal edits. Only promote the same record here,
    // inside the transaction that creates the first approved Offer and Listing.
    const promoted = await Product.collection.updateOne(
      { _id: live._id, sellerId: f.sellerId, status: 'active', qcManaged: { $ne: true } },
      { $set: { qcManaged: true }, $inc: { __v: 1 } }, { session }
    );
    if (promoted.modifiedCount !== 1) fail(409, 'Legacy listing changed.');
    live = await Product.findById(f.productId).select('+searchKeywords').session(session);
  }
  if (
    !live?.qcManaged ||
    live.status === 'archived' ||
    !live.sellerId.equals(f.sellerId) ||
    canonicalHash(stock(live)) !== canonicalHash(baseStock)
  )
    fail(409, 'Stock or ownership changed. Request a fresh submission.');
  await require('./offerCampaignPricing').checkPublication(live, session);
  const product = {
    title: p.title,
    description: p.description,
    legacyCategory: p.category[0],
    type: 'physical',
    templateKey: d.templateKey || null,
    categoryAttributes: attrs,
  };
  if (!work.published) await new CatalogProduct({ ...ids.product, ...product }).save({ session });
  else
    await CatalogProduct.updateOne({ _id: ids.product._id }, { $set: product }, { session, runValidators: true });
  const references = [];
  for (const row of compilation.listing.offers) {
    const identity = ids.variants.find((v) => v.id === row.variantId);
    const offer = {
      sellingPricePaise: row.sellingPricePaise,
      mrpPaise: row.mrpPaise,
      stock: row.stock,
      returnWindowDays: row.returnWindowDays,
      floorPricePaise: row.floorPricePaise,
      sellerSku: row.sellerSku,
      sellerSkuKey: normalizeSellerSku(row.sellerSku),
      packageMeasurements: row.packageMeasurements,
    };
    if (!(await CatalogVariant.exists({ _id: identity.variant._id }).session(session))) {
      await new CatalogVariant({
        ...identity.variant,
        productId: ids.product._id,
        key: row.key,
        optionValues: optionsForStorage(row.options),
        itemMeasurements: row.itemMeasurements,
      }).save({ session });
      await new CatalogOffer({
        ...identity.offer,
        ...offer,
        productId: ids.product._id,
        variantId: identity.variant._id,
        currency: 'INR',
        sellerId: f.sellerId,
      }).save({ session });
    } else {
      await require('./catalogPromotionService').requireOfferPromotionUnlocked(identity.offer._id, session);
      await CatalogVariant.updateOne(
        { _id: identity.variant._id },
        { $set: { itemMeasurements: row.itemMeasurements } },
        { session, runValidators: true }
      );
      const updated = await CatalogOffer.updateOne(
        { _id: identity.offer._id, sellerId: f.sellerId },
        { $set: offer },
        { session, runValidators: true }
      );
      if (!updated.matchedCount) fail(409, 'Missing catalog offer.');
    }
    const listing = await new CatalogListing({
      ...newIdentity('LKL'),
      offerId: identity.offer._id,
      version: f.revision,
      slug: live.slug,
      searchKeywords: p.searchKeywords,
      origin: { countryCode: 'IN', importedStock: false },
      delivery: {
        dispatchCountryCode: 'IN',
        scope: 'domestic_only',
        method: d.method,
        dispatchPincode: d.dispatchPincode,
        sellingStates: d.sellingStates,
        destinationPincodes: d.destinationPincodes,
      },
      verifiedDelivery: evidence.coverage,
      packageContents: { kind: 'single' },
      approval: {
        source: 'marketplace_qc',
        policyVersion: policy,
        decisionId: decision._id,
        fingerprint: f.fingerprint,
      },
    }).save({ session });
    references.push({ variantId: row.variantId, listingId: listing._id, publicId: listing.publicId });
  }
  live.set(p);
  live.status = 'active';
  live.qcApproval = f._id;
  live.qcValidUntil = evidence.validUntil;
  live.qcBlocked = false;
  live.qcSellerPaused = undefined;
  live.transparentThumbnail = '';
  live.backgroundRemovalStatus = 'skipped';
  await live.save({ session });
  work.published = f._id;
  work.proposal = undefined;
  await work.save({ session });
  return references;
}
async function archive(product) {
  if (!enabled()) fail(409, 'Marketplace review is unavailable.');
  if (product.qcDraftRevision) {
    const result = await Product.updateOne(
      { _id: product._id, sellerId: product.sellerId, status: 'draft', qcDraftRevision: product.qcDraftRevision },
      { $set: { status: 'archived' } }
    );
    if (!result.modifiedCount) fail(409, 'Draft changed. Reload before archiving.');
    return;
  }
  return runCatalogTransaction(async (session) => {
    const work = await Work.findById(product._id).session(session);
    if (!work || !work.sellerId.equals(product.sellerId)) fail(404, 'Listing unavailable.');
    const flag = work.current && (await Flag.findById(work.current).session(session));
    if (flag && flag.status !== 'resolved') fail(409, 'Wait for the open review before archiving.');
    const current = await Product.findById(product._id).session(session);
    if (!current || !current.sellerId.equals(product.sellerId)) fail(409, 'Listing changed.');
    await require('./offerCampaignPricing').checkPublication(current, session);
    await Product.updateOne({ _id: product._id }, { $set: { status: 'archived' } }, { session });
    work.current = undefined;
    work.revision++;
    await work.save({ session });
  });
}
module.exports = {
  legacyRequirements,
  legacyReview,
  enabled,
  settings,
  deadline,
  policy,
  blocks,
  audit,
  stage,
  publish,
  rows,
  stock,
  snapshotFields,
  archive,
  requestHash,
  pinList,
};
