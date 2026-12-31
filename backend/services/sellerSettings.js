const mongoose = require('mongoose');
const SellerApplication = require('../models/SellerApplication');
const { documentSummary, approvedDocuments } = require('./sellerApplicationVerificationService');
const { productFields, inventoryRows } = require('./approvedInventory');

const pageSize = 12;
const maxTimeMS = 2000;
const suffix = value => typeof value === 'string' && value.length > 3 ? '••••' + value.slice(-3) : null;

// Separate allowlist from both public StoreSettings and the admin review payload.
// Lean reads deliberately preserve a missing legacy attempt, tier or check.
async function details(sellerId) {
  const app = await SellerApplication.findOne({ userId: sellerId })
    .select('userId status attemptNumber evidenceAttempts tier structureType businessType businessName legalName categories city state country ' +
      'phone maskedPan maskedGstin reviewedAt lastSubmittedAt payoutMethod.type payoutMethod.bankAccountMasked ' +
      'payoutMethod.upiId verification.bank.status verification.upi.status verification.pan.status verification.phone.status')
    .lean().maxTimeMS(maxTimeMS);
  if (!app) return null;
  const attempt = Number.isSafeInteger(app.attemptNumber) && app.attemptNumber > 0 ? app.attemptNumber : null;
  const payout = app.payoutMethod;
  const method = ['upi', 'bank'].includes(payout?.type) ? payout.type : null;
  const profile = {
    legalName: app.legalName, businessName: app.businessName, businessType: app.businessType,
    categories: app.categories, city: app.city, state: app.state, country: app.country,
    tier: app.tier, structureType: app.structureType, phone: suffix(app.phone),
    pan: app.maskedPan || null, gst: app.maskedGstin || null,
    phoneCheck: app.verification?.phone?.status, panCheck: app.verification?.pan?.status,
    payout: { method, destination: method === 'bank' ? suffix(payout.bankAccountMasked)
      : method === 'upi' && /^[^@]+@[a-z][a-z0-9._-]+$/i.test(payout.upiId || '')
        ? '••••@' + payout.upiId.split('@')[1] : null,
      status: method ? app.verification?.[method]?.status : null },
    status: app.status, attempt, reviewedAt: app.reviewedAt, submittedAt: app.lastSubmittedAt,
    evidence: attempt ? 'unavailable' : 'unlinked', documents: [],
  };
  if (attempt) {
    try {
      const docs = await approvedDocuments(app);
      profile.documents = documentSummary(docs.filter(d => d.userId.equals(sellerId)), app)
        .filter(d => d.required || d.present);
      profile.evidence = 'available';
    } catch {
      console.warn('[seller-settings] Verification history unavailable');
    }
  }
  return profile;
}

// Inventory is independent of seller advertising clearance. Reuse the exact
// variant, version, fingerprint, price and stock comparison used at auction.
async function inventory(sellerId, after) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const db = mongoose.connection.db;
      const now = new Date();
      const options = projection => ({ projection, session, maxTimeMS });
      const rows = await db.collection('products').find({
        sellerId, type: 'physical', status: 'active',
        ...(after && { _id: { $gt: new mongoose.Types.ObjectId(after) } }),
      }, options(productFields))
        .sort({ _id: 1 }).limit(pageSize + 1).toArray();
      const products = rows.slice(0, pageSize);
      const results = products.map(({ _id, title }) => ({ id: _id, title, reason: 'unconfirmed', approvedOffers: 0 }));
      const candidates = products.filter((p, i) => {
        const reason = p.qcManaged !== true ? 'legacy' : p.qcBlocked ? 'blocked' : !p.qcApproval ? 'pending'
          : !(p.qcApproval instanceof mongoose.mongo.ObjectId) ? 'unconfirmed'
          : !(p.qcValidUntil instanceof Date && p.qcValidUntil > now) ? 'expired'
          : p.currency !== 'INR' || p.qcBlocked !== false ? 'unconfirmed' : null;
        if (reason) results[i].reason = reason;
        return !reason;
      });
      const page = { items: results, after: rows.length > pageSize ? products.at(-1)._id : null };
      const summaries = new Map(products.map((product, i) => [product, results[i]]));
      for (const { product, offer, valid } of await inventoryRows(db, sellerId, candidates, options)) {
        const result = summaries.get(product);
        if (valid) {
          result.approvedOffers++;
          result.reason = 'approved';
        } else if (offer?.stock === 0 && !result.approvedOffers) result.reason = 'out_of_stock';
      }
      return page;
    }, { readConcern: { level: 'snapshot' }, readPreference: 'primary', timeoutMS: 4500 });
  } finally {
    await session.endSession();
  }
}

module.exports = { details, inventory };
