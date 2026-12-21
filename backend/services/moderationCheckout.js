const { ModerationFlag: Flag } = require('../models/marketplaceModeration');
const { CatalogListing, CatalogOffer } = require('../models/catalogFoundation');
const { resolveDeliveryRegion, normalizeDistrict } = require('../utils/catalogPostalDirectory');
const { currentEvidence } = require('./moderationEvidence');
const { canonicalHash } = require('../utils/catalogSchemaRules');
const { enabled, policy } = require('./moderationListing');
const unavailable = () => {
  throw Object.assign(new Error('The listing, price or delivery eligibility changed. Refresh your cart.'), {
    qcConflict: true,
  });
};

async function check(product, variantId, address, session) {
  if (!product.qcManaged) return null;
  if (
    !enabled() ||
    product.status !== 'active' ||
    product.qcBlocked ||
    !(product.qcValidUntil > new Date()) ||
    !/^(in|india)$/i.test(address.country) ||
    !/^[1-9]\d{5}$/.test(address.pin)
  )
    unavailable();
  let region;
  try {
    region = resolveDeliveryRegion(address.pin, normalizeDistrict(address.district));
  } catch {
    unavailable();
  }
  if (
    region.state.toLowerCase() !==
    String(address.state || '')
      .trim()
      .toLowerCase()
  )
    unavailable();
  const flag = await Flag.findOne({
    _id: product.qcApproval,
    productId: product._id,
    sellerId: product.sellerId,
    policyReference: policy,
    outcome: 'approve',
  })
    .session(session)
    .lean();
  if (!flag || canonicalHash(flag.snapshot) !== flag.fingerprint || !(await currentEvidence(flag, session)))
    unavailable();
  const key = variantId || 'default';
  const terms = flag.snapshot.product.physical;
  if (
    product.physical.shippingFee !== terms.shippingFee ||
    product.physical.minimumOrderQuantity !== terms.minimumOrderQuantity ||
    product.physical.returnWindowDays !== terms.returnWindowDays ||
    product.physical.estimatedDeliveryDays !== terms.estimatedDeliveryDays ||
    product.currency !== flag.snapshot.product.currency
  )
    unavailable();
  const row = flag.snapshot.compilation.listing.offers.find((o) => o.variantId === key);
  const id = flag.snapshot.identities.variants.find((v) => v.id === key)?.offer._id;
  const listing = await CatalogListing.findOne({
    offerId: id,
    version: flag.revision,
    'approval.source': 'marketplace_qc',
    'approval.fingerprint': flag.fingerprint,
  })
    .session(session)
    .lean();
  const actual = variantId
    ? product.variantListings.find((v) => v.id === key && v.active)
    : { price: product.price, stock: product.physical.stock };
  if (
    !row ||
    !actual ||
    !listing ||
    Math.round(actual.price * 100) !== row.sellingPricePaise ||
    listing.verifiedDelivery?.scope !== 'domestic_only' ||
    !listing.verifiedDelivery.destinationPincodes?.includes(address.pin) ||
    (listing.verifiedDelivery.sellingStates?.length &&
      !listing.verifiedDelivery.sellingStates.includes(region.state))
  )
    unavailable();
  const offer = await CatalogOffer.findOne({
    _id: id,
    sellerId: flag.sellerId,
    sellingPricePaise: row.sellingPricePaise,
    stock: actual.stock,
    returnWindowDays: row.returnWindowDays,
  })
    .session(session)
    .lean();
  if (!offer || offer.floorPricePaise !== row.floorPricePaise) unavailable();
  return {
    qcApproval: flag._id,
    qcOfferId: id,
    qcListingId: listing._id,
    deliveryState: region.state,
    directoryVersion: region.directoryVersion,
    floor: row.floorPricePaise ?? null,
  };
}
async function move(offerId, delta, session) {
  if (!offerId) return;
  if (!session?.inTransaction()) unavailable();
  const result = await CatalogOffer.updateOne(
    { _id: offerId, ...(delta < 0 && { stock: { $gte: -delta } }) },
    { $inc: { stock: delta } },
    { session }
  );
  if (result.modifiedCount !== 1) unavailable();
}
async function recheck(order) {
  const Product = require('../models/Product');
  const floors = new Map();
  for (const [index, item] of order.items.entries()) {
    if (!item.qcApproval) continue;
    const product = await Product.findOne({ _id: item.productId, status: 'active', qcApproval: item.qcApproval });
    const binding = product && (await check(product, item.variantId, order.shipping, null));
    if (
      !binding ||
      binding.qcListingId !== item.qcListingId ||
      binding.deliveryState !== item.deliveryState ||
      binding.directoryVersion !== item.directoryVersion
    )
      unavailable();
    floors.set(index, binding.floor);
  }
  if (!floors.size) return;
  const events = await require('./offerCampaignPricing').campaignPrices(order.items,
    order.items.map(line => ({ discountPaise: line.couponDiscountMinor || 0 })), floors, null);
  for (const [index, line] of order.items.entries()) {
    const saved = order.sellerPricing?.[index]?.event;
    const active = events[index];
    if (saved?.eventId !== active?.eventId || saved?.revision !== active?.revision ||
        (active?.amountPaise || 0) !== (line.eventDiscountMinor || 0) ||
        saved?.commissionPaise !== active?.commissionPaise) unavailable();
  }
}
// Read the same approval used by checkout. Limit each batch to IDs and pricing fields.
async function couponFitsApprovedOffers(sellerId, coupon) {
  if (coupon.discountType === 'free_shipping' ||
      (coupon.applicableTypes.length && !coupon.applicableTypes.includes('physical'))) return true;
  const Product = require('../models/Product');
  const { merchandiseDiscountPaise } = require('../utils/couponRules');
  const filter = { sellerId, status: 'active', qcManaged: true,
    ...(coupon.category && { 'category.0': coupon.category }),
    ...(coupon.applicableProducts.length && { _id: { $in: coupon.applicableProducts } }) };
  let after;
  for (;;) {
    const batch = await Product.find({ ...filter, ...(after && { _id: { $gt: after } }) })
      .select('qcApproval').sort({ _id: 1 }).limit(100).lean().maxTimeMS(5000);
    if (!batch.length) return true;
    const flags = await Flag.find({ _id: { $in: batch.map(p => p.qcApproval) },
      sellerId, policyReference: policy, outcome: 'approve' })
      .select('productId snapshot.compilation.listing.offers').lean().maxTimeMS(5000);
    const byId = new Map(flags.map(flag => [String(flag._id), flag]));
    for (const product of batch) {
      const flag = byId.get(String(product.qcApproval));
      const offers = flag?.snapshot?.compilation?.listing?.offers;
      if (!offers?.length || String(flag.productId) !== String(product._id)) return false;
      for (const row of offers) {
        if (!Number.isSafeInteger(row.floorPricePaise) ||
            row.sellingPricePaise - merchandiseDiscountPaise(coupon, row.sellingPricePaise) < row.floorPricePaise) return false;
      }
    }
    if (batch.length < 100) return true;
    after = batch[batch.length - 1]._id;
  }
}
module.exports = { check, move, recheck, couponFitsApprovedOffers };
