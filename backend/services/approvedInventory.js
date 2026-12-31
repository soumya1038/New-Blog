const { approved, qc } = require('./adPreview');
const { MAX_VARIANT_COMBINATIONS } = require('../utils/catalogVariantOptions');

const productFields = {
  title: 1, sellerId: 1, currency: 1, qcManaged: 1, qcApproval: 1, qcBlocked: 1, qcValidUntil: 1,
  price: 1, 'physical.stock': 1, 'physical.minimumOrderQuantity': 1, 'variantListings.id': 1,
  'variantListings.active': 1, 'variantListings.price': 1, 'variantListings.stock': 1,
};

// Callers select active, unblocked, unexpired physical products in the same
// snapshot. Keep private terms internal and batch by page, never by variant.
async function inventoryRows(db, sellerId, products, options) {
  if (!products.length) return [];
  const flags = await db.collection('moderationflags').find({
    sellerId, _id: { $in: products.map(p => p.qcApproval) }, ...qc.decision,
  }, options(qc.flagFields)).toArray();
  const byFlag = new Map(flags.map(f => [String(f._id), f]));
  const scope = [];
  for (const product of products) {
    const flag = byFlag.get(String(product.qcApproval));
    const variants = flag?.snapshot?.identities?.variants;
    if (!product._id.equals(flag?.productId) || !Number.isSafeInteger(flag.revision) || flag.revision < 1 ||
        !Array.isArray(variants) || variants.length > MAX_VARIANT_COMBINATIONS) continue;
    for (const variant of variants) {
      const offerId = variant?.offer?._id;
      if (typeof offerId === 'string') scope.push({ product, flag, offerId, variantId: variant.id });
    }
  }
  if (!scope.length) return [];
  const offers = await db.collection('catalogoffers').find({
    sellerId, _id: { $in: scope.map(s => s.offerId) }, currency: 'INR',
  }, options(qc.offerFields)).toArray();
  const listings = await db.collection('cataloglistings').find({
    $or: scope.map(s => ({ offerId: s.offerId, version: s.flag.revision })), ...qc.publication,
  }, options(qc.listingFields)).limit(scope.length).toArray();
  const byOffer = new Map(offers.map(o => [o._id, o]));
  const byListing = new Map(listings.map(l => [l.offerId, l]));
  return scope.map(({ product, flag, offerId, variantId }) => {
    const offer = byOffer.get(offerId), listing = byListing.get(offerId);
    return { product, offer, variantId, listingId: listing?._id, valid: approved(product, flag, offer, listing) };
  });
}

module.exports = { productFields, inventoryRows };
