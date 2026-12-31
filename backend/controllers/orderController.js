const Order           = require('../models/Order');
const Product         = require('../models/Product');
const { releaseCoupons } = require('../services/couponReservations');
const Coupon          = require('../models/Coupon');
const SellerFeedback  = require('../models/SellerFeedback');
const StoreSettings   = require('../models/StoreSettings');
const Razorpay        = require('razorpay');
const mongoose        = require('mongoose');
const { enqueueEmailJob } = require('../jobs/queueService');
const { reverseEarningsForOrder } = require('./earningsController');
const { logError } = require('../utils/safeErrorLog');
const { inventoryMutation, parseVariantId, resolvePurchaseVariant, orderProductQuantities } = require('../utils/purchaseVariant');
const Shipment = require('../models/Shipment');
const dispatch = require('../services/sellerDispatch');
const { withSupportStatus } = require('./orderSupport');
const { prepareShipmentsForOrder } = require('../services/shipmentWorkflowService');
const { withProviderTimeout, getRazorpayProviderTimeoutMs } = require('../utils/providerTimeouts');

const razorpay = () => new Razorpay({
  key_id:     process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const MAX_ORDER_PAGE_LIMIT = Math.max(1, Number(process.env.MAX_ORDER_PAGE_LIMIT) || 100);
const MAX_RESTOCK_QTY = Math.max(1, Number(process.env.MAX_RESTOCK_QTY) || 10000);
const ORDER_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.ORDER_QUERY_MAX_TIME_MS) || 5000);
const SELLER_FEEDBACK_COMMENT_MAX_LENGTH = Math.max(1, Number(process.env.SELLER_FEEDBACK_COMMENT_MAX_LENGTH) || 1000);
const SELLER_FEEDBACK_STATUSES = new Set(['completed', 'delivered']);
const SELLER_FEEDBACK_ANSWERS = new Set(['Yes', 'No']);
const ORDER_STATUSES = new Set([
  'pending_payment',
  'paid',
  'processing',
  'shipped',
  'delivered',
  'completed',
  'failed',
  'refunded',
  'cancelled',
]);

const sendOrderServerError = (res, error) => {
  if (error.cancellationBlocked) return res.status(409).json({
    success: false, message: 'Shipment or settlement has started. Contact support before cancelling.',
  });
  logError('[orderController] request failed:', error);
  return res.status(500).json({ success: false, message: 'Unable to process order request' });
};

const idString = value => {
  if (!value) return '';
  return String(value._id || value);
};

const isSellerOrderItem = (item, sellerId) => idString(item.sellerId) === idString(sellerId);
const sellerOwnsEntireOrder = (order, sellerId) =>
  Array.isArray(order.items) && order.items.length > 0 && order.items.every(item => isSellerOrderItem(item, sellerId));

const sanitizeOrderForResponse = (order) => {
  const obj = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  delete obj.couponClaims;
  delete obj.sellerPricing;
  delete obj.settlementVersion;
  if (obj.items) {
    obj.items = obj.items.map(({ qcApproval, qcOfferId, qcListingId, directoryVersion, ...line }) => line);
  }
  return {
    ...obj,
    payment: {
      method: obj.payment?.method || '',
      razorpayPaymentId: obj.payment?.razorpayPaymentId || '',
      paidAt: obj.payment?.paidAt || null,
      cancellationRefundStatus: obj.payment?.cancellationRefundStatus,
    }
  };
};

const getPagination = ({ page = 1, limit = 20 }) => {
  const pageNumber = Math.max(1, parseInt(page, 10) || 1);
  const limitNumber = Math.min(MAX_ORDER_PAGE_LIMIT, Math.max(1, parseInt(limit, 10) || 20));
  return { page: pageNumber, limit: limitNumber, skip: (pageNumber - 1) * limitNumber };
};

const parsePositiveInteger = (value, max) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return null;
  return parsed;
};

const normalizeOrderNoteText = (value = '', maxLength = 500) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);

const normalizeSellerFeedbackAnswer = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'yes') return 'Yes';
  if (normalized === 'no') return 'No';
  return '';
};

const refreshSellerAverageRating = async (sellerId, session) => {
  const sellerObjectId = new mongoose.Types.ObjectId(String(sellerId));
  const [ratingStats] = await SellerFeedback.aggregate([
    { $match: { sellerId: sellerObjectId } },
    {
      $group: {
        _id: '$sellerId',
        averageRating: { $avg: '$rating' },
        ratingCount: { $sum: 1 },
      },
    },
  ]).session(session).option({ maxTimeMS: ORDER_QUERY_MAX_TIME_MS });
  const averageRating = Math.round((ratingStats?.averageRating || 0) * 10) / 10;

  await StoreSettings.findOneAndUpdate(
    { sellerId: sellerObjectId },
    {
      $set: {
        'stats.averageRating': averageRating,
        'stats.ratingCount': ratingStats?.ratingCount || 0,
      },
      $setOnInsert: { sellerId: sellerObjectId },
    },
    { session, upsert: true, returnDocument: 'after' }
  ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);

  return {
    averageRating,
    ratingCount: ratingStats?.ratingCount || 0,
  };
};

const normalizeOrderStatusFilter = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  if (!normalized || normalized === 'all') return '';
  return ORDER_STATUSES.has(normalized) ? normalized : null;
};

const safeItemQuantity = value => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
};

const physicalStockQty = product => Math.max(0, Number(product?.physical?.stock) || 0);

const cancelAndRelease = async (order, notes) => mongoose.connection.transaction(async session => {
    const changed = await Order.updateOne(
      { _id: order._id, buyerId: order.buyerId, status: order.status, inventoryReleased: order.inventoryReleased,
        'shipping.parcels.0': { $exists: false }, fullRefundProcessingId: null, returnRefundCount: { $in: [0, null] },
        returnReplacementCount: { $in: [0, null] }, 'downloads.count': { $not: { $gt: 0 } } },
      { $set: { status: 'cancelled', inventoryReleased: true, ...(notes && { notes }),
        ...(order.payment?.paidAt && order.payment?.razorpayPaymentId && {
          'payment.cancellationRefundStatus': 'pending',
        }),
        ...(order.status === 'pending_payment' && {
          'payment.expiredAt': new Date(), 'payment.reservationExpiresAt': null,
        }) } },
      { session }
    ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!changed.matchedCount) return false;
    if (order.inventoryReleased) return true;
    if (order.payment?.paidAt) {
      // The order write serializes against lockPaidOrder. Reverse only sales
      // the worker actually committed, including partial fulfillment retries.
      const tracked = await require('../models/FinancialEvent').exists({
        _id: require('../services/financialEvents').fulfillmentKey(order._id),
      }).session(session);
      const quantities = orderProductQuantities(order.items);
      const prefix = 'order:' + order._id + ':product-sales:';
      const recorded = tracked && new Set(await require('../models/IdempotencyKey').distinct('key', {
        key: { $in: [...quantities.keys()].map(key => prefix + key) }, status: 'completed',
      }).session(session));
      for (const [productId, qty] of quantities) {
        if (recorded && !recorded.has(prefix + productId)) continue;
        const sale = await Product.updateOne({ _id: productId, 'stats.sales': { $gte: qty } },
          { $inc: { 'stats.sales': -qty } }, { session });
        if (tracked && !sale.modifiedCount) throw Error('Recorded sale requires reconciliation.');
      }
      if (!order.couponClaims?.length && order.couponCode) {
        await Coupon.updateOne({ code: order.couponCode, 'usedBy.orderId': order._id, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 }, $pull: { usedBy: { orderId: order._id } } }, { session });
      }
      const protectedEarning = await require('../models/SellerEarning').exists({ orderId: order._id,
        $or: [{ status: { $in: ['paid_out', 'processing'] } }, { payoutId: { $ne: null } }, { returnRefundHolds: { $gt: 0 } }],
      }).session(session);
      if (protectedEarning) throw Object.assign(Error('Settlement needs review'), { cancellationBlocked: true });
      if (!order.eventDiscount && !order.settlementVersion) await reverseEarningsForOrder(order._id, session);
      await Shipment.updateMany({ orderId: order._id, status: { $in: ['pending', 'queued', 'credentials_required', 'failed'] } },
        { $set: { status: 'cancelled', nextRetryAt: null } }, { session });
      if (await Shipment.exists({ orderId: order._id, status: { $ne: 'cancelled' } }).session(session)) {
        throw Object.assign(Error('Shipment needs review'), { cancellationBlocked: true });
      }
    }
    await require('../services/campaignEarnings').reverseCampaignEarnings(order, session);
    if (!order.payment?.paidAt || order.payment.method === 'free') await releaseCoupons(order, session);
    for (const item of order.items.filter(i => i.type === 'physical')) {
      const qty = safeItemQuantity(item.qty);
      if (!qty) continue;
      const [filter, update] = inventoryMutation(item.productId, item.variantId, qty, item.qcOfferId);
      await require('../services/moderationCheckout').move(item.qcOfferId,qty,session);
      const restored = await Product.updateOne(filter, update, { session }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (!restored.modifiedCount) throw new Error('Inventory restoration failed.');
    }

    return true;
  }, { writeConcern: { w: 'majority' } });

const sellerScopedOrder = (order, sellerId) => {
  const obj = typeof order.toObject === 'function' ? order.toObject() : order;
  const items = (obj.items || []).filter(item => isSellerOrderItem(item, sellerId));
  const sellerDiscount = obj.couponClaims?.length
    ? items.reduce((sum, item) => sum + (item.couponDiscountMinor || 0), 0) / 100 : 0;
  const eventDiscount = items.reduce((sum, item) => sum + (item.eventDiscountMinor || 0), 0) / 100;
  const sellerSubtotal = Math.round(
    items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0) * 100
  ) / 100;
  const ownsPhysicalItem = items.some(item => item.type === 'physical');
  const { parcels, ...address } = obj.shipping || {};
  const own = parcels?.find(parcel => idString(parcel.sellerId) === idString(sellerId));
  const cleared = dispatch.cleared(obj) && ['paid', 'processing', 'shipped', 'delivered', 'completed'].includes(obj.status);
  const shipping = ownsPhysicalItem && cleared ? { ...address, ...(own && {
    trackingNumber: own.trackingNumber, courier: own.courier, shippedAt: own.shippedAt,
  }) } : {};

  return {
    _id: obj._id,
    orderNumber: obj.orderNumber,
    replacementForOrderId: obj.replacementForOrderId,
    canFulfill: cleared && !own && ['paid', 'processing'].includes(obj.status),
    buyerId: obj.buyerId,
    items: items.map(({ qcApproval, qcOfferId, qcListingId, directoryVersion, ...line }) => line),
    status: obj.status === 'processing' && own ? 'shipped' : obj.status,
    currency: obj.currency,
    eventDiscount,
    total: Math.round((sellerSubtotal - sellerDiscount - eventDiscount) * 100) / 100,
    sellerSubtotal,
    couponDiscount: sellerDiscount,
    shippingFee: 0,
    platformFee: 0,
    shipping,
    notes: '',
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
};

// GET /api/orders
exports.getMyOrders = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const pagination = getPagination({ page, limit });
    const query = { buyerId: req.user._id, buyerHiddenAt: null };
    const normalizedStatus = normalizeOrderStatusFilter(status);
    if (normalizedStatus === null) {
      return res.status(400).json({ success: false, message: 'Invalid order status.' });
    }
    if (normalizedStatus) query.status = normalizedStatus;
    const [orders, total] = await Promise.all([
      Order.find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .populate('items.productId', 'title thumbnail slug type digital.maxDownloads')
        .maxTimeMS(ORDER_QUERY_MAX_TIME_MS),
      Order.countDocuments(query).maxTimeMS(ORDER_QUERY_MAX_TIME_MS),
    ]);
    res.json({ success: true, orders: await withSupportStatus(orders.map(sanitizeOrderForResponse), req.user._id, 'buyer'), total });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// GET /api/orders/:id
exports.getOrderById = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }
    const isAdmin  = ['admin', 'coAdmin'].includes(req.user.role);
    const orderQuery = isAdmin
      ? { _id: req.params.id }
      : {
          _id: req.params.id,
          $or: [
            { buyerId: req.user._id, buyerHiddenAt: null },
            { 'items.sellerId': req.user._id },
          ],
        };
    const order = await Order.findOne(orderQuery)
      .populate('buyerId',         'username name profileImage')
      .populate('items.productId', 'title thumbnail slug type digital.maxDownloads')
      .populate('items.sellerId',  'username name profileImage')
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    const isBuyer  = idString(order.buyerId) === req.user._id.toString();
    const isSeller = order.items.some(i => idString(i.sellerId) === req.user._id.toString());
    if (!isBuyer && !isSeller && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (isSeller && !isBuyer && !isAdmin) {
      return res.json({ success: true, order: sellerScopedOrder(order, req.user._id) });
    }
    const responseOrder = sanitizeOrderForResponse(order);
    if (isBuyer) {
      responseOrder.feedbackEligible = Boolean(order.payment?.paidAt && !order.buyerHiddenAt &&
        SELLER_FEEDBACK_STATUSES.has(order.status));
      if (responseOrder.feedbackEligible) {
        // Feedback is optional. A failed lookup must not hide the buyer's order or invite a duplicate review.
        const submitted = await require('../models/Review').find({ orderId: order._id, buyerId: req.user._id })
          .select('productId').lean().maxTimeMS(ORDER_QUERY_MAX_TIME_MS)
          .catch(() => { console.warn('[reviews] Buyer review status unavailable'); return null; });
        if (submitted) responseOrder.reviewedProductIds = submitted.map(row => String(row.productId));
        else responseOrder.reviewStatusUnavailable = true;
      }
      responseOrder.sellerFeedbacks = await SellerFeedback.find({
        orderId: order._id,
        buyerId: req.user._id,
      })
        .select('sellerId rating arrivedOnTime asDescribed comments createdAt')
        .maxTimeMS(ORDER_QUERY_MAX_TIME_MS)
        .lean();
    }
    res.json({ success: true, order: responseOrder });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// GET /api/seller/orders
exports.getSellerOrders = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const pagination = getPagination({ page, limit });
    const { queue } = req.query;
    if (queue !== undefined && (status || !['to_dispatch', 'in_transit', 'delivered', 'all'].includes(queue))) {
      return res.status(400).json({ success: false, message: 'Choose one valid order queue.' });
    }
    const query = queue === 'to_dispatch' ? dispatch.pendingFor(req.user._id) : { 'items.sellerId': req.user._id };
    const normalizedStatus = normalizeOrderStatusFilter(status);
    if (normalizedStatus === null) {
      return res.status(400).json({ success: false, message: 'Invalid order status.' });
    }
    if (queue === 'delivered') query.status = { $in: ['delivered', 'completed'] };
    else if (normalizedStatus === 'shipped' || queue === 'in_transit') query.$or = [
      { status: 'shipped' }, { status: 'processing', 'shipping.parcels.sellerId': req.user._id },
    ];
    else if (normalizedStatus === 'processing') {
      query.status = 'processing';
      query['shipping.parcels.sellerId'] = { $ne: req.user._id };
    } else if (normalizedStatus) query.status = normalizedStatus;
    const [orders, total] = await Promise.all([
      Order.find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .select('+fullRefundProcessingId')
        .populate('buyerId', 'username name profileImage')
        .lean().maxTimeMS(ORDER_QUERY_MAX_TIME_MS),
      Order.countDocuments(query).maxTimeMS(ORDER_QUERY_MAX_TIME_MS),
    ]);
    const scoped = orders.map(order => sellerScopedOrder(order, req.user._id));
    res.json({ success: true, orders: await withSupportStatus(scoped, req.user._id, 'seller'), total });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// PATCH /api/seller/orders/:id/ship
exports.markShipped = async (req, res) => {
  const tracking = value => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : '';
  const trackingNumber = tracking(req.body?.trackingNumber), courier = tracking(req.body?.courier);
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !trackingNumber || !courier ||
      trackingNumber.length > 80 || courier.length > 80) {
    return res.status(400).json({ message: 'Check the order, tracking number and courier.' });
  }
  const sellerId = req.user._id;
  const where = { _id: req.params.id, items: { $elemMatch: { sellerId, type: 'physical' } } };
  const ready = order => ['paid', 'processing'].includes(order.status) && dispatch.cleared(order) &&
    !order.items.some(item => item.type === 'service');
  try {
    const initial = await Order.findOne(where).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!initial) return res.status(404).json({ message: 'Order not found.' });
    // May race with the fulfillment worker. Both paths use its existing once-only marker.
    if (ready(initial) && !initial.replacementForOrderId) await prepareShipmentsForOrder(initial._id);
    const result = await mongoose.connection.transaction(async session => {
      const order = await Order.findOne(where).session(session).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (!order) return null;
      const parcels = order.shipping?.parcels || [];
      const prior = parcels.find(row => idString(row.sellerId) === idString(sellerId));
      if (prior) return prior.trackingNumber === trackingNumber && prior.courier === courier &&
        ['processing', 'shipped', 'completed', 'delivered'].includes(order.status) ? { order, replay: true } : null;
      if (!ready(order)) return null;
      if (order.replacementForOrderId && !await dispatch.linkedReplacement(order, session)) return null;
      const shippedAt = new Date();
      const parcel = { sellerId, trackingNumber, courier, shippedAt };
      const sellers = new Set(order.items.filter(i => i.type === 'physical').map(i => idString(i.sellerId)));
      const final = sellers.size === parcels.length + 1;
      const updated = await Order.findOneAndUpdate({ ...where, status: order.status, fullRefundProcessingId: null,
        'shipping.parcels.sellerId': { $ne: sellerId } }, {
        $push: { 'shipping.parcels': parcel },
        $set: { status: final ? 'shipped' : 'processing', ...(final && { 'shipping.shippedAt': shippedAt }),
          ...(sellers.size === 1 && { 'shipping.courier': courier, 'shipping.trackingNumber': trackingNumber }) },
      }, { session, runValidators: true, returnDocument: 'after' });
      if (!updated) return null;
      if (order.replacementForOrderId) {
        await require('../services/shipmentWorkflowService').prepareParcels(order, session);
      }
      const shipment = await Shipment.updateOne({ orderId: order._id, sellerId, provider: 'shiprocket',
        status: { $in: ['pending', 'queued', 'credentials_required', 'failed'] },
        providerShipmentId: { $in: ['', null] }, awbCode: { $in: ['', null] } },
      { $set: { status: 'in_transit', awbCode: trackingNumber, courierName: courier, shippedAt,
        nextRetryAt: null, lastError: '' } }, { session });
      if (!shipment.modifiedCount) throw Object.assign(Error('Shipment changed'), { shipmentConflict: true });
      return { order: updated };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    if (!result) return res.status(409).json({ message: 'Shipment changed or unavailable. Refresh the order.' });
    const { order } = result;
    if (!result.replay) {
      try {
        req.app.get('io')?.to('user:' + order.buyerId).emit('notification:order_shipped', {
          message: 'A parcel from your order has shipped.', orderNumber: order.orderNumber, trackingNumber, courier,
        });
        await enqueueEmailJob('buyer-order-shipped', { userId: String(order.buyerId), orderId: order.id,
          orderNumber: order.orderNumber, trackingNumber, courier }, { jobId: 'shipped-' + order.id + '-' + sellerId });
      } catch { console.warn('[orders] Parcel recorded, notification unavailable'); }
    }
    res.json({ success: true, order: sellerScopedOrder(order, sellerId) });
  } catch (error) {
    if (error.shipmentConflict || error.message === 'Order no longer available for fulfillment.') {
      return res.status(409).json({ message: 'Shipment changed. Refresh the order.' });
    }
    return sendOrderServerError(res, error);
  }
};

// PATCH /api/orders/:id/complete  (buyer confirms all parcels)
exports.completeOrder = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ message: 'Invalid order id.' });
  try {
    const result = await mongoose.connection.transaction(async session => {
      const filter = { _id: req.params.id, buyerId: req.user._id, buyerHiddenAt: null };
      const order = await Order.findOne(filter).session(session).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (!order || order.status === 'completed') return order;
      if (!['shipped', 'delivered'].includes(order.status) || !dispatch.cleared(order)) return false;
      if (order.replacementForOrderId && !await dispatch.linkedReplacement(order, session)) return false;
      const deliveredAt = order.shipping?.deliveredAt || new Date();
      const updated = await Order.findOneAndUpdate({ ...filter, status: order.status, fullRefundProcessingId: null },
        { $set: { status: 'completed', 'shipping.deliveredAt': deliveredAt } }, { session, returnDocument: 'after' });
      if (!updated) return false;
      await Shipment.updateMany({ orderId: order._id, status: 'in_transit' },
        { $set: { status: 'delivered', deliveredAt } }, { session });
      return updated;
    }, { writeConcern: { w: 'majority' } });
    if (result === false) return res.status(409).json({ message: 'Order cannot be completed yet.' });
    if (!result) return res.status(404).json({ message: 'Order not found.' });
    res.json({ success: true, order: sanitizeOrderForResponse(result) });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// POST /api/orders/:id/seller-feedback  (buyer rates seller/store)
exports.submitSellerFeedback = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }

    const sellerId = req.body.sellerId;
    if (!mongoose.isValidObjectId(sellerId)) {
      return res.status(400).json({ success: false, message: 'Invalid seller id.' });
    }

    if (String(req.user._id) === String(sellerId).toLowerCase()) {
      return res.status(403).json({ success: false, message: 'You cannot rate your own store.' });
    }
    const input = req.body.rating;
    const rating = ['string', 'number'].includes(typeof input) && /^[1-5]$/.test(String(input)) ? Number(input) : NaN;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5.' });
    }

    const arrivedOnTime = normalizeSellerFeedbackAnswer(req.body.arrivedOnTime);
    const asDescribed = normalizeSellerFeedbackAnswer(req.body.asDescribed);
    if (!SELLER_FEEDBACK_ANSWERS.has(arrivedOnTime) || !SELLER_FEEDBACK_ANSWERS.has(asDescribed)) {
      return res.status(400).json({ success: false, message: 'Please answer every seller feedback question.' });
    }

    const comments = normalizeOrderNoteText(req.body.comments, SELLER_FEEDBACK_COMMENT_MAX_LENGTH);
    if (!comments) {
      return res.status(400).json({ success: false, message: 'Please add a seller feedback comment.' });
    }

    const result = await mongoose.connection.transaction(async session => {
      const order = await Order.exists({
        _id: req.params.id, buyerId: req.user._id, status: { $in: [...SELLER_FEEDBACK_STATUSES] },
        buyerHiddenAt: null, 'payment.paidAt': { $type: 'date' },
        'items.sellerId': sellerId,
      }).session(session).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
      if (!order) return null;
      if (await SellerFeedback.exists({ orderId: order._id, sellerId }).session(session)) return { duplicate: true };
      const [feedback] = await SellerFeedback.create([{
        orderId: order._id, sellerId, buyerId: req.user._id, rating,
        arrivedOnTime, asDescribed, comments, isVerifiedPurchase: true,
      }], { session });
      const storeRating = await refreshSellerAverageRating(sellerId, session);
      await require('../models/Notification').create([{
        recipient: sellerId, sender: req.user._id, type: 'new_review', message: 'A buyer rated your store.',
      }], { session });
      return { feedback, storeRating };
    });
    if (!result) return res.status(403).json({ success: false, message: 'You can only rate sellers from completed orders.' });
    if (result.duplicate) return res.status(400).json({ success: false, message: 'You have already submitted seller feedback for this order.' });
    const { feedback, storeRating } = result;
    res.status(201).json({ success: true, feedback, storeRating });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({ success: false, message: 'You have already submitted seller feedback for this order.' });
    }
    return sendOrderServerError(res, error);
  }
};

// PATCH /api/seller/orders/:id/deliver  (seller delivers service)
exports.deliverService = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }
    const order = await Order.findOne({ _id: req.params.id, 'items.sellerId': req.user._id })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    if (!sellerOwnsEntireOrder(order, req.user._id)) {
      return res.status(409).json({ success: false, message: 'Multi-seller orders require item-level fulfillment support.' });
    }
    if (!order.items.every(item => item.type === 'service')) {
      return res.status(409).json({ success: false, message: 'Service delivery can only complete service-only orders.' });
    }
    if (!dispatch.cleared(order)) return res.status(409).json({ success: false, message: 'Payment is not cleared for delivery.' });
    if (['delivered', 'completed'].includes(order.status)) {
      return res.json({ success: true, order: sellerScopedOrder(order, req.user._id) });
    }
    if (!['paid', 'processing'].includes(order.status)) {
      return res.status(400).json({ success: false, message: `Cannot deliver an order with status "${order.status}".` });
    }
    const hasSellerService = order.items.some(item => item.type === 'service' && item.sellerId.toString() === req.user._id.toString());
    if (!hasSellerService) return res.status(400).json({ success: false, message: 'This order has no service item for your store.' });
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    const deliveredAt = new Date();
    const update = {
      status: 'delivered',
      'shipping.deliveredAt': deliveredAt,
    };
    if (note) update.notes = note;
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, ...dispatch.pendingFor(req.user._id) },
      { $set: update },
      { returnDocument: 'after' }
    ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!updatedOrder) {
      return res.status(409).json({ success: false, message: 'Order status changed. Refresh and try again.' });
    }

    try {
      req.app.get('io')?.to(`user:${updatedOrder.buyerId}`).emit('notification:order_delivered', {
        message: `Your order ${order.orderNumber} has been delivered.`,
        orderNumber: order.orderNumber,
      });
    } catch { console.warn('[orders] Delivery recorded, notification unavailable'); }
    res.json({ success: true, order: sellerScopedOrder(updatedOrder, req.user._id) });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// PATCH /api/orders/:id/cancel  (buyer cancels)
exports.cancelOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user._id })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    const cancellableStatuses = ['pending_payment', 'failed', 'paid', 'processing'];
    if (!cancellableStatuses.includes(order.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel an order that is already ${order.status}. Contact support.`,
      });
    }

    if (order.replacementForOrderId) return res.status(409).json({
      success: false, message: 'Contact Customer Care on the replacement order to change it.',
    });
    const previousStatus = order.status;
    if (order.shipping?.parcels?.length) return res.status(409).json({
      success: false, message: 'A parcel has shipped. Use the returns or support options for this order.',
    });
    const safeReason = normalizeOrderNoteText(req.body?.reason);
    const baseCancellationNote = `Cancelled by buyer.${safeReason ? ` ${safeReason}` : ''}`;
    if (!await cancelAndRelease(order, baseCancellationNote)) {
      return res.status(409).json({ success: false, message: 'Order status changed. Refresh and try again.' });
    }
    order.status = 'cancelled';
    order.notes = baseCancellationNote;
    if (order.payment?.paidAt && order.payment.razorpayPaymentId) {
      order.payment.cancellationRefundStatus = 'pending';
    }
    order.inventoryReleased = true;

    let refundId = '';
    if (order.payment?.cancellationRefundStatus === 'pending' && !['pending_payment', 'failed'].includes(previousStatus)) {
      try {
        const rzp = razorpay();
        const refund = await withProviderTimeout(rzp.payments.refund(order.payment.razorpayPaymentId, {
          amount: Math.round(order.total * 100),
          receipt: 'cancel_' + order._id,
          notes: { reason: safeReason || 'Buyer cancelled order', orderId: order._id.toString() },
        }), 'Cancellation refund', getRazorpayProviderTimeoutMs());
        if (typeof refund?.id === 'string' && refund.id && refund.status !== 'failed' &&
            (!refund.payment_id || refund.payment_id === order.payment.razorpayPaymentId) &&
            (refund.amount == null || refund.amount === Math.round(order.total * 100)) &&
            (!refund.currency || refund.currency === order.currency)) refundId = refund.id;
      } catch (rzpErr) {
        logError('[cancelOrder] Razorpay refund failed:', rzpErr);
      }
    }

    if (refundId) {
      await Order.updateOne({ _id: order._id,
        'payment.cancellationRefundStatus': 'pending', 'payment.cancellationRefundId': null,
      }, { $set: { 'payment.cancellationRefundId': refundId } })
        .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    }

    const io = req.app.get('io');
    const sellerIds = [...new Set(order.items.map(i => i.sellerId.toString()))];
    try {
      for (const sid of sellerIds) {
        io?.to(`user:${sid}`).emit('notification:order_cancelled', {
          message: `Order ${order.orderNumber} was cancelled by the buyer.`,
          orderNumber: order.orderNumber,
        });
      }
    } catch { console.warn('[orders] Cancellation recorded, notification unavailable'); }

    res.json({
      success: true,
      order: sanitizeOrderForResponse(order),
      refundInitiated: !!refundId,
      message: refundId
        ? `Order cancelled. Refund of Rs. ${order.total} initiated (may take 5-7 business days).`
        : order.payment?.cancellationRefundStatus === 'pending'
          ? 'Order cancelled. Your refund is awaiting payment provider confirmation. Please contact support.'
          : 'Order cancelled.',
    });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// DELETE /api/orders/:id  (buyer removes failed or unpaid order)
exports.deleteUnpaidOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid order id.' });
    }
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user._id })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    const deletableStatuses = ['pending_payment', 'failed', 'cancelled'];
    if (!deletableStatuses.includes(order.status)) {
      return res.status(400).json({ success: false, message: 'Only failed, unpaid, or cancelled orders can be deleted.' });
    }
    if (order.status !== 'cancelled' && !await cancelAndRelease(order)) {
      return res.status(409).json({ success: false, message: 'Order status changed. Refresh and try again.' });
    }
    // History visibility cannot delete the provider link or re-open a confirmed refund.
    const hidden = await Order.updateOne({ _id: order._id, buyerId: req.user._id, status: 'cancelled',
      'payment.cancellationRefundStatus': { $ne: 'pending' } },
      { $set: { buyerHiddenAt: new Date() } }).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!hidden.matchedCount) return res.status(409).json({
      success: false, message: 'Keep this order in your history until the refund is confirmed.',
    });
    return res.json({ success: true, message: 'Order removed.' });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// PATCH /api/seller/orders/:id/restock  (seller updates stock)
exports.restockProduct = async (req, res) => {
  try {
    const { productId, addStock } = req.body;
    const variantId = parseVariantId(req.body.variantId);
    const qty = parsePositiveInteger(addStock, MAX_RESTOCK_QTY);
    if (!mongoose.isValidObjectId(productId) || !qty) {
      return res.status(400).json({ success: false, message: `productId and addStock (1-${MAX_RESTOCK_QTY}) are required.` });
    }
    const product = await Product.findOne({ _id: productId, sellerId: req.user._id })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    if (product.type !== 'physical') return res.status(400).json({ success: false, message: 'Only physical products can be restocked.' });
    if (product.qcManaged) return res.status(409).json({success:false,message:'Submit stock changes through the product review editor.'});
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid variant.' });
    const variant = resolvePurchaseVariant(product, variantId);
    if (!variant) return res.status(409).json({ success: false, message: 'Choose a variant from this listing to restock.' });

    const [filter, update] = inventoryMutation(product._id, variant.id, qty);
    if (variant.id) filter.variantListings.$elemMatch.active = { $ne: false };
    else filter['variantListings.0'] = { $exists: false };
    if (product.status === 'paused' && (variant.stock ?? physicalStockQty(product)) + qty > 0) {
      update.$set = { status: 'active' };
    }
    const updatedProduct = await Product.findOneAndUpdate(
      { ...filter, sellerId: req.user._id, type: 'physical', status: product.status },
      update,
      { returnDocument: 'after' }
    ).maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!updatedProduct) return res.status(409).json({ success: false, message: 'The listing changed. Refresh and try again.' });
    const updatedVariant = resolvePurchaseVariant(updatedProduct, variantId);
    return res.json({ success: true, newStock: updatedVariant?.stock ?? updatedProduct.physical.stock, product: updatedProduct });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  NEW: PATCH /api/admin/seller-revoke/:userId  (admin revokes seller badge)
// ─────────────────────────────────────────────────────────────────────────────
exports.revokeSeller = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, message: 'Invalid user id.' });
    }
    const user = await require('../models/User').findById(req.params.userId)
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    user.isSeller         = false;
    user.sellerApprovedAt = null;
    await user.save();
    // Archive all their products
    await Product.updateMany({ sellerId: user._id, status: { $ne: 'archived' } },
      { $set: { status: 'paused' }, $unset: { qcSellerPaused: 1 } })
      .maxTimeMS(ORDER_QUERY_MAX_TIME_MS);
    res.json({ success: true, message: `Seller badge revoked for @${user.username}.` });
  } catch (error) {
    return sendOrderServerError(res, error);
  }
};
