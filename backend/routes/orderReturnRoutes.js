const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { protect, adminAuth, sellerAuth } = require('../middleware/auth');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const { detectImageMimeFromBuffer, getImageSignatureValidationError } = require('../utils/imageSignatures');
const { returnOptions } = require('../utils/orderReturnPolicy');
const {
  collectionActionsFor, isCollectionAction, readCollectionEvent, requiresCollection, reviewStatus, customerCareStatus, effectiveResolution,
} = require('../utils/orderReturnCollection');
const { resolvePurchaseVariant } = require('../utils/purchaseVariant');
const settlement = require('../services/orderReturnSettlement');
const { requireSensitiveActionToken, requireTwoFactorForAction } = require('../utils/twoFactor');
const { logError } = require('../utils/safeErrorLog');
const Order = require('../models/Order');
const OrderReturn = require('../models/OrderReturn');
const Product = require('../models/Product');

const router = express.Router();
const queryTimeout = 5000;
const caseLimit = 30;
const noteRecipient = {
  record_customer_care_update: 'buyer',
  record_agreed_refund: 'buyer',
  request_seller_input: 'seller',
};
const idPattern = /^[0-9a-f]{24}:[0-9a-f]{24}$/i;
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const upload = multer({ storage: multer.memoryStorage(), limits: {
  fileSize: 4 * 1024 * 1024, files: 1, fields: 6, fieldSize: 4096, parts: 8,
} }).single('photo');
const receivePhoto = (req, res, next) => upload(req, res, error => error
  ? res.status(400).json({ success: false, message: 'Send one JPEG, PNG or WebP photo up to 4 MB.' })
  : next());
const handleEvidenceUpload = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();
  mediaUploadLimiter(req, res, () => receivePhoto(req, res, next));
};
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const isId = value => mongoose.isObjectIdOrHexString(value);
const sameId = (left, right) => Boolean(left && right) && String(left) === String(right);

router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
const member = (req, res, next) => req.user.isGuest
  ? res.status(403).json({ success: false, message: 'Sign in with an account to manage returns.' })
  : next();

const handle = operation => async (req, res) => {
  try { return await operation(req, res); }
  catch (error) {
    if ([400, 403, 404, 409, 503].includes(error.status)) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    logError('[order-returns] Request failed:', error);
    return res.status(503).json({ success: false, message: 'Returns are temporarily unavailable. Please try again.' });
  }
};

const orderScope = user => ({ $or: [
  { buyerId: user._id },
  ...(user.isSeller ? [{ 'items.sellerId': user._id }] : []),
] });
const returnScope = user => user.role === 'admin' ? {} : { $or: [
  { buyerId: user._id },
  ...(user.isSeller ? [{ sellerId: user._id }] : []),
] };
const readOrder = (filter) => Order.findOne(filter).select('orderNumber buyerId status shipping.deliveredAt items replacementForOrderId')
  .lean().maxTimeMS(queryTimeout);

const caseRole = (record, user) => {
  if (sameId(record.buyerId, user._id)) return 'buyer';
  if (sameId(record.sellerId, user._id)) return user.isSeller ? 'seller' : null;
  return user.role === 'admin' ? 'admin' : null;
};
const actionsFor = (record, role) => {
  if (role === 'buyer' && record.status === 'rejected') {
    return record.events.at(-1)?.actorRole === 'seller' ? ['appeal'] : [];
  }
  if ((role === 'seller' && record.status === 'requested') || (role === 'admin' && record.status === 'under_review')) {
    return ['approve', 'reject'];
  }
  return collectionActionsFor(record, role);
};
const view = (record, user) => {
  const role = caseRole(record, user);
  return {
    id: record._id, orderId: record.orderId, orderNumber: record.orderNumber, itemId: record.itemId, title: record.title,
    quantity: record.quantity, reason: record.reasonLabel, resolution: record.resolution, effectiveResolution: effectiveResolution(record),
    details: record.details,
    condition: record.condition, photoUnavailable: record.photoUnavailable, hasPhoto: record.hasPhoto,
    policy: record.policy, status: record.status, createdAt: record.createdAt, actions: actionsFor(record, role),
    canViewHistory: role === 'admin' && record.status === 'under_review',
    canCreateReplacement: ['seller', 'admin'].includes(role) && record.status === 'ready_for_resolution' &&
      effectiveResolution(record) === 'replacement',
    replacementOrder: record.replacementOrder,
    refund: record.refund && { amountMinor: record.refund.amountMinor, currency: record.refund.currency },
    requiresCollection: requiresCollection(record), revision: record.__v,
    events: record.events.map(({ actorRole, at, status, note, action, pickupAt, reference, receivedQuantity }) => {
      const recipient = action === 'reply_to_customer_care' ? actorRole : noteRecipient[action];
      return {
        actorRole, at, status, action, pickupAt, reference, receivedQuantity,
        note: !recipient || role === 'admin' || role === recipient ? note : undefined,
      };
    }),
  };
};
const findReturn = (filter) => OrderReturn.findOne(filter).lean().maxTimeMS(queryTimeout);
const hasReplacementStock = async (item, quantity) => {
  if (!item?.productId) return false;
  const product = await Product.findOne({ _id: item.productId, sellerId: item.sellerId, type: 'physical', status: 'active' })
    .select('type physical.stock variantListings.id variantListings.active variantListings.price variantListings.stock')
    .lean().maxTimeMS(queryTimeout);
  if (!product) return false;
  const variant = resolvePurchaseVariant(product, item.variantId);
  return Boolean(variant && (variant.stock ?? product.physical?.stock ?? 0) >= quantity);
};
const hasCurrentReplacementStock = async record => {
  const order = await Order.findById(record.orderId)
    .select({ items: { $elemMatch: { _id: record.itemId, sellerId: record.sellerId } } }).lean().maxTimeMS(queryTimeout);
  return hasReplacementStock(order?.items?.[0], record.quantity);
};
const messageText = (value, limit, message, minimum = 8) => {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(value) ||
      value.trim().length < minimum) fail(400, message);
  return value.trim();
};

router.get('/order/:orderId', protect, member, handle(async (req, res) => {
  if (!isId(req.params.orderId)) fail(404, 'Order not found.');
  const order = await readOrder({ _id: req.params.orderId, ...(req.user.role === 'admin' ? {} : orderScope(req.user)) });
  if (!order) fail(404, 'Order not found.');
  const records = await OrderReturn.find({ orderId: order._id, ...returnScope(req.user) })
    .sort({ _id: 1 }).lean().maxTimeMS(queryTimeout);
  const claimedItemIds = new Set(records.map(record => String(record.itemId)));
  const items = !order.replacementForOrderId && sameId(order.buyerId, req.user._id)
    ? order.items.filter(item => item._id).map(item => ({
        id: item._id, title: item.title, quantity: item.qty, policy: returnOptions(order, item),
      })).filter(item => item.policy && !claimedItemIds.has(String(item.id)))
    : [];
  res.json({ success: true, items, returns: records.map(record => view(record, req.user)) });
}));

router.post('/order/:orderId/item/:itemId', protect, member, handleEvidenceUpload, handle(async (req, res) => {
  const { orderId, itemId } = req.params;
  if (!isId(orderId) || !isId(itemId)) fail(404, 'Order item not found.');
  const order = await readOrder({ _id: orderId, buyerId: req.user._id });
  const item = order?.items.find(line => sameId(line._id, itemId));
  if (!item || item.type !== 'physical' || !item.sellerId) fail(404, 'Order item not found.');
  if (order.replacementForOrderId) fail(409, 'Contact Customer Care from this replacement order for help.');
  const { reason, resolution, condition, photoUnavailable } = req.body || {};
  const rawQuantity = req.body?.quantity;
  const quantity = typeof rawQuantity === 'number' || (typeof rawQuantity === 'string' && /^\d+$/.test(rawQuantity))
    ? Number(rawQuantity) : NaN;
  const details = messageText(req.body?.details, 1000, 'Describe what happened in 8 to 1,000 characters.');
  const photoNote = photoUnavailable === undefined || photoUnavailable === '' ? undefined
    : messageText(photoUnavailable, 300, 'Explain why you cannot attach a photo.');
  if (req.file) {
    const problem = getImageSignatureValidationError(req.file, photoTypes);
    if (problem) fail(400, problem);
  }
  if (typeof reason !== 'string' || reason.length > 40 || !['refund', 'replacement'].includes(resolution) ||
      (condition !== undefined && !['unopened', 'opened_unused'].includes(condition))) fail(400, 'Choose a valid reason and resolution.');
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > item.qty) {
    fail(400, 'Choose the number of affected units from this order.');
  }
  const requestHash = createHash('sha256').update(JSON.stringify([reason, resolution, quantity, condition, details, photoNote]))
    .update(req.file?.buffer || '').digest('hex');
  const _id = `${order._id}:${item._id}`;
  const replay = async () => {
    const existing = await OrderReturn.findOne({ _id, buyerId: req.user._id }).select('+requestHash').lean().maxTimeMS(queryTimeout);
    if (!existing) return null;
    if (existing.requestHash !== requestHash) fail(409, 'This item already has a return request. Open it to see its status.');
    return res.json({ success: true, return: view(existing, req.user) });
  };
  if (await replay()) return;

  const now = new Date();
  const policy = returnOptions(order, item, now);
  const choice = policy?.reasons.find(option => option.id === reason);
  if (!choice) fail(409, 'This reason is unavailable for the item or its return window.');
  if (!choice.resolutions.includes(resolution)) fail(400, 'Choose an available resolution for this reason.');
  if (choice.discretionary && !choice.conditions.some(option => option.id === condition)) {
    fail(400, 'Choose an eligible item condition.');
  }
  if (choice.evidence === 'photo' && !req.file && !photoNote) {
    fail(400, 'Attach a photo or explain why you cannot provide one so support can review it.');
  }
  const unavailableReplacement = resolution === 'replacement' && !await hasReplacementStock(item, quantity);
  const reviewRequired = choice.review || (choice.evidence === 'photo' && !req.file);
  const status = unavailableReplacement ? customerCareStatus : reviewRequired ? 'under_review' : 'requested';
  const intakeEvent = { status, actorRole: 'buyer', actorId: req.user._id, at: now };
  if (unavailableReplacement) intakeEvent.action = 'replacement_unavailable_at_request';
  try {
    const record = await OrderReturn.create({
      _id, orderId: order._id, itemId: item._id, orderNumber: order.orderNumber, buyerId: order.buyerId, sellerId: item.sellerId,
      title: item.title, reason, reasonLabel: choice.label, resolution, quantity, condition, details, photoUnavailable: photoNote,
      hasPhoto: Boolean(req.file), photo: req.file && { mime: detectImageMimeFromBuffer(req.file.buffer), bytes: req.file.buffer },
      policy: { version: policy.version, profile: policy.profile, windowDays: policy.windowDays, deadline: policy.deadline },
      requestHash, status, events: [intakeEvent],
    });
    res.status(201).json({ success: true, return: view(record, req.user) });
  } catch (error) {
    if (error.code === 11000 && await replay()) return;
    throw error;
  }
}));

router.get('/seller/cases', sellerAuth, member, handle(async (req, res) => {
  const { after } = req.query;
  if (after !== undefined && (typeof after !== 'string' || !idPattern.test(after))) fail(400, 'Invalid returns page.');
  const rows = await OrderReturn.find({ sellerId: req.user._id, ...(after && { _id: { $lt: after } }) })
    .select('orderId orderNumber title status quantity createdAt resolution reason events.action replacementOrder.id')
    .sort({ _id: -1 }).limit(caseLimit + 1).lean().maxTimeMS(queryTimeout);
  const returns = rows.slice(0, caseLimit).map(row => ({
    id: row._id, orderId: row.orderId, orderNumber: row.orderNumber, title: row.title,
    quantity: row.quantity, status: row.status, resolution: effectiveResolution(row), createdAt: row.createdAt,
    replacementId: row.replacementOrder?.id,
    actionable: actionsFor(row, 'seller').length > 0 ||
      (row.status === 'ready_for_resolution' && effectiveResolution(row) === 'replacement'),
  }));
  res.json({ success: true, returns, next: rows.length > caseLimit ? returns.at(-1).id : null });
}));

router.get('/admin/review', adminAuth, member, handle(async (req, res) => {
  const { after, queue } = req.query;
  if (after !== undefined && (typeof after !== 'string' || !idPattern.test(after))) fail(400, 'Invalid returns page.');
  const queues = {
    customer_care: { status: customerCareStatus },
    refunds: { $or: [
      { status: { $in: ['refund_pending', 'refund_failed'] } },
      { status: 'approved', reason: 'not_received', resolution: 'refund' },
      { status: 'ready_for_resolution', resolution: 'refund' },
      { status: 'ready_for_resolution', 'events.action': 'record_agreed_refund' },
    ] },
  };
  if (queue !== undefined && (typeof queue !== 'string' || !Object.hasOwn(queues, queue))) fail(400, 'Invalid returns queue.');
  const filter = queue ? queues[queue] : { status: { $in: ['under_review', reviewStatus] } };
  const rows = await OrderReturn.find({ ...filter, ...(after && { _id: { $gt: after } }) })
    .select('orderId orderNumber title reasonLabel status createdAt').sort({ _id: 1 }).limit(caseLimit + 1).lean().maxTimeMS(queryTimeout);
  res.json({ success: true, returns: rows.slice(0, caseLimit).map(({ _id, ...row }) => ({ id: _id, ...row })),
    next: rows.length > caseLimit ? rows[caseLimit - 1]._id : null });
}));

router.get('/:id/history', adminAuth, member, handle(async (req, res) => {
  if (!idPattern.test(req.params.id)) fail(404, 'Return not found.');
  const record = await findReturn({ _id: req.params.id, status: 'under_review',
    buyerId: { $ne: req.user._id }, sellerId: { $ne: req.user._id } });
  if (!record) fail(404, 'Return not found.');
  const createdAt = { $gte: new Date(record.createdAt.getTime() - 90 * 86400000), $lt: record.createdAt };
  const buyerId = record.buyerId;
  const limit = 101;
  const [orders, claims] = await Promise.all([
    Order.countDocuments({ buyerId, createdAt, _id: { $ne: record.orderId },
      status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed', 'refunded'] } }).limit(limit).maxTimeMS(queryTimeout),
    OrderReturn.countDocuments({ buyerId, createdAt }).limit(limit).maxTimeMS(queryTimeout),
  ]);
  res.json({ success: true, days: 90, orders, claims, limit });
}));

router.get('/:id/photo', protect, member, handle(async (req, res) => {
  if (!idPattern.test(req.params.id)) fail(404, 'Evidence not found.');
  const record = await OrderReturn.findOne({ _id: req.params.id, ...returnScope(req.user), hasPhoto: true })
    .select('+photo').maxTimeMS(queryTimeout);
  if (!record?.photo?.bytes || !photoTypes.includes(record.photo.mime)) fail(404, 'Evidence not found.');
  res.set({ 'Content-Type': record.photo.mime, 'X-Content-Type-Options': 'nosniff' });
  res.attachment(`return-evidence.${{ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[record.photo.mime]}`);
  res.send(record.photo.bytes);
}));

router.post('/:id/replacement', protect, member, handle(async (req, res) => {
  if (!idPattern.test(req.params.id)) fail(404, 'Return not found.');
  const record = await findReturn({ _id: req.params.id, ...returnScope(req.user) });
  const role = record && caseRole(record, req.user);
  if (!['seller', 'admin'].includes(role)) fail(404, 'Return not found.');
  if (!Number.isSafeInteger(req.body?.revision)) fail(400, 'Refresh the return before creating the replacement order.');
  const updated = await settlement.createReplacement(record._id, req.user, role, req.body.revision);
  res.json({ success: true, return: view(updated, req.user) });
}));

router.get('/:id/refund-quote', adminAuth, member, handle(async (req, res) => {
  if (!idPattern.test(req.params.id)) fail(404, 'Return not found.');
  res.json({ success: true, ...await settlement.getRefundQuote(req.params.id, req.user) });
}));

const refundAction = 'admin_issue_item_return_refund';
router.post('/:id/refund', adminAuth, member,
  requireSensitiveActionToken(refundAction), requireTwoFactorForAction(refundAction), handle(async (req, res) => {
    if (!idPattern.test(req.params.id)) fail(404, 'Return not found.');
    const { amountMinor, revision } = req.body || {};
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || !Number.isSafeInteger(revision)) {
      fail(400, 'Review the quoted refund amount before confirming.');
    }
    const record = await settlement.startRefund(req.params.id, req.user, amountMinor, revision);
    res.json({ success: true, return: view(record, req.user) });
  }));

router.patch('/:id', protect, member, handle(async (req, res) => {
  if (!idPattern.test(req.params.id)) fail(404, 'Return not found.');
  const filter = { _id: req.params.id, ...returnScope(req.user) };
  const record = await findReturn(filter);
  if (!record) fail(404, 'Return not found.');
  const input = req.body || {};
  const { action } = input;
  const decisionStatuses = { appeal: 'under_review', approve: 'approved', reject: 'rejected' };
  const collectionAction = isCollectionAction(action);
  if (!collectionAction && (typeof action !== 'string' || !Object.hasOwn(decisionStatuses, action))) {
    fail(400, 'Choose a valid return action.');
  }
  const note = messageText(req.body?.note, 500, 'Enter a reason in 8 to 500 characters.');
  const actorRole = caseRole(record, req.user);
  if (!actorRole) fail(403, 'You cannot update this return.');
  const result = collectionAction ? readCollectionEvent(record, input) : { event: { status: decisionStatuses[action], action } };
  if (result.error) fail(400, result.error);
  const event = result.event;
  const matchesUpdate = candidate => {
    if (collectionAction) {
      return candidate?.events.some(previous => previous.fromRevision === event.fromRevision &&
        previous.action === action && sameId(previous.actorId, req.user._id) && previous.note === note &&
        previous.reference === event.reference && previous.pickupAt?.getTime() === event.pickupAt?.getTime() &&
        previous.receivedQuantity === event.receivedQuantity && previous.confirmInspection === event.confirmInspection &&
        previous.confirmBuyerAgreement === event.confirmBuyerAgreement && previous.confirmCareReview === event.confirmCareReview);
    }
    return candidate?.events.some(previous => (previous.action ? previous.action === action : previous.status === event.status) &&
      previous.note === note && sameId(previous.actorId, req.user._id));
  };
  if (matchesUpdate(record)) {
    return res.json({ success: true, return: view(record, req.user) });
  }
  if (collectionAction && event.fromRevision !== record.__v) fail(409, 'This return has changed. Refresh it before trying again.');
  if (!actionsFor(record, actorRole).includes(action)) fail(409, 'This return can no longer be updated with that action.');
  if (event.pickupAt && event.pickupAt <= new Date()) fail(400, 'Choose a pickup date and time in the future.');
  if (event.status === 'approved' && action !== 'reopen_pickup' &&
    !await Order.exists({ _id: record.orderId, status: { $in: ['shipped', 'delivered', 'completed'] } })
    .maxTimeMS(queryTimeout)) fail(409, 'This order is no longer eligible for a return approval.');
  if (effectiveResolution(record) === 'replacement') {
    if (['approve', 'accept_inspection', 'resolve_inspection', 'refer_unavailable_replacement'].includes(action)) {
      const available = await hasCurrentReplacementStock(record);
      if (action === 'refer_unavailable_replacement' && available) fail(409, 'The purchased product and variant have enough listed replacement stock.');
      if (!available) event.status = customerCareStatus;
    } else if (action === 'resume_replacement' && !await hasCurrentReplacementStock(record)) {
      fail(409, 'The purchased product and variant still have insufficient replacement stock.');
    }
  }
  const updated = await OrderReturn.findOneAndUpdate({ ...filter, __v: record.__v }, {
    $set: { status: event.status }, $inc: { __v: 1 }, $push: { events: { ...event, actorRole, actorId: req.user._id, note, at: new Date() } },
  }, { returnDocument: 'after', runValidators: true }).lean().maxTimeMS(queryTimeout);
  if (updated) return res.json({ success: true, return: view(updated, req.user) });
  const latest = await findReturn(filter);
  if (!matchesUpdate(latest)) fail(409, 'This return changed. Refresh it before trying again.');
  res.json({ success: true, return: view(latest, req.user) });
}));

module.exports = router;
