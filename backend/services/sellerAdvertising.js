const { ObjectId } = require('mongoose').mongo;
const { sellerChecks, evidenceFields, accountFields, applicationFields, reviewFields, active } = require('./adPreview');
const { managementSnapshot, requireThat } = require('./adCampaignSimulation');
const { validId } = require('./adAuction');
const { inventoryRows, productFields } = require('./approvedInventory');

async function inspectAccount(db, sellerId, session, now) {
  const one = (name, query, projection) => db.collection(name).findOne(query,
    { session, projection, maxTimeMS: 750 });
  const user = await one('users', { _id: sellerId }, accountFields);
  const app = await one('sellerapplications', { userId: sellerId }, applicationFields);
  const seller = await one('adPreviewSellers', { _id: sellerId }, evidenceFields);
  const review = app?.advertisingReviewId instanceof ObjectId &&
    await one('sellerapplicationreviewevents', { _id: app.advertisingReviewId }, reviewFields);
  const checks = sellerChecks(user, app, seller, now, review);
  const balance = seller ? seller.availablePaise : 0;
  return { checks, asOf: now, availablePaise: checks.eligible && Number.isSafeInteger(balance) && balance >= 0
    ? balance : null };
}

async function account(db, sellerId) {
  const credits = require('./lekhorin');
  if (credits.enabled(db)) {
    const balance = await credits.wallet(db, sellerId);
    const result = await managementSnapshot(db, (session, now) => inspectAccount(db, sellerId, session, now));
    return { ...result, availablePaise: result.checks.eligible ? balance : null, unit: 'Lekhorin' };
  }
  return managementSnapshot(db, (session, now) => inspectAccount(db, sellerId, session, now));
}

// Scan a bounded product page. Even an entirely ineligible page advances
// the cursor. Only send tuples that pass the auction's current QC checks.
async function offers(db, sellerId, after) {
  requireThat(after === undefined || (typeof after === 'string' && /^[0-9a-f]{24}$/.test(after)));
  return managementSnapshot(db, async (session, now) => {
    const options = projection => ({ session, projection, maxTimeMS: 750 });
    const products = await db.collection('products').find({
      ...active, sellerId, qcValidUntil: { $gt: now }, ...(after && { _id: { $gt: new ObjectId(after) } }),
    }, options(productFields)).sort({ _id: 1 }).limit(11).toArray();
    const page = products.slice(0, 10);
    const next = products.length > 10 ? page[9]._id : null;
    if (!page.length || !(await inspectAccount(db, sellerId, session, now)).checks.eligible) {
      return { items: [], after: next };
    }
    // Use the same publication check as Settings and Pricing. Keep private
    // floor terms, coverage and evidence inside this single snapshot.
    const rows = await inventoryRows(db, sellerId, page, options);
    const items = rows.filter(row => row.valid && validId(row.offer._id) && validId(row.listingId))
      .map(({ product, offer, variantId, listingId }) => ({
        productId: product._id, offerId: offer._id, listingId, title: product.title, variant: variantId,
      }));
    return { after: next, items };
  });
}

module.exports = { account, offers };
