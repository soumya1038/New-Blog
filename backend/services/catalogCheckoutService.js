const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { CatalogCartSelection, CatalogCheckout, CatalogDraft, CatalogListing, CatalogOffer, CatalogQcDecision } = require('../models/catalogFoundation');
const { runCatalogTransaction, runApieWriteTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { resolveBuyerPreview } = require('./catalogDraftService');
const { isCatalogPilotEnabled, isApieCommerceEnabled } = require('../utils/catalogStorage');
const { OFFER_PINCODE } = require('../utils/catalogQcPolicy');
const { normalizeDistrict } = require('../utils/catalogPostalDirectory');
const { normalizeDeliveryAddress, verifyDeliveryAddress } = require('../utils/catalogDeliveryAddress');
const { readPromotionPricing, quoteView, discountView } = require('./catalogPromotionService');
const sandbox = require('./catalogSandboxGateway');
const shiprocket = require('./catalogShiprocketSandbox');

const apieCommerce = require('./catalogApieCommerceService');
const { recordExpirySweep, logCatalogIssue } = require('../utils/catalogOperationalTelemetry');
const { fenceApieSkuMutation } = require('./catalogSkuStorage');

const APIE = 'apie';
const cartOwner = (buyerId, source) => source === APIE ? { apieBuyerId: buyerId } : { _id: buyerId };
const HOLD_TIME_MS = 15 * 60 * 1000;
const SWEEP_LIMIT = 20;
const SWEEP_INTERVAL_MS = 30 * 1000;
const fail = (statusCode, message, details) => { throw Object.assign(new Error(message), { statusCode, ...details }); };

const validRequestId = (id, label = 'checkout request') => {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) {
    fail(400, `A valid ${label} ID is required.`);
  }
  return id;
};

const validQuantity = (quantity) => {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) fail(400, 'Choose between 1 and 10 units.');
};

const cartView = ({ selectionId, listingId, offerId, title, quantity, unitPricePaise }) => ({
  selectionId, listingId, offerId, title, quantity, unitPricePaise,
});
const checkoutCartView = cart => ({
  ...cartView(cart),
  ...(cart.lastCheckoutRequestId && { lastCheckoutRequestId: cart.lastCheckoutRequestId }),
});

const receipt = ({ requestId, publicListingId, publicOfferId, cartSelectionId, quantity, unitPricePaise, status, expiresAt,
  sandboxPayment, destinationRegion, pricing, commerceSource, orderLine }) => ({
  requestId, listingId: publicListingId, offerId: publicOfferId, quantity, unitPricePaise, status, expiresAt,
  ...(pricing?.discountBreakdown?.length && { baseUnitPricePaise: pricing.baseUnitPricePaise,
    discountBreakdown: discountView(pricing.discountBreakdown) }),
  ...(destinationRegion?.state && { destinationState: destinationRegion.state }),
  ...(cartSelectionId && { cartSelectionId }),
  ...(orderLine && { orderLine: orderLine.toObject({ flattenMaps: true }) }),
  ...(commerceSource !== APIE && cartSelectionId && status === 'reserved' && sandbox.sandboxKeyId() && { sandboxAvailable: true }),
  ...(sandboxPayment && { sandboxStarted: true, sandboxOrderReady: Boolean(sandboxPayment.orderId && (!pricing || sandboxPayment.readyAt)) }),
  ...(sandboxPayment?.capturedPaymentId && status !== 'completed' && { sandboxReviewRequired: true }),
});

const findCheckout = (buyerId, requestId, session, source = null) => CatalogCheckout.findOne({ buyerId, requestId, commerceSource: source })
  .select('+fingerprint +destinationPincode +destinationRegion +partnerCoverageCheckedAt +pricing').session(session).maxTimeMS(QUERY_TIMEOUT_MS);

const findAvailableHold = async (buyerId, offerId, source, session) => {
  const active = await CatalogCheckout.findOne({ buyerId, offerId, status: 'reserved', commerceSource: source ?? null })
    .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (active?.expiresAt > new Date()) fail(409, 'Finish or cancel your existing checkout before reserving more stock.');
  return active;
};

const newerListing = async (listingId, offerId, session) => {
  const earlier = await CatalogListing.findOne({ publicId: listingId, 'approval.source': 'pilot_qc' })
    .select('approval.decisionId offerId').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!earlier) return undefined;
  const approval = await CatalogQcDecision.findById(earlier.approval.decisionId).select('subjectId')
    .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!approval) return undefined;
  const draft = await CatalogDraft.findOne({ _id: approval.subjectId, offerId: earlier.offerId, publicationHoldDecisionId: null })
    .select('listingId').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft?.listingId || draft.listingId === earlier._id) return undefined;
  const listing = await CatalogListing.findById(draft.listingId).select('publicId').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!listing) return undefined;
  try {
    const { preview, checkoutCoverage } = await resolveBuyerPreview(listing.publicId, session);
    if (checkoutCoverage && preview.offers[0]?.offerId === offerId) return listing.publicId;
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  return undefined;
};

const resolveSelection = async (buyerId, listingId, offerId, session, source) => {
  let selected;
  try {
    selected = source === APIE ? await apieCommerce.resolveBuyerOffer(listingId, session) : await resolveBuyerPreview(listingId, session);
  } catch (error) {
    if (source === APIE && [404, 409].includes(error.statusCode)) fail(409, 'This Offer is no longer available.');
    if (error.statusCode !== 404) throw error;
    const replacementListingId = await newerListing(listingId, offerId, session);
    if (replacementListingId) fail(409, 'The Offer changed. Open the latest listing to confirm the current price and terms.', { replacementListingId });
    fail(409, 'This Offer is no longer available.');
  }
  const { draft, checkoutCoverage, preview } = selected;
  const offer = selected.offer || preview.offers[0];
  if (!checkoutCoverage || offer?.offerId !== offerId) fail(409, 'Select the approved single Offer for this checkout.');
  if (String(draft.sellerId) === String(buyerId)) fail(403, 'Use a buyer account to rehearse checkout for this Offer.');
  return { ...selected, offer };
};

const readCart = async (buyerId, source) => {
  const cart = await CatalogCartSelection.findOne(cartOwner(buyerId, source)).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return cart ? cartView(cart) : null;
};

const currentCartOffer = async (buyerId, cart, session, source) => {
  let selected;
  try {
    selected = await resolveSelection(buyerId, cart.listingId, cart.offerId, session, source);
  } catch (error) {
    if (error.statusCode !== 409) throw error;
    if (!error.replacementListingId) return { state: 'unavailable' };
    selected = await resolveSelection(buyerId, error.replacementListingId, cart.offerId, session);
  }
  const { offer, preview } = selected;
  const approved = {
    listingId: offer.listingId, offerId: offer.offerId, title: preview.title, sellerName: preview.sellerName,
    unitPricePaise: offer.sellingPricePaise, returnWindowDays: offer.returnWindowDays,
  };
  const changed = approved.listingId !== cart.listingId || approved.unitPricePaise !== cart.unitPricePaise;
  return { state: !offer.inStock || (source === APIE && offer.availableQuantity < cart.quantity) ? 'unavailable' : changed ? 'changed' : 'current', offer: approved };
};

const readCheckoutCart = (buyerId, source) => runCatalogTransaction(async session => {
  const cart = await CatalogCartSelection.findOne(cartOwner(buyerId, source)).lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!cart) return { cart: null };
  return { cart: checkoutCartView(cart), ...await currentCartOffer(buyerId, cart, session, source) };
});

const confirmCartOffer = (buyerId, id, { listingId, unitPricePaise }, source) => {
  const selectionId = validRequestId(id, 'cart selection');
  if (typeof listingId !== 'string' || listingId.length > 40 || !Number.isSafeInteger(unitPricePaise) || unitPricePaise < 0) {
    fail(400, 'Confirm the displayed Offer price and terms.');
  }
  return runCatalogTransaction(async session => {
    const filter = { ...cartOwner(buyerId, source), selectionId };
    const cart = await CatalogCartSelection.findOne(filter).lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (!cart) fail(409, 'Your test cart changed. Reload it before confirming.');
    const { state, offer } = await currentCartOffer(buyerId, cart, session, source);
    if (state === 'unavailable' || offer.listingId !== listingId || offer.unitPricePaise !== unitPricePaise) {
      fail(409, 'The Offer changed again. Review its current price and terms.');
    }
    if (state === 'current') return { state, offer, cart: checkoutCartView(cart) };
    const values = { listingId, unitPricePaise, title: offer.title };
    await CatalogCartSelection.updateOne(filter, { $set: values }, { session, runValidators: true }).maxTimeMS(QUERY_TIMEOUT_MS);
    return { state: 'current', offer, cart: checkoutCartView({ ...cart, ...values }) };
  });
};

const saveCart = (buyerId, { listingId, offerId, quantity }, source) => {
  validQuantity(quantity);
  if (typeof listingId !== 'string' || listingId.length > 40 || typeof offerId !== 'string' || offerId.length > 40) {
    fail(400, 'Select a valid Offer.');
  }
  return runCatalogTransaction(async (session) => {
    const { preview, offer } = await resolveSelection(buyerId, listingId, offerId, session, source);
    if (!offer.inStock || (source === APIE && quantity > offer.availableQuantity)) fail(409, 'This Offer is out of stock.');
    const values = { selectionId: randomUUID(), listingId, offerId, quantity, unitPricePaise: offer.sellingPricePaise, title: preview.title };
    const insert = source === APIE ? { $setOnInsert: { _id: new mongoose.Types.ObjectId() } } : {};
    await CatalogCartSelection.updateOne(cartOwner(buyerId, source), { ...insert, $set: values, $unset: { lastCheckoutRequestId: 1 } },
      { session, upsert: true, runValidators: true }).maxTimeMS(QUERY_TIMEOUT_MS);
    return cartView(values);
  });
};

const removeCart = async (buyerId, id, source) => {
  const selectionId = validRequestId(id, 'cart selection');
  await CatalogCartSelection.deleteOne({ ...cartOwner(buyerId, source), selectionId }).maxTimeMS(QUERY_TIMEOUT_MS);
  return readCart(buyerId, source);
};

const confirmPrice = ({ preview, offer }, unitPricePaise) => {
  if (offer.sellingPricePaise !== unitPricePaise) {
    fail(409, 'Confirm the current price before beginning checkout.', { replacementListingId: preview.listingId });
  }
};

const outsideCoverage = () => fail(409, 'This Offer cannot be delivered to that PIN code.', { field: 'pincode' });

const confirmSellingState = ({ sellingStates }, destinationRegion) => {
  if (sellingStates?.length && !sellingStates.includes(destinationRegion?.state)) {
    fail(409, 'This Offer is unavailable in your delivery state.', { field: 'pincode' });
  }
};

const checkPartnerBeforeWrite = async (buyerId, { listingId, offerId, pincode, unitPricePaise, destinationRegion }) => {
  if (!await CatalogListing.exists({ publicId: listingId, 'verifiedDelivery.partnerDirect': true }).maxTimeMS(QUERY_TIMEOUT_MS)) return;
  const selected = await resolveSelection(buyerId, listingId, offerId, null);
  confirmPrice(selected, unitPricePaise);
  confirmSellingState(selected.checkoutCoverage, destinationRegion);
  const { dispatchPincode, packageWeightGrams } = selected.checkoutCoverage;
  const covered = await shiprocket.checkCoverage({ pickup: dispatchPincode, destination: pincode, weightGrams: packageWeightGrams });
  if (!covered) outsideCoverage();
  return new Date();
};

const confirmSelection = async (buyerId, { listingId, offerId, pincode, unitPricePaise, partnerCoverageCheckedAt, destinationRegion }, session, source, beforeFence) => {
  const selected = await resolveSelection(buyerId, listingId, offerId, session, source);
  const { draft, listing, checkoutCoverage } = selected;
  confirmPrice(selected, unitPricePaise);
  confirmSellingState(checkoutCoverage, destinationRegion);
  if (checkoutCoverage.partnerDirect) {
    if (!partnerCoverageCheckedAt) fail(503, 'Delivery could not be confirmed. Try again shortly.', { field: 'pincode' });
  } else if (checkoutCoverage.destinationPincodes?.length && !checkoutCoverage.destinationPincodes.includes(pincode)) {
    outsideCoverage();
  }

  if (source === APIE) {
    if (beforeFence) await beforeFence(selected);
    await fenceApieSkuMutation(CatalogDraft.db.db, session);
    await apieCommerce.fence(selected, session);
    return selected;
  }

  // Serialize checkout with changes to the approval pointer and publication holds.
  const claimed = await CatalogDraft.updateOne({ _id: draft._id, revision: draft.revision, listingId: listing._id, publicationHoldDecisionId: null },
    { $inc: { checkoutWriteVersion: 1 } }, { session, timestamps: false }).maxTimeMS(QUERY_TIMEOUT_MS);
  if (claimed.matchedCount !== 1) fail(409, 'This Offer is no longer available.');
  return selected;
};

const checkoutSelection = (checkout) => ({
  listingId: checkout.publicListingId, offerId: checkout.publicOfferId, pincode: checkout.destinationPincode,
  unitPricePaise: checkout.pricing?.baseUnitPricePaise ?? checkout.unitPricePaise,
  partnerCoverageCheckedAt: checkout.partnerCoverageCheckedAt, destinationRegion: checkout.destinationRegion,
});

const verifyReservedPrice = async (checkout, selected, session) => {
  const { checkoutFloorPricePaise } = selected;
  if (checkoutFloorPricePaise != null && checkout.unitPricePaise < checkoutFloorPricePaise) {
    fail(409, 'The reserved price is no longer available. Cancel this reservation and start again.');
  }
  if (!checkout.pricing) return;
  const current = await readPromotionPricing(selected, checkout.destinationRegion, checkout.quantity, session);
  if (current.fingerprint !== checkout.pricing.fingerprint) {
    fail(409, 'The checkout price changed. Cancel this reservation and confirm the new price.');
  }
};

const settle = async (checkout, action, session) => {
  if (checkout.status !== 'reserved') return receipt(checkout);
  const status = checkout.expiresAt <= new Date() ? 'expired' : action;
  if (status === 'reserved') return receipt(checkout);
  if (status === 'completed') {
    let selected;
    try {
      selected = await confirmSelection(checkout.buyerId, checkoutSelection(checkout), session, checkout.commerceSource);
    } catch (error) {
      if (checkout.commerceSource === APIE && error.statusCode === 409) return settle(checkout, 'failed', session);
      throw error;
    }
    if (!checkout.sandboxPayment) await verifyReservedPrice(checkout, selected, session);
    else if (selected.checkoutFloorPricePaise != null && checkout.unitPricePaise < selected.checkoutFloorPricePaise) {
      fail(409, 'The reserved price is no longer available.');
    }
    if (checkout.expiresAt <= new Date()) return settle(checkout, 'expired', session);
  } else {
    if (checkout.commerceSource === APIE) await fenceApieSkuMutation(CatalogDraft.db.db, session);
    const restored = await CatalogOffer.updateOne({ _id: checkout.offerId, stock: { $lte: Number.MAX_SAFE_INTEGER - checkout.quantity } },
      { $inc: { stock: checkout.quantity } }, { session }).maxTimeMS(QUERY_TIMEOUT_MS);
    if (restored.matchedCount !== 1) throw new Error('Checkout stock could not be restored.');
  }
  checkout.status = status;
  await checkout.save({ session });
  if (status === 'completed' && checkout.cartSelectionId) {
    await CatalogCartSelection.deleteOne({ ...cartOwner(checkout.buyerId, checkout.commerceSource), selectionId: checkout.cartSelectionId }, { session })
      .maxTimeMS(QUERY_TIMEOUT_MS);
  }
  return receipt(checkout);
};

const beginCheckout = async (buyerId, listingId, body, source) => {
  const { offerId, quantity, unitPricePaise, cartSelectionId, pricingFingerprint } = body;
  const requestId = validRequestId(body.requestId);
  if (cartSelectionId !== undefined) validRequestId(cartSelectionId, 'cart selection');
  if (typeof offerId !== 'string' || offerId.length > 40) fail(400, 'Select a valid Offer.');
  validQuantity(quantity);
  if (!Number.isSafeInteger(unitPricePaise) || unitPricePaise < 0 || !Number.isSafeInteger(unitPricePaise * quantity)) {
    fail(400, 'Confirm the displayed price before beginning checkout.');
  }
  if (pricingFingerprint !== undefined && (typeof pricingFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(pricingFingerprint))) {
    fail(400, 'Confirm the current checkout price.');
  }
  const existing = await findCheckout(buyerId, requestId, null, source);
  const hasLegacyAddress = existing && !existing.destinationRegion?.addressFingerprint && body.deliveryAddress === undefined;
  const address = hasLegacyAddress ? null : normalizeDeliveryAddress(body.deliveryAddress);
  const pincode = address?.pincode ?? body.pincode;
  if (typeof pincode !== 'string' || !OFFER_PINCODE.test(pincode)) fail(400, 'Enter a six-digit Indian PIN code.', { field: 'pincode' });
  const district = address?.district ?? normalizeDistrict(body.district);
  const addressFingerprint = address && createHash('sha256').update(JSON.stringify([String(buyerId), address])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify([
    listingId, offerId, quantity, pincode, unitPricePaise, ...(cartSelectionId ? [cartSelectionId] : []),
    ...(district ? [['district', district]] : []),
    ...(pricingFingerprint ? [['pricing', pricingFingerprint]] : []),
    ...(addressFingerprint ? [['deliveryAddress', addressFingerprint]] : []),
  ])).digest('hex');
  const destinationRegion = existing ? existing.destinationRegion : { ...verifyDeliveryAddress(address), addressFingerprint };
  const selection = { listingId, offerId, pincode, unitPricePaise, destinationRegion };
  const partnerCoverageCheckedAt = existing || source === APIE ? undefined : await checkPartnerBeforeWrite(buyerId, selection);
  const transaction = source === APIE ? runApieWriteTransaction : runCatalogTransaction;
  return transaction(async (session) => {
    const prior = await findCheckout(buyerId, requestId, session, source);
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail(409, 'This request ID already belongs to a different checkout.');
      return settle(prior, 'reserved', session);
    }

    if (cartSelectionId) {
      const cart = await CatalogCartSelection.updateOne({ ...cartOwner(buyerId, source), selectionId: cartSelectionId, listingId, offerId, quantity, unitPricePaise },
        { $set: { lastCheckoutRequestId: requestId } }, { session, timestamps: false }).maxTimeMS(QUERY_TIMEOUT_MS);
      if (cart.matchedCount !== 1) fail(409, 'Your test cart changed. Reload it before starting checkout.');
    }
    let active;
    const selected = await confirmSelection(buyerId, { ...selection, partnerCoverageCheckedAt }, session, source, async ({ listing, offer }) => {
      active = await findAvailableHold(buyerId, listing.offerId, source, session);
      // An expired hold owned by this buyer can be released and reused in this transaction.
      if (offer.availableQuantity < quantity - (active?.quantity ?? 0)) {
        fail(409, 'There is not enough stock for this checkout.');
      }
    });
    const { listing } = selected;
    const pricing = source === APIE ? null : await readPromotionPricing(selected, destinationRegion, quantity, session);
    if (pricing && (pricing.discountBreakdown.length || pricingFingerprint) && pricingFingerprint !== pricing.fingerprint) {
      fail(409, 'Confirm the price for your delivery address.', { priceQuote: quoteView(pricing) });
    }
    if (source !== APIE) active = await findAvailableHold(buyerId, listing.offerId, source, session);
    if (active) await settle(active, 'expired', session);
    const hold = await CatalogOffer.updateOne({ _id: listing.offerId, sellingPricePaise: unitPricePaise, stock: { $gte: quantity } },
      { $inc: { stock: -quantity } }, { session }).maxTimeMS(QUERY_TIMEOUT_MS);
    if (hold.matchedCount !== 1) fail(409, 'There is not enough stock for this checkout.');

    const orderLine = source === APIE ? {
      productId: selected.preview.productId, variantId: selected.offer.variantId, title: selected.preview.title,
      options: selected.offer.options, sellerName: selected.preview.sellerName, returnWindowDays: selected.offer.returnWindowDays,
      currency: selected.offer.currency, approvalHash: selected.snapshotHash, totalPaise: unitPricePaise * quantity,
      deliveryMethod: selected.checkoutCoverage.method,
    } : undefined;
    const checkout = new CatalogCheckout({ commerceSource: source, orderLine, buyerId, requestId, fingerprint, cartSelectionId, offerId: listing.offerId, listingId: listing._id,
      publicOfferId: offerId, publicListingId: listingId, destinationPincode: pincode, destinationRegion,
      quantity, unitPricePaise: pricing?.unitPricePaise ?? unitPricePaise, pricing: pricing ?? undefined, partnerCoverageCheckedAt,
      status: 'reserved', expiresAt: new Date(Date.now() + HOLD_TIME_MS) });
    await checkout.save({ session });
    return receipt(checkout);
  });
};

const requestedCheckout = (buyerId, id, action, source) => {
  const requestId = validRequestId(id);
  const transaction = source === APIE && action !== 'reserved' ? runApieWriteTransaction : runCatalogTransaction;
  return transaction(async (session) => {
    const checkout = await findCheckout(buyerId, requestId, session, source);
    if (!checkout) fail(404, 'Checkout is unavailable.');
    if (checkout.sandboxPayment && ['completed', 'failed'].includes(action)) {
      fail(409, 'Check the Razorpay test payment to confirm this checkout.');
    }
    return settle(checkout, action, session);
  });
};

const readCheckout = (buyerId, requestId, source) => requestedCheckout(buyerId, requestId, 'reserved', source);
const finishCheckout = (buyerId, requestId, action, source) => {
  if (!['completed', 'failed', 'cancelled'].includes(action)) fail(400, 'Choose a valid checkout action.');
  return requestedCheckout(buyerId, requestId, action, source);
};

const paymentTerms = checkout => ({
  keyId: checkout.sandboxPayment.keyId, orderId: checkout.sandboxPayment.orderId,
  amount: checkout.quantity * checkout.unitPricePaise, receipt: `lkh_${checkout._id}`,
});

const feeInPaise = (amount, basisPoints) => (BigInt(amount) * BigInt(basisPoints) + 5000n) / 10000n;
const configuredBasisPoints = (name, fallback) => {
  const rate = Number(process.env[name] || fallback);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail(503, 'The test earnings fee configuration is unavailable.');
  return Math.round(rate * 100);
};

const prepareEarning = (checkout, sellerId) => {
  const grossPaise = checkout.quantity * checkout.unitPricePaise;
  const discount = source => checkout.quantity * (checkout.pricing?.discountBreakdown
    .find(row => row.source === source)?.unitDiscountPaise || 0);
  const sellerDiscountPaise = discount('sellerCoupon');
  const eventDiscountPaise = discount('platformEvent');
  const eventCommission = feeInPaise(eventDiscountPaise, checkout.pricing?.campaignCommissionBasisPoints || 0);
  const platformFee = feeInPaise(grossPaise, configuredBasisPoints('COMMISSION_RATE', '0'));
  const gatewayFee = feeInPaise(grossPaise, configuredBasisPoints('RAZORPAY_FEE_RATE', '2.36'));
  const net = BigInt(grossPaise) - eventCommission - platformFee - gatewayFee;
  if (net < 0n) fail(409, 'The test sale fees exceed the merchandise price. Review the campaign commission.');
  return { sellerId, grossPaise, sellerDiscountPaise, eventDiscountPaise,
    eventCommissionPaise: Number(eventCommission), platformFeePaise: Number(platformFee),
    gatewayFeePaise: Number(gatewayFee), netPaise: Number(net) };
};

const openSandbox = async (buyerId, id) => {
  const requestId = validRequestId(id);
  const keyId = sandbox.sandboxKeyId();
  if (!keyId) fail(503, 'Razorpay Test Mode credentials are required.');
  const initial = await findCheckout(buyerId, requestId, null);
  if (!initial?.cartSelectionId) fail(404, 'This test cart checkout is unavailable.');
  if (initial.status !== 'reserved' || initial.expiresAt <= new Date()) fail(409, 'This reservation is no longer active.');
  const selection = checkoutSelection(initial);
  const partnerCoverageCheckedAt = await checkPartnerBeforeWrite(buyerId, selection);
  const pending = await runCatalogTransaction(async (session) => {
    const checkout = await findCheckout(buyerId, requestId, session);
    if (!checkout?.cartSelectionId) fail(404, 'This test cart checkout is unavailable.');
    if (checkout.status !== 'reserved' || checkout.expiresAt <= new Date()) return null;
    if (checkout.quantity * checkout.unitPricePaise < 100) fail(409, 'This test payment needs an amount of at least ₹1.00.');
    if (checkout.sandboxPayment && checkout.sandboxPayment.keyId !== keyId) fail(409, 'The Razorpay Test Mode key changed during checkout.');
    const selected = await confirmSelection(buyerId, { ...selection, partnerCoverageCheckedAt }, session);
    await verifyReservedPrice(checkout, selected, session);
    const create = !checkout.sandboxPayment;
    if (create) checkout.sandboxPayment = { startedAt: new Date(), keyId, earning: prepareEarning(checkout, selected.draft.sellerId) };
    if (partnerCoverageCheckedAt) checkout.partnerCoverageCheckedAt = partnerCoverageCheckedAt;
    if (create || partnerCoverageCheckedAt) await checkout.save({ session });
    return { terms: paymentTerms(checkout), create };
  });
  if (!pending) fail(409, 'This reservation is no longer active.');

  const orderId = pending.terms.orderId || await sandbox.createOrRecoverOrder(pending.terms, pending.create);
  const ready = await runCatalogTransaction(async (session) => {
    const current = await findCheckout(buyerId, requestId, session);
    if (!current?.sandboxPayment || (current.sandboxPayment.orderId && current.sandboxPayment.orderId !== orderId)) {
      fail(409, 'The Razorpay test order no longer matches this checkout.');
    }
    if (!current.sandboxPayment.orderId) {
      current.sandboxPayment.orderId = orderId;
      await current.save({ session });
    }
    const checkout = await settle(current, 'reserved', session);
    if (checkout.status !== 'reserved') return { checkout, canOpen: false };
    try {
      const selected = await confirmSelection(buyerId, checkoutSelection(current), session);
      await verifyReservedPrice(current, selected, session);
      if (current.expiresAt <= new Date()) return { checkout, canOpen: false };
      if (!current.sandboxPayment.readyAt) {
        current.sandboxPayment.readyAt = new Date();
        await current.save({ session });
      }
      return { checkout: receipt(current), canOpen: true };
    } catch (error) {
      if (![403, 409].includes(error.statusCode)) throw error;
      return { checkout, canOpen: false, message: error.message };
    }
  });
  if (!ready.canOpen) fail(409, ready.message || 'This Offer or its reservation is no longer available.');
  return { checkout: ready.checkout, keyId, orderId, amount: pending.terms.amount, currency: 'INR' };
};

const verifySandboxCapture = async (initial, source) => {
  if (initial.sandboxPayment.capturedPaymentId) return receipt(initial);
  const terms = paymentTerms(initial);
  const paymentId = await sandbox.capturedPayment(terms, source);
  return runCatalogTransaction(async (session) => {
    const checkout = await findCheckout(initial.buyerId, initial.requestId, session);
    if (checkout?.sandboxPayment?.orderId !== terms.orderId) fail(409, 'The Razorpay test order changed.');
    if (checkout.sandboxPayment.capturedPaymentId) return receipt(checkout);
    if (checkout.status === 'reserved') {
      const orderWasReady = !checkout.pricing || checkout.sandboxPayment.readyAt;
      try { await settle(checkout, orderWasReady ? 'completed' : 'cancelled', session); }
      catch (error) {
        if (![403, 409].includes(error.statusCode)) throw error;
        await settle(checkout, 'cancelled', session);
      }
    }
    checkout.sandboxPayment.capturedPaymentId = paymentId;
    if (checkout.status === 'completed' && checkout.sandboxPayment.earning) checkout.sandboxPayment.earning.postedAt = new Date();
    await checkout.save({ session });
    return receipt(checkout);
  });
};

const verifySandbox = async (buyerId, id, callback) => {
  const initial = await findCheckout(buyerId, validRequestId(id), null);
  if (!initial?.sandboxPayment?.orderId) fail(404, 'This Razorpay test checkout is unavailable.');
  return verifySandboxCapture(initial, { callback });
};

const settleSandboxWebhook = async ({ kind, orderId, paymentId, amount, fullRefundReported }) => {
  const initial = await CatalogCheckout.findOne({ 'sandboxPayment.orderId': { $eq: orderId, $type: 'string' } })
    .maxTimeMS(QUERY_TIMEOUT_MS);
  if (!initial) return;
  if (amount !== paymentTerms(initial).amount) fail(400, 'The Razorpay test payment total did not match this checkout.');
  if (kind === 'capture') {
    await verifySandboxCapture(initial, { paymentId });
    return;
  }
  const { capturedPaymentId, earning } = initial.sandboxPayment;
  if (capturedPaymentId && capturedPaymentId !== paymentId) fail(400, 'The Razorpay test refund did not match this payment.');
  if (earning && !earning.postedAt && initial.status === 'reserved' && initial.expiresAt > new Date()) {
    fail(503, 'The test checkout capture is still being confirmed.');
  }
  if (!earning?.postedAt || earning.reversedAt) return;
  if (!await reconcileSandboxEarning(initial) && fullRefundReported) {
    fail(503, 'Razorpay Test Mode has not yet confirmed the full refund.');
  }
};

const earningFilter = sellerId => ({
  'sandboxPayment.earning.sellerId': sellerId, 'sandboxPayment.earning.postedAt': { $type: 'date' },
});
const earningView = ({ _id, publicOfferId, sandboxPayment: { earning } }) => ({
  id: String(_id), offerId: publicOfferId, grossPaise: earning.grossPaise, netPaise: earning.netPaise,
  sellerDiscountPaise: earning.sellerDiscountPaise, eventDiscountPaise: earning.eventDiscountPaise,
  eventCommissionPaise: earning.eventCommissionPaise, platformFeePaise: earning.platformFeePaise,
  gatewayFeePaise: earning.gatewayFeePaise, postedAt: earning.postedAt, reversedAt: earning.reversedAt,
});
const readSandboxEarnings = async sellerId => (await CatalogCheckout.find(earningFilter(sellerId))
  .select('publicOfferId sandboxPayment.earning').sort({ 'sandboxPayment.earning.postedAt': -1, _id: -1 })
  .limit(30).lean().maxTimeMS(QUERY_TIMEOUT_MS)).map(earningView);

const reconcileSandboxEarning = async (checkout) => {
  if (checkout.sandboxPayment.earning.reversedAt) return earningView(checkout);
  const { capturedPaymentId, earning } = checkout.sandboxPayment;
  if (!await sandbox.hasFullProcessedRefund(paymentTerms(checkout), capturedPaymentId)) return null;
  const filter = { _id: checkout._id, ...earningFilter(earning.sellerId), 'sandboxPayment.capturedPaymentId': capturedPaymentId };
  const reversalPath = 'sandboxPayment.earning.reversedAt';
  const reversed = await CatalogCheckout.findOneAndUpdate({ ...filter, [reversalPath]: { $exists: false } },
    { $set: { [reversalPath]: new Date() } }, { returnDocument: 'after' }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return earningView(reversed || await CatalogCheckout.findOne(filter).lean().maxTimeMS(QUERY_TIMEOUT_MS));
};

const checkSandboxEarningRefund = async (sellerId, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) fail(400, 'Choose a valid test earning.');
  const checkout = await CatalogCheckout.findOne({ _id: id, ...earningFilter(sellerId) }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!checkout) fail(404, 'This test earning is unavailable.');
  const earning = await reconcileSandboxEarning(checkout);
  if (!earning) fail(409, 'Razorpay Test Mode has not confirmed a full refund for this payment.');
  return earning;
};

const sweepExpiredCheckouts = async (source = null) => {
  const rows = await CatalogCheckout.find({ commerceSource: source, status: 'reserved', expiresAt: { $lte: new Date() } })
    .sort({ expiresAt: 1 }).limit(SWEEP_LIMIT).select('buyerId requestId').lean().maxTimeMS(QUERY_TIMEOUT_MS);
  let failures = 0;
  for (const row of rows) {
    try {
      await readCheckout(row.buyerId, row.requestId, source);
    } catch {
      failures += 1;
    }
  }
  if (failures) throw Object.assign(new Error('One or more reservations could not be released.'), { examined: rows.length, failures });
  return { examined: rows.length, failures: 0 };
};

const checkoutExpiryStatus = async () => {
  const overdue = await CatalogCheckout.findOne({ commerceSource: APIE, status: 'reserved', expiresAt: { $lte: new Date() } })
    .sort({ expiresAt: 1 }).select('expiresAt -_id').lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return { oldestOverdueSeconds: overdue ? Math.max(0, Math.floor((Date.now() - overdue.expiresAt) / 1000)) : null };
};

const startCheckoutExpiry = () => {
  const pilotEnabled = () => isCatalogPilotEnabled(mongoose.connection);
  const apieEnabled = () => isApieCommerceEnabled(mongoose.connection);
  if (!pilotEnabled() && !apieEnabled()) return () => {};
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      if (pilotEnabled()) {
        try { await sweepExpiredCheckouts(); } catch (error) { logCatalogIssue('catalog_pilot_expiry_failed', error); }
      }
      if (apieEnabled()) {
        try { recordExpirySweep(await sweepExpiredCheckouts(APIE)); }
        catch (error) {
          recordExpirySweep({ examined: error.examined ?? 0, failures: error.failures ?? 1 });
          logCatalogIssue('catalog_apie_expiry_failed', error);
        }
      }
    }
    finally { running = false; }
  };
  const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};

module.exports = { APIE, readCart, readCheckoutCart, confirmCartOffer, saveCart, removeCart, beginCheckout, readCheckout, finishCheckout, openSandbox, verifySandbox,
  settleSandboxWebhook, readSandboxEarnings, checkSandboxEarningRefund, sweepExpiredCheckouts, startCheckoutExpiry, checkoutExpiryStatus };
