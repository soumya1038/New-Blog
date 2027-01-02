const Razorpay        = require('razorpay');
const crypto          = require('crypto');
const mongoose        = require('mongoose');
const Order           = require('../models/Order');
const Product         = require('../models/Product');
const Coupon          = require('../models/Coupon');
const { HOLD_MS, transferHold } = require('../services/couponHolds');
const { enterCouponBurst } = require('../services/couponBurst');
const { reserveCoupons, captureOrder, releaseCoupons } = require('../services/couponReservations');
const cloudinary      = require('../utils/cloudinary');
const { enqueueEmailJob } = require('../jobs/queueService');
const { reverseEarningsForOrder } = require('./earningsController');
const { enqueueOrderFulfillment } = require('../services/marketplaceFulfillmentService');
const { readCodes, priceCheckout, sanitizeShippingAddress, validateDelivery } = require('../services/checkoutPricing');
const { logError } = require('../utils/safeErrorLog');
const { makeReturnPolicy } = require('../utils/orderReturnPolicy');
const { reconcileRefundWebhook } = require('../services/orderReturnSettlement');
const { runOnce, runDatabaseOnce } = require('../services/idempotencyService');
const { refundExpiredCapturedPayment, rejectLateCouponPayment } = require('../services/paymentReservationService');
const { getRazorpayProviderTimeoutMs, withProviderTimeout } = require('../utils/providerTimeouts');
const { parseVariantId, resolvePurchaseVariant, inventoryMutation, orderProductQuantities } = require('../utils/purchaseVariant');
const { priceIssue, deliverable } = require('../services/marketplacePreview');
const moderationCheckout = require('../services/moderationCheckout');

const razorpay = () => new Razorpay({
  key_id:     process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const MIN_PAYMENT_PAISE = 100; // Razorpay minimum ₹1 = 100 paise
const MAX_ORDER_ITEM_QTY = Number(process.env.MAX_ORDER_ITEM_QTY || 99);
const MAX_PAYMENT_ITEMS = Math.max(1, Number(process.env.MAX_PAYMENT_ITEMS || 100));
const ORDER_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.ORDER_QUERY_MAX_TIME_MS) || 5000);
const PAYMENT_RESERVATION_TTL_MINUTES = Math.max(
  5,
  Math.min(24 * 60, Number(process.env.PAYMENT_RESERVATION_TTL_MINUTES) || 30)
);
const MAX_PENDING_PAYMENT_ORDERS_PER_USER = Math.max(
  1,
  Math.min(20, Number(process.env.MAX_PENDING_PAYMENT_ORDERS_PER_USER) || 3)
);
const SUPPORTED_PAYMENT_CURRENCIES = new Set(['INR', 'USD']);
const REFUNDABLE_ORDER_STATUSES = new Set(['pending_payment', 'failed', 'paid', 'processing', 'shipped', 'delivered', 'completed']);
const FULFILLED_ORDER_STATUSES = new Set(['paid', 'processing', 'shipped', 'delivered', 'completed']);
const PAYMENT_ID_MAX_LENGTH = 100;
const PAYMENT_SIGNATURE_MAX_LENGTH = 128;
const genericPaymentError = 'Payment processing failed. Please try again later.';
const IDEMPOTENCY_KEY_MIN_LENGTH = 16;
const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
const IDEMPOTENCY_EVENT_RETENTION_MS = Math.max(
  30,
  Math.min(3650, Number(process.env.IDEMPOTENCY_EVENT_RETENTION_DAYS) || 730)
) * 24 * 60 * 60 * 1000;

const toPaise = (amount) => Math.round(Number(amount || 0) * 100);

const boundedString = (value = '', maxLength = 200) =>
  String(value || '')
    .replace(/\0/g, '')
    .trim()
    .slice(0, maxLength);

const isSafeHttpsUrl = (value, maxLength = 4096) => {
  const text = String(value || '').trim();
  if (!text || text.length > maxLength) return false;

  try {
    const parsed = new URL(text);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !/[\s\\]/.test(parsed.hostname);
  } catch (error) {
    return false;
  }
};

const RAZORPAY_PROVIDER_TIMEOUT_MS = getRazorpayProviderTimeoutMs();
const callRazorpay = (promise, label) =>
  withProviderTimeout(promise, label, RAZORPAY_PROVIDER_TIMEOUT_MS);

const isBoundedText = (value, maxLength) => {
  const text = String(value || '').trim();
  return Boolean(text) && text.length <= maxLength;
};

const secureHexCompare = (expected, received) => {
  const expectedValue = String(expected || '');
  const receivedValue = String(received || '');

  if (!expectedValue || !receivedValue) return false;
  if (!/^[a-f0-9]+$/i.test(expectedValue) || !/^[a-f0-9]+$/i.test(receivedValue)) return false;
  if (expectedValue.length % 2 !== 0 || receivedValue.length % 2 !== 0) return false;

  let expectedBuffer;
  let receivedBuffer;
  try {
    expectedBuffer = Buffer.from(expectedValue, 'hex');
    receivedBuffer = Buffer.from(receivedValue, 'hex');
  } catch (error) {
    return false;
  }

  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
};

const parseOrderQuantity = (value, minimum = 1) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > MAX_ORDER_ITEM_QTY) {
    return null;
  }
  return parsed;
};

const normalizeIdempotencyKey = value => {
  const candidate = Array.isArray(value) ? value[0] : value;
  const normalized = String(candidate || '').trim();
  if (
    normalized.length < IDEMPOTENCY_KEY_MIN_LENGTH ||
    normalized.length > IDEMPOTENCY_KEY_MAX_LENGTH ||
    !/^[A-Za-z0-9._:-]+$/.test(normalized)
  ) {
    return '';
  }
  return normalized;
};

const sha256 = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');

const buildCheckoutRequestHash = ({ items, shippingAddress, couponCode, currency, couponQuote, couponHoldId }) => sha256(
  JSON.stringify({
    items: items.map(item => ({
      productId: String(item.productId || ''),
      qty: Number(item.qty ?? 1),
      ...(item.variantId && { variantId: item.variantId }),
      ...(item.expectedUnitPricePaise !== undefined && { expectedUnitPricePaise: item.expectedUnitPricePaise }),
    })),
    shippingAddress,
    couponCode,
    currency,
    ...(couponQuote && { couponQuote }),
    ...(couponHoldId && { couponHoldId }),
  })
);

const getStoredOrderBreakdown = order => ({
  subtotal: Math.round((order.items || []).reduce((sum, item) => sum + Number(item.subtotal || 0), 0) * 100) / 100,
  ...(order.eventDiscount && { eventDiscount: order.eventDiscount }),
  couponDiscount: Number(order.couponDiscount || 0),
  shippingFee: Number(order.shippingFee || 0),
  platformFee: Number(order.platformFee || 0),
  total: Number(order.total || 0),
});

const sendExistingCheckoutResponse = async (res, order, requestHash) => {
  if (!order || order.checkoutRequestHash !== requestHash) {
    return res.status(409).json({
      success: false,
      message: 'This checkout request key was already used for different cart details.',
    });
  }

  if (FULFILLED_ORDER_STATUSES.has(order.status)) {
    return res.json({
      success: true,
      alreadyProcessed: true,
      orderId: order._id,
      orderNumber: order.orderNumber,
    });
  }

  if (order.status !== 'pending_payment') {
    return res.status(409).json({
      success: false,
      message: 'This checkout attempt is no longer active. Start a new payment attempt.',
    });
  }

  if (!order.payment?.razorpayOrderId) {
    res.set('Retry-After', '2');
    return res.status(409).json({
      success: false,
      message: 'This checkout is still being initialized. Please retry in a moment.',
      retryAfterSeconds: 2,
    });
  }

  const couponExpiresAt = order.payment.couponExpiresAt || order.payment.reservationExpiresAt;
  if (order.couponClaims?.length && !(couponExpiresAt > new Date())) {
    return res.status(409).json({ success: false, message: 'Reservation expired.' });
  }
  if (order.items.some(item=>item.qcApproval)) {
    if (!(order.payment.reservationExpiresAt > new Date())) return res.status(409).json({success:false,message:'Reservation expired.'});
    await moderationCheckout.recheck(order);
  }
  return res.json({
    success: true,
    reused: true,
    orderId: order._id,
    razorpayOrderId: order.payment.razorpayOrderId,
    amount: toPaise(order.total),
    currency: String(order.currency || 'INR').toUpperCase(),
    keyId: process.env.RAZORPAY_KEY_ID,
    ...(order.couponClaims?.length && { couponExpiresAt, serverNow: new Date() }),
    breakdown: getStoredOrderBreakdown(order),
  });
};

const paymentMatchesOrder = (paymentEntity = {}, order, razorpayOrderId) => {
  const expectedAmount = toPaise(order.total);
  const paymentAmount = Number(paymentEntity.amount);
  const paymentCurrency = String(paymentEntity.currency || '').toUpperCase();
  const orderCurrency = String(order.currency || 'INR').toUpperCase();

  return (
    isBoundedText(paymentEntity.id, PAYMENT_ID_MAX_LENGTH) &&
    paymentEntity.order_id === razorpayOrderId &&
    paymentEntity.status === 'captured' &&
    paymentAmount === expectedAmount &&
    paymentCurrency === orderCurrency
  );
};

const refundMatchesOrder = (refundEntity = {}, order) => {
  const expectedAmount = toPaise(order.total);
  const refundAmount = Number(refundEntity.amount);
  const refundCurrency = String(refundEntity.currency || order.currency || 'INR').toUpperCase();
  const orderCurrency = String(order.currency || 'INR').toUpperCase();
  const refundPaymentId = boundedString(refundEntity.payment_id, PAYMENT_ID_MAX_LENGTH);
  const storedPaymentId = boundedString(order.payment?.razorpayPaymentId, PAYMENT_ID_MAX_LENGTH);
  const refundOrderId = boundedString(refundEntity.order_id, PAYMENT_ID_MAX_LENGTH);
  const storedOrderId = boundedString(order.payment?.razorpayOrderId, PAYMENT_ID_MAX_LENGTH);

  return (
    Boolean(refundPaymentId) &&
    Boolean(storedPaymentId) &&
    refundPaymentId === storedPaymentId &&
    (!refundOrderId || refundOrderId === storedOrderId) &&
    refundAmount === expectedAmount &&
    refundCurrency === orderCurrency
  );
};

const restorePhysicalStock = async (items = [], session = null) => {
  for (const item of items.filter(i => i.type === 'physical')) {
    const qty = parseOrderQuantity(item.qty);
    if (!qty) continue;
    const [filter, update] = inventoryMutation(item.productId, item.variantId, qty, item.qcOfferId);
    await moderationCheckout.move(item.qcOfferId,qty,session);
    const restored = await Product.updateOne(filter, update, session ? { session } : undefined).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (item.qcOfferId && !restored.modifiedCount) throw new Error('Inventory restoration failed.');
  }
};

const markPaymentOrderFailed = async (order, reason) => {
  if (!order?._id) return;
  const cleanupSession = await mongoose.startSession();
  cleanupSession.startTransaction();
  try {
    await restorePhysicalStock(order.items || [], cleanupSession);
    const failResult = await Order.updateOne(
      {
        _id: order._id,
        status: 'pending_payment',
        'payment.razorpayPaymentId': '',
      },
      {
        $set: {
          status: 'failed',
          inventoryReleased: true,
          notes: boundedString(reason, 1000),
          'payment.reservationExpiresAt': null,
          'payment.expiryCheckStartedAt': null,
        },
      },
      { session: cleanupSession }
    ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (failResult.modifiedCount !== 1) {
      throw new Error('Unable to mark failed payment order after provider failure.');
    }
    await releaseCoupons(order, cleanupSession);
    await cleanupSession.commitTransaction();
  } catch (error) {
    await cleanupSession.abortTransaction();
    throw error;
  } finally {
    cleanupSession.endSession();
  }
};

const releasePhysicalStockOnce = async order => {
  if (!order?._id || order.inventoryReleased) return false;
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const claimResult = await Order.updateOne(
      { _id: order._id, inventoryReleased: { $ne: true } },
      { $set: { inventoryReleased: true } },
      { session }
    ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (claimResult.modifiedCount !== 1) {
      await session.abortTransaction();
      return false;
    }

    await restorePhysicalStock(order.items || [], session);
    await require('../services/campaignEarnings').reverseCampaignEarnings(order, session);
    await releaseCoupons(order, session);
    await session.commitTransaction();
    return true;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  POST /api/payments/create-order
// ─────────────────────────────────────────────────────────────────────────────
exports.createPaymentOrder = async (req, res) => {
  let finishBurst;
  let checkoutKeyHash;
  let checkoutRequestHash;
  const session = await mongoose.startSession(); // for atomic stock reservation
  session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  try {
    const { items: requestedItems, shippingAddress, couponCode, currency = 'INR' } = req.body;
    const orderCurrency = String(currency || 'INR').toUpperCase();
    if (!Array.isArray(requestedItems) || !requestedItems.length) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Cart is empty.' });
    }
    if (requestedItems.length > MAX_PAYMENT_ITEMS) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: `Too many items in one payment request. Please keep it under ${MAX_PAYMENT_ITEMS}.` });
    }
    if (!SUPPORTED_PAYMENT_CURRENCIES.has(orderCurrency)) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Unsupported payment currency.' });
    }

    // ── Fetch all products at current DB prices (never trust client) ──────────
    const items = requestedItems.map(item => ({
      productId: item?.productId,
      qty: item?.qty,
      variantId: parseVariantId(item?.variantId),
      expectedUnitPricePaise: item?.expectedUnitPricePaise,
    }));
    if (items.some(item => !mongoose.isValidObjectId(item.productId) || item.variantId === null)) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Invalid product in cart.' });
    }
    const productIds = [...new Set(items.map(item => String(item.productId).toLowerCase()))];
    const lineKeys = new Set(items.map(item => JSON.stringify([String(item.productId).toLowerCase(), item.variantId])));
    if (lineKeys.size !== items.length) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Duplicate cart selection.' });
    }

    const idempotencyKey = normalizeIdempotencyKey(req.get('Idempotency-Key'));
    if (!idempotencyKey) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'A valid Idempotency-Key header is required for checkout.',
      });
    }

    const codes = readCodes(couponCode, req.body.couponCodes, items.length);
    const normalizedCouponCode = codes.length === 1 ? codes[0] : '';
    const { couponQuote, couponHoldId } = req.body;
    if (couponHoldId != null && (!codes.length || typeof couponHoldId !== 'string' || couponHoldId.length !== 36)) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Invalid coupon reservation.' });
    }
    if ((codes.length > 1 || req.body.couponCodes !== undefined || couponQuote !== undefined) &&
        (typeof couponQuote !== 'string' || !/^[a-f0-9]{64}$/.test(couponQuote))) {
      await session.abortTransaction();
      return res.status(409).json({ success: false, message: 'Confirm a current coupon quote first.' });
    }
    const sanitizedShippingAddress = sanitizeShippingAddress(shippingAddress);
    checkoutKeyHash = sha256(`${req.user._id}:${idempotencyKey}`);
    checkoutRequestHash = buildCheckoutRequestHash({
      items,
      shippingAddress: sanitizedShippingAddress,
      couponCode: codes.length > 1 ? codes : normalizedCouponCode,
      couponQuote, couponHoldId,
      currency: orderCurrency,
    });

    if (!couponHoldId) finishBurst = await enterCouponBurst(codes, req.user._id, checkoutKeyHash);
    const existingOrder = await Order.findOne({ buyerId: req.user._id, checkoutKeyHash })
      .select('+checkoutKeyHash +checkoutRequestHash +sellerPricing')
      .session(session)
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (existingOrder) {
      await session.abortTransaction();
      return await sendExistingCheckoutResponse(res, existingOrder, checkoutRequestHash);
    }

    const pendingOrderCount = await Order.countDocuments({
      buyerId: req.user._id,
      status: 'pending_payment',
      inventoryReleased: { $ne: true },
    })
      .session(session)
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (pendingOrderCount >= MAX_PENDING_PAYMENT_ORDERS_PER_USER) {
      await session.abortTransaction();
      return res.status(429).json({
        success: false,
        message: 'Too many unpaid checkouts are active. Complete or cancel one before starting another.',
      });
    }

    const dbProducts = await Product.find({ _id: { $in: productIds }, status: 'active', ...deliverable() })
      .session(session)
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);

    if (dbProducts.length !== productIds.length) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'One or more products are unavailable.' });
    }
    const mismatchedCurrencyProduct = dbProducts.find(
      product => String(product.currency || 'INR').toUpperCase() !== orderCurrency
    );
    if (mismatchedCurrencyProduct) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Cart contains products with mixed currencies.' });
    }

    // Resolve all terms before attempting any stock writes.
    const delivery = validateDelivery(dbProducts, shippingAddress, sanitizedShippingAddress);
    const productsById = new Map(dbProducts.map(product => [String(product._id), product]));
    const orderItems = [];
    const floors = new Map();
    for (const item of items) {
      const p = productsById.get(String(item.productId).toLowerCase());
      const variant = resolvePurchaseVariant(p, item.variantId);
      if (!variant || p.type === 'external') {
        await session.abortTransaction();
        return res.status(409).json({ success: false, message: 'A cart selection is unavailable. Choose it again on the product page.' });
      }
      const minimumQty = p.type === 'physical'
        ? Math.max(1, Number(p.physical?.minimumOrderQuantity) || 1)
        : 1;
      const qty = p.type === 'physical' ? parseOrderQuantity(item.qty ?? 1, minimumQty) : 1;
      if (!qty) {
        await session.abortTransaction();
        return res.status(400).json({ success: false, message: `Invalid quantity for "${p.title}".` });
      }
      const binding = await moderationCheckout.check(p,variant.id,sanitizedShippingAddress,session);
      if (binding) {
        floors.set(orderItems.length,binding.floor);
        delete binding.floor;
      }
      const price = variant.price ?? p.price;
      const issue = priceIssue(item.expectedUnitPricePaise, price);
      if (issue) {
        await session.abortTransaction();
        return res.status(issue.status).json(issue.body);
      }
      orderItems.push({
        ...(p.type === 'physical' && delivery),
        ...binding,
        productId:  p._id,
        ...(variant.id && { variantId: variant.id }),
        sellerId:   p.sellerId,
        type:       p.type,
        title:      variant.title || p.title,
        price,
        qty,
        subtotal:   Math.round(price * qty * 100) / 100,
        thumbnail:  variant.thumbnail || p.thumbnail,
        ...(p.type === 'physical' && { returnPolicy: makeReturnPolicy(p) }),
      });
    }

    const deadline = codes.length ? await transferHold(req.user._id, couponHoldId, couponQuote, codes, session) : null;
    const priced = await priceCheckout({ items: orderItems, products: dbProducts, codes, buyerId: req.user._id,
      address: sanitizedShippingAddress, floors, session });
    if ((couponQuote || priced.breakdown.eventDiscount) && priced.couponQuote !== couponQuote) {
      await session.abortTransaction();
      return res.status(409).json({ success: false, code: 'QUOTE_CHANGED', message: 'Your quote changed. Review the latest price and apply any coupons again.' });
    }
    const { subtotal, couponDiscount, shippingFee, platformFee, total } = priced.breakdown;
    const couponClaims = codes.length ? priced.claims : undefined;
    if (couponClaims || priced.settlement) priced.lines.forEach((row, index) => {
      if (priced.settlement) {
        orderItems[index].chargedMinor = priced.settlement[index].grossMinor;
        orderItems[index].eventDiscountMinor = row.eventDiscountPaise || 0;
        orderItems[index].eventName = row.eventName;
      }
      orderItems[index].couponDiscountMinor = row.discountPaise;
      orderItems[index].shippingDiscountMinor = row.shippingDiscountPaise;
      if (row.code) orderItems[index].appliedCode = row.code;
    });

    // ── Minimum amount check ──────────────────────────────────────────────────
    const amountInPaise = Math.round(total * 100);
    if (total > 0 && amountInPaise < MIN_PAYMENT_PAISE) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: 'Minimum payable amount is ₹1. Apply fewer discounts.' });
    }

    const downloadItems = orderItems.filter(i => i.type === 'digital').map(i => ({ productId: i.productId, count: 0 }));

    const couponExpiresAt = deadline || (couponClaims
      ? new Date(Math.min(Date.now() + HOLD_MS, ...priced.coupons.map(c => c.validUntil.getTime())))
      : undefined);
    // The coupon write serializes competing buyers before we touch inventory.
    const order = new Order({
      checkoutKeyHash, checkoutRequestHash, buyerId: req.user._id, items: orderItems,
      eventDiscount: priced.breakdown.eventDiscount, sellerPricing: priced.settlement,
      ...(priced.settlement && { settlementVersion: 1 }),
      couponClaims, couponCode: normalizedCouponCode, couponDiscount, shippingFee, platformFee,
      total, currency: orderCurrency, shipping: sanitizedShippingAddress, downloads: downloadItems,
      status: total === 0 ? 'paid' : 'pending_payment',
      payment: total === 0 ? { method: 'free', paidAt: new Date() } : {
        razorpayOrderId: '',
        couponExpiresAt,
        reservationExpiresAt: couponExpiresAt || new Date(Date.now() + PAYMENT_RESERVATION_TTL_MINUTES * 60 * 1000),
      },
    });
    await reserveCoupons(order, session);
    for (const line of orderItems) {
      if (line.type !== 'physical') continue;
      if (line.qcOfferId) await moderationCheckout.move(line.qcOfferId, -line.qty, session);
      const [filter, update] = inventoryMutation(line.productId, line.variantId, -line.qty, line.qcOfferId);
      const result = await Product.updateOne(filter, update, { session }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (result.modifiedCount !== 1) {
        await session.abortTransaction();
        return res.status(409).json({ success: false, message: 'An item just went out of stock. Refresh your cart.' });
      }
    }
    if (couponExpiresAt && couponExpiresAt <= new Date()) throw require('../services/couponReservations').conflict();
    await order.save({ session });
    if (total === 0) {
      await require('../services/campaignEarnings').postCampaignEarnings(order, session);
      await require('../services/couponReservations').removePurchasedLines(order, session);
      await require('../services/financialEvents').recordFulfillment(order, session);
    }
    await session.commitTransaction();
    finishBurst?.();
    if (total === 0) {
      await enqueueOrderFulfillment(order, { source: 'free-order' });
      return res.json({ success: true, free: true, orderId: order._id, orderNumber: order.orderNumber });
    }

    // Keep slow provider I/O outside the MongoDB transaction so checkout load does not hold DB locks.
    let rzpOrder;
    try {
      await moderationCheckout.recheck(order);
      rzpOrder = await callRazorpay(razorpay().orders.create({
        amount:   amountInPaise,
        currency: orderCurrency,
        receipt:  `lekhon_${order._id.toString().slice(-18)}`,
      }), 'Razorpay order creation');

      if (!isBoundedText(rzpOrder?.id, PAYMENT_ID_MAX_LENGTH) || Number(rzpOrder.amount) !== amountInPaise ||
          (rzpOrder.currency && rzpOrder.currency !== orderCurrency)) throw new Error('Provider order mismatch.');
      const linkResult = await Order.updateOne(
        {
          _id: order._id,
          buyerId: req.user._id,
          status: 'pending_payment',
          'payment.reservationExpiresAt': { $gt: new Date() },
          'payment.razorpayOrderId': '',
        },
        { $set: { 'payment.razorpayOrderId': rzpOrder.id } }
      ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);

      if (linkResult.modifiedCount !== 1) {
        throw new Error('Unable to link Razorpay order to local order.');
      }
    } catch (providerError) {
      await markPaymentOrderFailed(order, 'Razorpay order creation failed before checkout.');
      throw providerError;
    }

    res.json({
      success:          true,
      orderId:          order._id,
      razorpayOrderId:  rzpOrder.id,
      amount:           rzpOrder.amount,
      currency:          orderCurrency,
      keyId:            process.env.RAZORPAY_KEY_ID,
      ...(couponClaims && { couponExpiresAt, serverNow: new Date() }),
      breakdown:        priced.breakdown,
    });
  } catch (error) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    if (error?.deliveryField) return res.status(400).json({ success: false, code: 'INVALID_DELIVERY_ADDRESS',
      field: error.deliveryField, message: error.message });
    if (error?.couponStatus) return res.status(error.couponStatus).json({ success: false, message: error.message,
      ...(error.couponStatus === 409 && { code: 'COUPON_CONFLICT' }) });
    if (error?.qcConflict) return res.status(409).json({success:false,message:error.message});
    if (checkoutRequestHash && (error?.code === 11000 && error?.keyPattern?.checkoutKeyHash ||
        error?.hasErrorLabel?.('UnknownTransactionCommitResult'))) {
      const existingOrder = await Order.findOne({ buyerId: req.user._id, checkoutKeyHash })
        .select('+checkoutKeyHash +checkoutRequestHash +sellerPricing').maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (existingOrder) {
        return sendExistingCheckoutResponse(res, existingOrder, checkoutRequestHash).catch(() =>
          res.status(409).json({ success: false, message: 'Unable to revalidate this reservation.' }));
      }
    }
    if (error?.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'Availability changed during checkout. Refresh your cart and try again.' });
    }
    logError('[paymentController] createPaymentOrder:', error);
    res.status(500).json({ success: false, message: genericPaymentError });
  } finally {
    finishBurst?.();
    session.endSession();
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  POST /api/payments/verify
// ─────────────────────────────────────────────────────────────────────────────
exports.verifyPayment = async (req, res) => {
  try {
    const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (
      !mongoose.isValidObjectId(orderId) ||
      !isBoundedText(razorpay_order_id, PAYMENT_ID_MAX_LENGTH) ||
      !isBoundedText(razorpay_payment_id, PAYMENT_ID_MAX_LENGTH) ||
      !isBoundedText(razorpay_signature, PAYMENT_SIGNATURE_MAX_LENGTH)
    ) {
      return res.status(400).json({ success: false, message: 'Invalid payment verification payload.' });
    }

    const body     = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expected = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest('hex');

    if (!secureHexCompare(expected, razorpay_signature)) {
      return res.status(400).json({ success: false, message: 'Payment verification failed. Invalid signature.' });
    }

    const order = await Order.findOne({
      _id: orderId,
      buyerId: req.user._id,
      'payment.razorpayOrderId': razorpay_order_id,
    }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found for this payment.' });

    if (['failed', 'cancelled'].includes(order.status) && order.payment?.expiredAt && order.inventoryReleased) {
      const expiredPayment = await callRazorpay(
        razorpay().payments.fetch(razorpay_payment_id),
        'Razorpay payment lookup'
      );
      if (!paymentMatchesOrder(expiredPayment, order, razorpay_order_id)) {
        return res.status(400).json({ success: false, message: 'Payment details do not match the order.' });
      }
      await refundExpiredCapturedPayment(order, expiredPayment);
      return res.status(409).json({
        success: false,
        message: 'This payment arrived after the inventory reservation expired. An automatic refund has been initiated.',
      });
    }

    if (order.status === 'paid') {
      if (order.payment.razorpayPaymentId && order.payment.razorpayPaymentId !== razorpay_payment_id) {
        return res.status(409).json({ success: false, message: 'Payment does not match this order.' });
      }
      await enqueueOrderFulfillment(order, { source: 'verify-payment-retry' });
      return res.json({ success: true, orderNumber: order.orderNumber, orderId: order._id }); // idempotent
    }
    if (order.status !== 'pending_payment') {
      return res.status(409).json({ success: false, message: 'Order is not awaiting payment.' });
    }

    const payment = await callRazorpay(
      razorpay().payments.fetch(razorpay_payment_id),
      'Razorpay payment lookup'
    );
    const expectedAmount = toPaise(order.total);
    const paymentAmount = Number(payment?.amount);
    const paymentCurrency = String(payment?.currency || '').toUpperCase();
    const orderCurrency = String(order.currency || 'INR').toUpperCase();

    if (
      !payment || payment.id !== razorpay_payment_id ||
      payment.order_id !== razorpay_order_id ||
      payment.status !== 'captured' ||
      paymentAmount !== expectedAmount ||
      paymentCurrency !== orderCurrency
    ) {
      return res.status(400).json({ success: false, message: 'Payment details do not match the order.' });
    }

    if (await rejectLateCouponPayment(order, payment)) {
      return res.status(409).json({ success: false, message: 'Payment started after coupon expiry. A refund was requested.' });
    }
    const paidOrder = await captureOrder(
      {
        _id: order._id,
        buyerId: req.user._id,
        'payment.razorpayOrderId': razorpay_order_id,
        status: 'pending_payment'
      },
      {
        $set: {
          status: 'paid',
          'payment.razorpayPaymentId': razorpay_payment_id,
          'payment.razorpaySignature': '',
          'payment.paidAt': new Date(),
          'payment.reservationExpiresAt': null,
          'payment.expiryCheckStartedAt': null
        }
      }
    );

    if (!paidOrder) {
      const latestOrder = await Order.findOne({
        _id: order._id,
        buyerId: req.user._id,
        'payment.razorpayOrderId': razorpay_order_id,
      }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (
        latestOrder?.status === 'paid' &&
        (!latestOrder.payment?.razorpayPaymentId || latestOrder.payment.razorpayPaymentId === razorpay_payment_id)
      ) {
        await enqueueOrderFulfillment(latestOrder, { source: 'verify-payment-retry' });
        return res.json({ success: true, orderNumber: latestOrder.orderNumber, orderId: latestOrder._id });
      }
      if (['failed', 'cancelled'].includes(latestOrder?.status) && latestOrder.payment?.expiredAt && latestOrder.inventoryReleased) {
        await refundExpiredCapturedPayment(latestOrder, payment);
        return res.status(409).json({
          success: false,
          message: 'This payment arrived after the inventory reservation expired. An automatic refund has been initiated.',
        });
      }
      return res.status(409).json({ success: false, message: 'Order is not awaiting payment.' });
    }

    await enqueueOrderFulfillment(paidOrder, { source: 'verify-payment' });

    res.json({ success: true, orderNumber: paidOrder.orderNumber, orderId: paidOrder._id });
  } catch (error) {
    logError('[paymentController] verifyPayment:', error);
    res.status(500).json({ success: false, message: genericPaymentError });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  POST /api/payments/webhook/razorpay
// ─────────────────────────────────────────────────────────────────────────────
exports.razorpayWebhook = async (req, res) => {
  try {
    if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
      console.error('[paymentController] webhook secret is not configured.');
      return res.status(503).json({ success: false });
    }
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({ success: false });
    }

    const receivedSig = req.headers['x-razorpay-signature'];
    const expected    = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(req.body)
      .digest('hex');

    if (!secureHexCompare(expected, receivedSig)) return res.status(400).json({ success: false });

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch (parseError) {
      return res.status(400).json({ success: false });
    }

    if (!event || typeof event.event !== 'string') return res.status(400).json({ success: false });
    const status = await require('../services/financialEvents').receive(event, req.app?.get('io'));
    if (status === 200) return res.json({ success: true });
    return res.status(status).json({ success: false });
  } catch (error) {
    console.error('[payments] Webhook storage or validation failed', { code: Number(error.code) || 0 });
    return res.status(503).json({ success: false });
  }
};

// Invoked only after raw signature verification or a verified durable replay.
exports.applyFinancialEvent = async (event, io) => {
  if (event.event === 'payment.captured') {
    const paymentEntity = event.payload?.payment?.entity || {};
    const rzpOrderId = paymentEntity.order_id;
    const rzpPaymentId = paymentEntity.id;

    // Never consume a payment's retry key for a mismatched or unlinked event.
    if (typeof rzpOrderId !== 'string' || !/^order_[A-Za-z0-9_]{1,90}$/.test(rzpOrderId)) {
      return { status: 400, issue: 'payment_mismatch' };
    }
    const links = await Order.collection.find({ 'payment.razorpayOrderId': rzpOrderId }, {
      projection: { total: 1, currency: 1, status: 1, orderNumber: 1, inventoryReleased: 1,
        'payment.razorpayOrderId': 1, 'payment.razorpayPaymentId': 1, 'payment.paidAt': 1,
        'payment.expiredAt': 1, 'payment.couponExpiresAt': 1, 'couponClaims.couponId': 1, eventDiscount: 1 },
      limit: 2, maxTimeMS: ORDER_QUERY_MAX_TIME_MS,
    }).toArray();
    if (links.length !== 1) return { status: 200, issue: 'unmatched_payment' };
    const [order] = links;
    if (!paymentMatchesOrder(paymentEntity, order, rzpOrderId)) return { status: 400, issue: 'payment_mismatch' };
    if (order.payment.razorpayPaymentId && order.payment.razorpayPaymentId !== rzpPaymentId) {
      return { status: 200, issue: 'payment_mismatch' };
    }
    const capture = await runOnce({
      key: `razorpay:v2:payment-captured:${rzpPaymentId}`,
      scope: 'razorpay-webhook-payment',
      returnRecord: false,
      resourceType: 'RazorpayPayment',
      resourceId: rzpPaymentId,
      lockMs: 15 * 60 * 1000,
      retentionMs: IDEMPOTENCY_EVENT_RETENTION_MS,
      handler: async () => {
        const verified = await callRazorpay(razorpay().payments.fetch(rzpPaymentId), 'Payment webhook lookup');
        if (verified?.id !== rzpPaymentId || verified.captured !== true || verified.amount !== paymentEntity.amount ||
            verified.currency !== order.currency || !paymentMatchesOrder(verified, order, rzpOrderId)) {
          throw new Error('Unable to confirm captured payment.');
        }
        if ((order.couponClaims?.length || order.eventDiscount) && order.status === 'pending_payment') {
          if (await rejectLateCouponPayment(order, verified)) {
            return { expiredPaymentRefund: true, orderId: String(order._id) };
          }
        }

        if (['failed', 'cancelled'].includes(order.status) && order.payment?.expiredAt && order.inventoryReleased) {
          const refundResult = await refundExpiredCapturedPayment(order, verified);
          return {
            expiredPaymentRefund: true,
            orderId: order._id.toString(),
            refundResult,
          };
        }

        if (order.status === 'paid') {
          if (!order.payment?.razorpayPaymentId && rzpPaymentId) {
            const attached = await Order.updateOne(
              { _id: order._id, status: 'paid', total: order.total, currency: order.currency,
                'payment.razorpayOrderId': rzpOrderId, 'payment.razorpayPaymentId': '' },
              { $set: { 'payment.razorpayPaymentId': rzpPaymentId } }
            ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
            if (!attached.matchedCount) throw Error('Paid order linkage changed.');
          }
          // A previous owner may have died between transaction commit
          // and dispatch. The fulfillment job has a stable per-order ID.
          await enqueueOrderFulfillment(order, { source: 'razorpay-webhook' });
          return { alreadyPaid: true, orderId: order._id.toString() };
        }

        if (order.status !== 'pending_payment') {
          if (order.payment.paidAt && order.payment.razorpayPaymentId === rzpPaymentId) {
            return { alreadyPaid: true, orderId: String(order._id) };
          }
          console.warn('[paymentController] Ignored payment webhook for non-payable order:', order.orderNumber || order._id);
          return { ignored: true, reason: 'non_payable_status', orderId: order._id.toString(), status: order.status };
        }

        const paidOrder = await captureOrder(
          {
            _id: order._id,
            'payment.razorpayOrderId': rzpOrderId,
            'payment.razorpayPaymentId': { $in: [null, '', rzpPaymentId] },
            total: order.total, currency: order.currency,
            status: 'pending_payment'
          },
          {
            $set: {
              status: 'paid',
              'payment.razorpayPaymentId': rzpPaymentId,
              'payment.paidAt': new Date(),
              'payment.reservationExpiresAt': null,
              'payment.expiryCheckStartedAt': null
            }
          }
        );

        if (paidOrder) {
          await enqueueOrderFulfillment(paidOrder, { source: 'razorpay-webhook' });
          return { paid: true, orderId: paidOrder._id.toString() };
        }

        const latestOrder = await Order.findById(order._id).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
        if (['failed', 'cancelled'].includes(latestOrder?.status) && latestOrder.payment?.expiredAt && latestOrder.inventoryReleased) {
          const refundResult = await refundExpiredCapturedPayment(latestOrder, verified);
          return {
            expiredPaymentRefund: true,
            orderId: latestOrder._id.toString(),
            refundResult,
          };
        }

        if (latestOrder?.payment?.paidAt && latestOrder.payment.razorpayPaymentId === rzpPaymentId) {
          return { alreadyPaid: true, orderId: String(order._id) };
        }
        throw Error('Payment state changed during confirmation.');
      }
    });
    if (capture.response?.ignored || capture.response?.skipped) return { status: 200, issue: 'payment_review' };
    if (capture.inProgress) return { status: 503, issue: 'provider_retry' };
  }

  // ── COMPLETE refund webhook handling ──────────────────────────────────────
  if (['refund.created', 'refund.processed', 'refund.failed'].includes(event.event)) {
    const refundEntity = event.payload?.refund?.entity || {};
    if (await reconcileRefundWebhook(refundEntity)) return { status: 200 };
    const refundStatus = String(refundEntity.status || '').toLowerCase();
    if (event.event !== 'refund.processed' || refundStatus !== 'processed') {
      return { status: 200 };
    }
    const rzpRefundId = refundEntity.id;
    const rzpOrderId = refundEntity.order_id;
    const rzpPaymentId = refundEntity.payment_id;
    const filter = rzpOrderId ? { 'payment.razorpayOrderId': rzpOrderId } : { 'payment.razorpayPaymentId': rzpPaymentId };
    const orders = await Order.find(filter).limit(2).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (orders.length !== 1) return { status: 200, issue: 'unmatched_refund' };
    const [order] = orders;
    if (order.payment.cancellationRefundId && order.payment.cancellationRefundId !== rzpRefundId) {
      return { status: 200, issue: 'refund_mismatch' };
    }
    if (order.status === 'pending_payment' && !order.payment.razorpayPaymentId) {
      return { status: 503, issue: 'provider_retry' };
    }
    if (!refundMatchesOrder(refundEntity, order)) return { status: 200, issue: 'refund_mismatch' };
    const verifiedRefund = await callRazorpay(razorpay().payments.fetchRefund(rzpPaymentId, rzpRefundId), 'Refund webhook lookup');
    if (verifiedRefund?.id !== rzpRefundId || verifiedRefund.status !== 'processed' ||
        verifiedRefund.amount !== refundEntity.amount || verifiedRefund.currency !== order.currency ||
        !refundMatchesOrder(verifiedRefund, order)) return { status: 503, issue: 'provider_retry' };
    if (order.status === 'cancelled' && (order.payment.paidAt || order.payment.lateRefundInitiatedAt)) {
      await mongoose.connection.transaction(async session => {
        if (order.payment.cancellationRefundStatus || order.eventDiscount || order.settlementVersion) {
          const changed = await Order.updateOne({ _id: order._id, status: 'cancelled',
            'payment.cancellationRefundStatus': 'pending',
            'payment.cancellationRefundId': { $in: [rzpRefundId, null] },
          }, { $set: { 'payment.cancellationRefundStatus': 'confirmed',
            'payment.cancellationRefundId': rzpRefundId } }, { session });
          if (!changed.modifiedCount) return;
        }
        await releaseCoupons(order, session);
      }, { writeConcern: { w: 'majority' } });
      return { status: 200 };
    }
    if (order && REFUNDABLE_ORDER_STATUSES.has(order.status)) {
      const refund = await runOnce({
        key: `razorpay:refund-processed:${rzpRefundId}`,
        scope: 'razorpay-webhook-refund',
        resourceType: 'RazorpayRefund',
        resourceId: rzpRefundId,
        lockMs: 15 * 60 * 1000,
        retentionMs: IDEMPOTENCY_EVENT_RETENTION_MS,
        handler: async () => {
          const currentOrder = await Order.findById(order._id)
            .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
          if (!currentOrder || !REFUNDABLE_ORDER_STATUSES.has(currentOrder.status)) {
            return { ignored: true, reason: 'order_not_refundable', orderId: order._id.toString() };
          }
          if (!refundMatchesOrder(refundEntity, currentOrder)) {
            console.warn('[paymentController] Ignored non-full or mismatched refund webhook for order:', currentOrder.orderNumber || currentOrder._id);
            return { ignored: true, reason: 'refund_mismatch', orderId: currentOrder._id.toString() };
          }

          const claimed = await Order.updateOne({
            _id: currentOrder._id,
            status: { $in: [...REFUNDABLE_ORDER_STATUSES] },
            returnRefundCommittedMinor: { $in: [0, null] },
            returnRefundCount: { $in: [0, null] },
            returnReplacementCount: { $in: [0, null] },
            fullRefundProcessingId: { $in: [rzpRefundId, null] },
          }, { $set: { fullRefundProcessingId: rzpRefundId } }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
          if (!claimed.matchedCount) {
            console.warn('[paymentController] Full order refund needs reconciliation with existing return settlement:', currentOrder.orderNumber);
            return { ignored: true, reason: 'item_return_reconciliation', orderId: currentOrder._id.toString() };
          }

          const wasFulfilled = Boolean(currentOrder.payment?.paidAt) || FULFILLED_ORDER_STATUSES.has(currentOrder.status);

          // 1. Restore reserved physical stock exactly once across cancellation,
          // expiry, and refund races.
          await releasePhysicalStockOnce(currentOrder);
          if (wasFulfilled) {
            // An early refund may precede queue delivery. New paid orders
            // carry a durable dispatch and a transactional marker per sale.
            const dispatch = await require('../models/FinancialEvent').exists({
              _id: require('../services/financialEvents').fulfillmentKey(currentOrder._id),
            });
            for (const [productId, qty] of orderProductQuantities(currentOrder.items)) {
              await runDatabaseOnce({
                key: `razorpay:refund-sales:${rzpRefundId}:${productId}`,
                scope: 'razorpay-refund-sales',
                resourceType: 'Product',
                resourceId: productId,
                handler: async session => {
                  if (dispatch && !await require('../models/IdempotencyKey').exists({
                    key: `order:${currentOrder._id}:product-sales:${productId}`, status: 'completed',
                  }).session(session)) return;
                  await Product.findByIdAndUpdate(productId, { $inc: { 'stats.sales': -qty } }, { session })
                    .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
                }
              });
            }
            // 3. Reverse coupon usage
            if (!currentOrder.couponClaims?.length && currentOrder.couponCode) {
              await runDatabaseOnce({
                key: `razorpay:refund-coupon:${rzpRefundId}:${String(currentOrder.couponCode).toUpperCase()}`,
                scope: 'razorpay-refund-coupon',
                resourceType: 'Coupon',
                resourceId: String(currentOrder.couponCode).toUpperCase(),
                handler: async session => {
                  await Coupon.findOneAndUpdate(
                    { code: currentOrder.couponCode, 'usedBy.orderId': currentOrder._id, usedCount: { $gt: 0 } },
                    { $inc: { usedCount: -1 }, $pull: { usedBy: { orderId: currentOrder._id } } }, { session }
                  ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
                }
              });
            }
            // 4. Reverse seller earnings
            await runDatabaseOnce({
              key: `razorpay:refund-earnings:${rzpRefundId}:${currentOrder._id}`,
              scope: 'razorpay-refund-earnings',
              resourceType: 'Order',
              resourceId: currentOrder._id.toString(),
              handler: session => reverseEarningsForOrder(currentOrder._id, session)
            });
          }

          // 5. Notify buyer and seller
          if (io) {
            io.to(`user:${currentOrder.buyerId}`).emit('notification:refund', {
              message: `Refund for order ${currentOrder.orderNumber} has been processed.`,
            });
            const sids = [...new Set(currentOrder.items.map(i => i.sellerId.toString()))];
            for (const sid of sids) {
              io.to(`user:${sid}`).emit('notification:order_refunded', {
                message: `Order ${currentOrder.orderNumber} has been refunded.`,
              });
            }
          }
          await enqueueEmailJob('buyer-order-refunded', {
            userId: currentOrder.buyerId.toString(),
            orderId: currentOrder._id.toString(),
            orderNumber: currentOrder.orderNumber,
          }, {
            jobId: `buyer-order-refunded-${currentOrder._id}`
          });

          const refundedOrder = await Order.findOneAndUpdate(
            {
              _id: currentOrder._id,
              status: { $in: [...REFUNDABLE_ORDER_STATUSES] }
            },
            {
              $set: {
                status: 'refunded',
                notes: boundedString(`${currentOrder.notes || ''} Refund ID: ${rzpRefundId}`, 1000)
              }
            },
            { returnDocument: 'after' }
          ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);

          if (!refundedOrder) {
            return { skipped: true, reason: 'status_race_lost', orderId: currentOrder._id.toString() };
          }

          return { refunded: true, orderId: refundedOrder._id.toString() };
        }
      });
      if (refund.response?.ignored || refund.response?.skipped) return { status: 200, issue: 'refund_review' };
      if (refund.inProgress) return { status: 503, issue: 'provider_retry' };
    }
  }
  return { status: 200 };
};

// ─────────────────────────────────────────────────────────────────────────────
//  GET /api/payments/orders/:id/download/:productId
// ─────────────────────────────────────────────────────────────────────────────
exports.getDownloadUrl = async (req, res) => {
  try {
    const { id, productId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid download request.' });
    }

    const order = await Order.findOne({ _id: id, buyerId: req.user._id })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    if (!['paid', 'delivered', 'completed'].includes(order.status)) {
      return res.status(403).json({ success: false, message: 'Payment required.' });
    }
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const orderDownloads = Array.isArray(order.downloads) ? order.downloads : [];
    const orderItem = orderItems.find(i => i.productId.toString() === productId);
    if (!orderItem || orderItem.type !== 'digital') {
      return res.status(404).json({ success: false, message: 'Digital item not found in order.' });
    }
    const product = await Product.findById(productId)
      .select('title digital.maxDownloads digital.fileFormat +digital.filePublicId')
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!product?.digital?.filePublicId) {
      return res.status(404).json({ success: false, message: 'File not found. Contact seller.' });
    }
    const maxDownloads = Math.max(1, Number(product.digital.maxDownloads || 5));
    const dlRecord = orderDownloads.find(d => d.productId.toString() === productId);
    if (dlRecord && dlRecord.count >= maxDownloads) {
      return res.status(429).json({
        success: false,
        message: `Download limit of ${maxDownloads} reached. Contact seller.`,
      });
    }
    const now = new Date();
    const downloadUpdate = dlRecord
      ? await Order.updateOne(
          {
            _id: order._id,
            buyerId: req.user._id,
            status: { $in: ['paid', 'delivered', 'completed'] },
            downloads: { $elemMatch: { productId: product._id, count: { $lt: maxDownloads } } },
          },
          { $inc: { 'downloads.$.count': 1 }, $set: { 'downloads.$.lastDownloadedAt': now } }
        ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS)
      : await Order.updateOne(
          {
            _id: order._id,
            buyerId: req.user._id,
            status: { $in: ['paid', 'delivered', 'completed'] },
            items: { $elemMatch: { productId: product._id, type: 'digital' } },
            'downloads.productId': { $ne: product._id },
          },
          { $push: { downloads: { productId: product._id, count: 1, lastDownloadedAt: now } } }
        ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (downloadUpdate.modifiedCount !== 1) {
      return res.status(429).json({
        success: false,
        message: `Download limit of ${maxDownloads} reached. Contact seller.`,
      });
    }
    const signedUrl = cloudinary.utils.private_download_url(
      product.digital.filePublicId,
      product.digital.fileFormat || 'raw',
      {
        expires_at: Math.floor(Date.now() / 1000) + 900,
        upload_prefix: 'https://api.cloudinary.com',
      }
    );
    if (!isSafeHttpsUrl(signedUrl)) {
      logError(
        '[paymentController] unsafe private download URL generated:',
        new Error('Cloudinary private download URL was not HTTPS.')
      );
      return res.status(500).json({ success: false, message: genericPaymentError });
    }

    res.json({
      success: true,
      url: signedUrl,
      expiresIn: 900,
      fileName: boundedString(product.title, 180) || 'download',
    });
  } catch (error) {
    logError('[paymentController] getDownloadUrl:', error);
    res.status(500).json({ success: false, message: genericPaymentError });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
