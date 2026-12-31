const { createHash } = require('node:crypto');
const { sellerPricing, fee, rate } = require('../utils/sellerPricing');
const Coupon = require('../models/Coupon');
const { normalizeCouponCode, calculateCouponApplication } = require('../utils/couponRules');
const { allocateLineDiscounts, minor } = require('../utils/orderReturnAmounts');
const { checkCapacity, conflict } = require('./couponReservations');
const { normalizeDistrict, resolveDeliveryRegion } = require('../utils/catalogPostalDirectory');

const invalid = (message = 'Invalid coupon.') => {
  throw Object.assign(new Error(message), { couponStatus: 400 });
};

function readCodes(single, multiple, size) {
  if (multiple !== undefined && single != null) invalid('Send one coupon format.');
  const raw = multiple === undefined ? (single ? [single] : []) : multiple;
  if (!Array.isArray(raw) || raw.length > 100 || raw.some(code => typeof code !== 'string')) invalid();
  const codes = [...new Set(raw.map(normalizeCouponCode))].sort();
  if (codes.includes('') || codes.length > size) invalid();
  return codes;
}

const addressLimits = { name: 120, phone: 40, addressLine1: 220, addressLine2: 220, city: 100,
  district: 100, state: 100, pin: 20, country: 80 };
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
function sanitizeShippingAddress(raw) {
  const address = {};
  for (const [key, limit] of Object.entries(addressLimits)) {
    if (key !== 'district' || raw?.district) address[key] = clean(raw?.[key], limit);
  }
  address.country ||= 'India';
  return address;
}

const badAddress = (field, message) => {
  throw Object.assign(new Error(message), { deliveryField: field });
};

// The server-loaded product type determines whether delivery is required.
// Check raw fields before accepting a normalized address in a paid or free order.
function validateDelivery(products, raw, address) {
  if (products.some(p => p.type === 'service') &&
      products.some(p => p.type !== 'service' || String(p.sellerId) !== String(products[0].sellerId))) {
    invalid('Check out services separately, one store at a time.');
  }
  const physical = products.filter(p => p.type === 'physical');
  if (!physical.length) return null;
  for (const [key, limit] of Object.entries(addressLimits)) {
    const value = raw?.[key];
    if (value === undefined && (key === 'addressLine2' || key === 'district')) continue;
    if (typeof value !== 'string' || value.length > limit || /[\x00-\x1f\x7f]/.test(value)) {
      badAddress(key, 'Check this delivery field and use up to ' + limit + ' characters.');
    }
    if (key !== 'addressLine2' && key !== 'district' && !value.trim()) {
      badAddress(key, 'Complete this field for delivery.');
    }
  }
  const domestic = /^(in|india)$/i.test(address.country);
  if (!domestic && physical.some(p => p.qcManaged || !p.physical?.shippingZones?.includes('Worldwide'))) {
    badAddress('country', 'One or more items can only be delivered within India.');
  }
  const phone = address.phone.replace(/[ ()-]/g, '');
  if (!(domestic ? /^(?:\+?91|0)?[1-9]\d{9}$/ : /^\+?\d{7,15}$/).test(phone)) {
    badAddress('phone', domestic ? 'Enter a 10-digit delivery phone number, optionally with +91.' : 'Check the delivery phone number.');
  }
  if (!domestic) return null;
  if (!/^[1-9]\d{5}$/.test(address.pin)) badAddress('pin', 'Enter a six-digit delivery PIN.');
  let region;
  try {
    region = resolveDeliveryRegion(address.pin, normalizeDistrict(address.district));
  } catch (error) {
    if (error.field === 'district') badAddress('district', 'Enter the postal district for this shared PIN.');
    if (error.field === 'pincode') badAddress('pin', 'Check the delivery PIN against your postal address.');
    throw error;
  }
  if (region.state.toLowerCase() !== address.state.toLowerCase()) {
    badAddress('state', 'The state does not match this PIN and district.');
  }
  return { deliveryState: region.state, directoryVersion: region.directoryVersion };
}

// Preview and reservation both consume server-loaded products and exact variant prices.
async function priceCheckout({ items, products, codes, buyerId, address, floors = new Map(), session = null }, batch) {
  const subtotal = items.reduce((sum, item) => sum + minor(item.subtotal), 0);
  const free = subtotal >= minor(process.env.FREE_SHIPPING_THRESHOLD || 1000);
  const shipping = new Map(products.filter(p => p.type === 'physical')
    .map(p => [String(p._id), free ? 0 : minor(p.physical.shippingFee || 0)]));
  const lines = items.map(item => ({
    productId: String(item.productId), variantId: item.variantId || '', code: '',
    discountPaise: 0, shippingDiscountPaise: 0,
  }));
  const coupons = batch ? [batch.coupon] : codes.length ? await Coupon.find({ code: { $in: codes } })
    .sort({ code: 1 }).session(session).lean().maxTimeMS(5000) : [];
  if (coupons.length !== codes.length) invalid();
  if (coupons.some(coupon => coupon.states?.length)) {
    let delivery;
    if (!/^(in|india)$/i.test(address.country) || !/^[1-9]\d{5}$/.test(address.pin)) throw conflict();
    try {
      delivery = resolveDeliveryRegion(address.pin, normalizeDistrict(address.district));
    } catch {
      throw conflict();
    }
    if (delivery.state.toLowerCase() !== address.state.toLowerCase()) throw conflict();
    for (const item of items) {
      if (item.deliveryState && item.deliveryState !== delivery.state) throw conflict();
      item.deliveryState = delivery.state;
      item.directoryVersion = delivery.directoryVersion;
    }
  }
  const claims = [];
  let eligibleSubtotal = 0;
  for (const coupon of coupons) {
    const application = calculateCouponApplication({ coupon, userId: buyerId, cartItems: items, products });
    if (!application.valid) {
      if (['reserved', 'used_up'].includes(application.effectiveStatus.status)) throw conflict();
      invalid(application.message);
    }
    const indexes = application.eligibleLineIndexes;
    const allocations = allocateLineDiscounts(items, application.discount, indexes);
    let amountPaise = 0;
    for (const index of indexes) {
      const line = lines[index];
      if (application.isFreeShipping && !shipping.has(line.productId)) continue;
      if (line.code) throw Object.assign(new Error('Remove the overlapping coupon before applying another.'), { couponStatus: 409 });
      line.code = coupon.code;
      line.discountPaise = allocations[index];
      if (application.isFreeShipping) {
        line.shippingDiscountPaise = shipping.get(line.productId);
        shipping.set(line.productId, 0);
      }
      const floor = floors.get(index);
      if (line.discountPaise && floors.has(index) && (!Number.isSafeInteger(floor) ||
          minor(items[index].subtotal) - line.discountPaise < floor * items[index].qty)) throw conflict();
      amountPaise += line.discountPaise + line.shippingDiscountPaise;
    }
    await checkCapacity(coupon, buyerId, amountPaise, session, batch?.priorUses);
    claims.push({ couponId: coupon._id, code: coupon.code, amountPaise });
    eligibleSubtotal += minor(application.eligibleSubtotal);
  }
  const events = await require('./offerCampaignPricing').campaignPrices(items, lines, floors, session);
  let eventDiscount = 0;
  events.forEach((event, i) => {
    if (!event) return;
    eventDiscount += event.amountPaise;
    lines[i].eventDiscountPaise = event.amountPaise;
    lines[i].eventName = event.name;
  });
  const discount = lines.reduce((sum, row) => sum + row.discountPaise, 0);
  const shippingFee = [...shipping.values()].reduce((sum, amount) => sum + amount, 0);
  const base = subtotal - discount - eventDiscount + shippingFee;
  const platformFee = base > 0 ? fee(base, rate(process.env.COMMISSION_RATE || 0))
    + minor(process.env.PLATFORM_TRANSACTION_FEE || 0) : 0;
  const settlement = eventDiscount || claims.length ? sellerPricing(items, lines, events) : undefined;
  const total = base + platformFee;
  if (![subtotal, discount, shippingFee, base, platformFee, total].every(n => Number.isSafeInteger(n) && n >= 0)) throw conflict();
  const breakdown = { ...(eventDiscount && { eventDiscount: eventDiscount / 100 }), subtotal: subtotal / 100, couponDiscount: discount / 100,
    shippingFee: shippingFee / 100, platformFee: platformFee / 100, total: total / 100 };
  const couponQuote = createHash('sha256').update(JSON.stringify([
    buyerId, address, items.map(i => [i.sellerId, i.qty, minor(i.price), i.qcOfferId, i.qcListingId, i.deliveryState, i.directoryVersion]),
    claims, lines, breakdown, ...(settlement ? [settlement] : []),
  ])).digest('hex');
  return { claims, coupons, settlement, eligibleSubtotal: eligibleSubtotal / 100, breakdown, lines, couponQuote };
}

module.exports = { readCodes, sanitizeShippingAddress, validateDelivery, priceCheckout };
