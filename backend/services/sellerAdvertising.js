const { ObjectId } = require('mongoose').mongo;
const { sellerChecks, eligibleItems, evidenceFields, active } = require('./adPreview');
const { managementTransaction, requireThat } = require('./adCampaignSimulation');
const { validId } = require('./adAuction');
const { MAX_VARIANT_COMBINATIONS } = require('../utils/catalogVariantOptions');

async function account(db, sellerId) {
  return managementTransaction(db, async (session, now) => {
    const one = (name, query, projection) => db.collection(name).findOne(query,
      { session, projection, maxTimeMS: 750 });
    const user = await one('users', { _id: sellerId }, { isSeller: 1, isActive: 1, isGuest: 1, suspendedUntil: 1 });
    const app = await one('sellerapplications', { userId: sellerId }, { status: 1, attemptNumber: 1, userId: 1 });
    const seller = await one('adPreviewSellers', { _id: sellerId }, evidenceFields);
    const checks = sellerChecks(user, app, seller, now);
    const balance = seller?.availablePaise;
    return { checks, asOf: now, availablePaise: checks.eligible && Number.isSafeInteger(balance) && balance >= 0
      ? balance : null };
  });
}

// Scan a bounded product page. Even an entirely ineligible page advances
// the cursor. Only send tuples that pass the auction's current QC checks.
async function offers(db, sellerId, after) {
  requireThat(after === undefined || (typeof after === 'string' && /^[0-9a-f]{24}$/.test(after)));
  return managementTransaction(db, async (session, now) => {
    const options = projection => ({ session, projection, maxTimeMS: 750 });
    const products = await db.collection('products').find({
      ...active, sellerId, qcValidUntil: { $gt: now }, ...(after && { _id: { $gt: new ObjectId(after) } }),
    }, options({ title: 1, qcApproval: 1 })).sort({ _id: 1 }).limit(11).toArray();
    const page = products.slice(0, 10);
    const next = products.length > 10 ? page[9]._id : null;
    const flags = await db.collection('moderationflags').find({
      sellerId, _id: { $in: page.map(p => p.qcApproval) },
    }, options({ revision: 1, productId: 1, 'snapshot.identities.variants': 1 })).toArray();
    const candidates = new Map();
    for (const flag of flags) {
      const product = page.find(p => p.qcApproval.equals(flag._id) && p._id.equals(flag.productId));
      const variants = flag.snapshot?.identities?.variants;
      if (!product || !Array.isArray(variants) || variants.length > MAX_VARIANT_COMBINATIONS ||
          !Number.isSafeInteger(flag.revision)) continue;
      for (const variant of variants) {
        const offerId = variant.offer?._id;
        if (validId(offerId)) candidates.set(offerId, { product, variant: variant.id, version: flag.revision });
      }
    }
    if (!candidates.size) return { items: [], after: next };
    const listings = await db.collection('cataloglistings').find({
      $or: Array.from(candidates, ([offerId, item]) => ({ offerId, version: item.version })),
    }, options({ offerId: 1 })).limit(candidates.size).toArray();
    const scope = listings.filter(l => validId(l._id)).map(l => ({
      productId: candidates.get(l.offerId).product._id, offerId: l.offerId, listingId: l._id,
    }));
    const verified = await eligibleItems(db, session, sellerId, scope, now);
    return { after: next, items: verified.map(({ productId, offerId, listingId }) => {
      const { product, variant } = candidates.get(offerId);
      return { productId, offerId, listingId, title: product.title, variant };
    }) };
  });
}

module.exports = { account, offers };
