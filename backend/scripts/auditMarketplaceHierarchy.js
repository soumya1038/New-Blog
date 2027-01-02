// Counts only. This tool has no update mode and does not start server jobs.
const mongoose = require('mongoose');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { legacyRequirements, policy } = require('../services/moderationListing');
const { ModerationFlag, ModerationWork } = require('../models/marketplaceModeration');
const { canonicalHash } = require('../utils/catalogSchemaRules');
const { classify } = require('../utils/marketplaceTaxonomy');

// An inventory report is never an authorization to sell. Do not project from
// pending proposals, seller text, a past decision or an expired approval.
function assessment(p, flag, open, now) {
  if (p.status !== 'active') return { state: 'inactive' };
  if (open) return { state: 'reviewOpen' };
  if (p.qcManaged !== true) {
    if (p.qcApproval || p.qcBlocked || p.qcDraftRevision || p.qcValidUntil) return { state: 'checkRecord' };
    const { blockers, reclassify } = legacyRequirements(p);
    return { state: 'sellerReview', blockers, reclassify };
  }
  if (p.qcBlocked !== false || !(p.qcValidUntil > now)) return { state: 'hold' };
  if (!flag || !flag._id.equals(p.qcApproval) || !flag.sellerId.equals(p.sellerId) ||
      !flag.productId.equals(p._id) || flag.status !== 'resolved' || flag.outcome !== 'approve' ||
      flag.policyReference !== policy || !flag.snapshot || canonicalHash(flag.snapshot) !== flag.fingerprint)
    return { state: 'checkRecord' };
  const key = flag.snapshot.declarations?.templateKey;
  if (!key) return { state: p.catalogue ? 'checkRecord' : 'general' };
  try {
    const approved = flag.snapshot.product;
    const path = classify(approved.category, key, approved.specifications);
    if (canonicalHash(path) !== canonicalHash(classify(p.category, key, p.specifications)) ||
        canonicalHash(path.attributes) !== canonicalHash(flag.snapshot.attrs || {}) ||
        (approved.catalogue && canonicalHash(path) !== canonicalHash(approved.catalogue)))
      return { state: 'checkRecord' };
    if (!p.catalogue) return { state: 'needsProjectionReview' };
    return { state: canonicalHash(path) === canonicalHash(p.catalogue) ? 'linked' : 'checkRecord' };
  } catch (error) {
    if (error.statusCode !== 400) throw error;
    return { state: 'checkRecord' };
  }
}

async function audit(connection) {
  const summary = { physical: 0, states: {}, confirmElectronics: 0, missing: {}, expired: 0, blocked: 0 };
  const increment = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };
  const now = new Date();
  const db = connection.db;
  return connection.getClient().withSession({ snapshot: true }, async session => {
    const options = { session, maxTimeMS: 4000 };
    const products = db.collection('products').find({ type: 'physical' }, {
      ...options, batchSize: 50, limit: 1001,
      projection: { status: 1, sellerId: 1, category: 1, catalogue: 1, specifications: 1, qcManaged: 1,
        qcApproval: 1, qcBlocked: 1, qcValidUntil: 1, qcDraftRevision: 1, title: 1, description: 1,
        images: 1, 'variantListings.images': 1, 'variantListings.active': 1, 'physical.returnWindowDays': 1,
        countryOfOrigin: 1, searchKeywords: { $slice: 1 } },
    });
    while (await products.hasNext()) {
      const batch = [];
      while (batch.length < 50 && await products.hasNext()) batch.push(await products.next());
      if (summary.physical + batch.length > 1000) throw new Error('Inventory exceeds audit limit');
      const work = await db.collection(ModerationWork.collection.name).find(
        { _id: { $in: batch.map(p => p._id) } }, { ...options, projection: { current: 1 } }).toArray();
      const current = new Map(work.map(w => [String(w._id), w.current]));
      const ids = batch.flatMap(p => [p.qcApproval, current.get(String(p._id))]).filter(Boolean);
      const flags = await db.collection(ModerationFlag.collection.name).find({ _id: { $in: ids } }, {
        ...options, projection: { status: 1, outcome: 1, sellerId: 1, productId: 1, policyReference: 1,
          snapshot: 1, fingerprint: 1 },
      }).toArray();
      const byId = new Map(flags.map(f => [String(f._id), f]));
      for (const p of batch) {
        const pending = current.get(String(p._id));
        const open = pending && byId.get(String(pending))?.status !== 'resolved';
        const result = assessment(p, byId.get(String(p.qcApproval)), open, now);
        summary.physical++;
        increment(summary.states, result.state);
        if (p.qcBlocked) summary.blocked++;
        if (p.qcValidUntil && p.qcValidUntil <= now) summary.expired++;
        if (result.reclassify) summary.confirmElectronics++;
        for (const issue of result.blockers || []) increment(summary.missing, issue);
      }
    }
    return summary;
  });
}

async function main() {
  const env = require('dotenv').parse(readFileSync(resolve(__dirname, '../.env')));
  if (process.argv.length !== 3 || process.argv[2] !== '--check-development' ||
      process.env.NODE_ENV === 'production' || env.NODE_ENV !== 'development' ||
      new URL(env.MONGODB_URI).pathname !== '/modern-blog' ||
      [env.OFFER_CAMPAIGNS_ENABLED, env.RAZORPAYX_AUTO_PAYOUTS].some(v => v && v !== 'false'))
    throw new Error('Unexpected target');
  try {
    await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, maxPoolSize: 1,
      serverSelectionTimeoutMS: 8000, socketTimeoutMS: 8000 });
    console.log(JSON.stringify(await audit(mongoose.connection)));
  } finally { await mongoose.disconnect(); }
}

module.exports = { audit, assessment };
if (require.main === module) main().catch(error => {
  console.error('Inventory audit incomplete. Check target, permissions and inventory limit.', error.name, error.code);
  process.exitCode = 1;
});
