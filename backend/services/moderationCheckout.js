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
    floor: row.floorPricePaise || 0,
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
  for (const item of order.items) {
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
  }
}
module.exports = { check, move, recheck };
