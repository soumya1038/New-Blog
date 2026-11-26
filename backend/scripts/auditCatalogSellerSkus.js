const mongoose = require('mongoose');
const Product = require('../models/Product');
const { CatalogOffer, CatalogDraft, LegacyCatalogLink } = require('../models/catalogFoundation');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');

const MAX_ROWS = 10000;
const AUDIT_URI = 'CATALOG_SKU_AUDIT_MONGODB_URI';
const normalizeSku = value => value.trim().normalize('NFC').toLowerCase();

function summarizeSellerSkus({ products, offers, links, drafts }) {
  const byLegacyId = new Map();
  const linkedOffers = new Set(links.map(row => row.offerId));
  const attachedOffers = new Set(drafts.flatMap(row => row.variantOfferIds?.length ? row.variantOfferIds : [row.offerId]));
  const groups = new Map();
  const findings = {
    products: products.length, offers: offers.length, scannedSkus: 0, missingSku: 0, invalidSku: 0, invalidSeller: 0,
    legacyVariantProducts: 0, legacyVariantParentsWithSku: 0, detachedOffers: 0, matchingCopies: 0,
    mismatchedLinks: 0, missingLinkEndpoints: 0, duplicateGroups: 0, duplicateGroupsRequiringDetachedOffer: 0,
  };
  const addSku = (sellerId, value, detached = false) => {
    if (++findings.scannedSkus > MAX_ROWS) throw new Error('Audit limit reached');
    if (!mongoose.isObjectIdOrHexString(sellerId)) { findings.invalidSeller += 1; return; }
    if (value == null || (typeof value === 'string' && !value.trim())) { findings.missingSku += 1; return; }
    if (typeof value !== 'string' || value.trim().length > 80 || /[\x00-\x1f\x7f]/.test(value)) {
      findings.invalidSku += 1;
      return;
    }
    const key = JSON.stringify([String(sellerId).toLowerCase(), normalizeSku(value)]);
    const counts = groups.get(key) ?? { total: 0, attached: 0 };
    counts.total += 1;
    if (!detached) counts.attached += 1;
    groups.set(key, counts);
    return key;
  };

  for (const product of products) {
    if (Array.isArray(product.variantListings) && product.variantListings.length) {
      findings.legacyVariantProducts += 1;
      if (typeof product.physical?.sku === 'string' && product.physical.sku.trim()) findings.legacyVariantParentsWithSku += 1;
      for (const variant of product.variantListings) addSku(product.sellerId, variant?.sku);
    } else {
      byLegacyId.set(String(product._id), addSku(product.sellerId, product.physical?.sku));
    }
  }

  const offersById = new Map();
  for (const offer of offers) {
    const detached = !attachedOffers.has(offer._id) && !linkedOffers.has(offer._id);
    if (detached) findings.detachedOffers += 1;
    offersById.set(offer._id, addSku(offer.sellerId, offer.sellerSku, detached));
  }

  const linksByOffer = new Map();
  for (const link of links) linksByOffer.set(link.offerId, (linksByOffer.get(link.offerId) ?? 0) + 1);
  for (const link of links) {
    const legacyId = String(link._id);
    if (!byLegacyId.has(legacyId) || !offersById.has(link.offerId)) { findings.missingLinkEndpoints += 1; continue; }
    const key = byLegacyId.get(legacyId);
    if (linksByOffer.get(link.offerId) !== 1 || !key || key !== offersById.get(link.offerId)) {
      findings.mismatchedLinks += 1;
      continue;
    }
    const counts = groups.get(key);
    counts.total -= 1;
    counts.attached -= 1;
    findings.matchingCopies += 1;
  }

  for (const { total, attached } of groups.values()) {
    if (total > 1) findings.duplicateGroups += 1;
    if (total > 1 && attached < 2) findings.duplicateGroupsRequiringDetachedOffer += 1;
  }
  return findings;
}

async function run() {
  const uri = process.env[AUDIT_URI];
  if (!isCatalogRehearsalUri(uri)) {
    console.error(`Set ${AUDIT_URI} to a read-only connection for the dedicated loopback catalog rehearsal database.`);
    process.exitCode = 1;
    return;
  }
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    const output = await client.withSession(session => session.withTransaction(async () => {
      const read = async (model, filter, projection, rowWeight = () => 1) => {
        const cursor = db.collection(model.collection.name).find(filter, { projection, session }).batchSize(100).maxTimeMS(5000);
        const rows = [];
        let count = 0;
        for await (const row of cursor) {
          count += rowWeight(row);
          if (count > MAX_ROWS) throw new Error('Audit limit reached');
          rows.push(row);
        }
        return rows;
      };
      return summarizeSellerSkus({
        products: await read(Product, { type: 'physical' }, { sellerId: 1, 'physical.sku': 1, 'variantListings.sku': 1 },
          product => Math.max(1, Array.isArray(product.variantListings) ? product.variantListings.length : 0)),
        offers: await read(CatalogOffer, {}, { sellerId: 1, sellerSku: 1 }),
        links: await read(LegacyCatalogLink, {}, { offerId: 1 }),
        drafts: await read(CatalogDraft, {}, { offerId: 1, variantOfferIds: 1 }),
      });
    }, { readConcern: { level: 'snapshot' } }));
    console.log(JSON.stringify({ mode: 'read-only', ...output }));
  } finally {
    await client.close();
  }
}

if (require.main === module) run().catch(error => {
  console.error(error.message === 'Audit limit reached'
    ? `Audit exceeded ${MAX_ROWS} records. No counts were returned.` : 'Catalog SKU audit could not complete.');
  process.exitCode = 1;
});

module.exports = { summarizeSellerSkus };
