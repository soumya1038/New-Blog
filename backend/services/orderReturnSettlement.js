const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const Order = require('../models/Order');
const OrderReturn = require('../models/OrderReturn');
const Product = require('../models/Product');
const SellerEarning = require('../models/SellerEarning');
const { inventoryMutation } = require('../utils/purchaseVariant');
const { minor, prorate, returnAmounts } = require('../utils/orderReturnAmounts');
const { verifiedNetPaise } = require('../utils/sellerPricing');
const { customerCareStatus, effectiveResolution } = require('../utils/orderReturnCollection');
const gateway = require('./orderReturnGateway');

const timeout = 5000;
const cas = record => ({ _id: record._id, status: record.status, __v: record.__v });
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const findCase = (id, session) => OrderReturn.findById(id).session(session || null).maxTimeMS(timeout).lean();
const same = (a, b) => a && b && String(a) === String(b);
const receiptPattern = /^lekhon_ret_[a-f0-9]{24}$/;
const refundReceipt = id => 'lekhon_ret_' + createHash('sha256').update(id).digest('hex').slice(0, 24);
const hasInspection = record => record.events.some(event => event.confirmInspection === true);

async function readPurchase(record, session) {
  const order = await Order.findById(record.orderId).select('+returnRefundCommittedMinor +fullRefundProcessingId +sellerPricing')
    .session(session || null).maxTimeMS(timeout).lean();
  const item = order?.items.find(line => same(line._id, record.itemId) && same(line.sellerId, record.sellerId));
  const canSettle = ['delivered', 'completed'].includes(order?.status) ||
    (record.reason === 'not_received' && order?.status === 'shipped');
  if (!item || !same(order.buyerId, record.buyerId) || item.type !== 'physical' || !canSettle ||
      order.replacementForOrderId || order.fullRefundProcessingId) {
    fail(409, 'The original order is no longer eligible for return settlement. Ask Customer Care to review it.');
  }
  return { order, item };
}

function writeCase(record, event, fields, session) {
  return OrderReturn.findOneAndUpdate(cas(record), {
    $set: { status: event.status, ...fields }, $push: { events: { ...event, at: new Date() } }, $inc: { __v: 1 },
  }, { returnDocument: 'after', runValidators: true, session }).lean().maxTimeMS(timeout);
}

async function createReplacement(recordId, user, role, expectedRevision) {
  return mongoose.connection.transaction(async session => {
    const record = await findCase(recordId, session);
    if (!record || role === 'buyer' || (role === 'seller' && !same(record.sellerId, user._id))) fail(404, 'Return not found.');
    if (record.replacementOrder) return record;
    if (record.__v !== expectedRevision || record.status !== 'ready_for_resolution' ||
        !hasInspection(record) || effectiveResolution(record) !== 'replacement') {
      fail(409, 'This return is not ready for a replacement. Refresh the case.');
    }
    const { order, item } = await readPurchase(record, session);
    const { name, phone, addressLine1, addressLine2, city, district, state, pin, country } = order.shipping || {};
    if (!addressLine1 || !city || !pin) fail(409, 'The original delivery address is incomplete. Ask Customer Care to review it.');
    const [filter, change] = inventoryMutation(item.productId, item.variantId, -record.quantity, item.qcOfferId);
    let binding;
    if (item.qcOfferId) {
      const current = await Product.findOne({_id:item.productId,status:'active'}).session(session);
      if (!current?.qcManaged) fail(409,'Product unavailable for replacement.');
      binding = await require('./moderationCheckout').check(current,item.variantId,order.shipping,session);
      delete binding.floor;
    }
    const held = await Product.updateOne({
      ...filter, sellerId: record.sellerId, type: 'physical', status: 'active',
      ...(!item.variantId && { 'variantListings.0': { $exists: false } }),
    }, change, { session }).maxTimeMS(timeout);
    if (!held.modifiedCount) {
      return writeCase(record, { status: customerCareStatus, action: 'replacement_stock_changed', actorId: user._id, actorRole: role,
        note: 'The purchased variant no longer has enough replacement stock.' }, {}, session);
    }
    if (binding) await require('./moderationCheckout').move(binding.qcOfferId,-record.quantity,session);
    await Order.updateOne({ _id: order._id }, { $inc: { returnReplacementCount: 1 } }, { session }).maxTimeMS(timeout);
    const replacement = new Order({
      buyerId: order.buyerId,
      replacementForOrderId: order._id,
      items: [{
        productId: item.productId, variantId: item.variantId, sellerId: item.sellerId, type: 'physical',
        ...binding,
        title: item.title, price: 0, qty: record.quantity, subtotal: 0, thumbnail: item.thumbnail,
        returnPolicy: item.returnPolicy,
      }],
      status: 'paid', total: 0, currency: order.currency,
      payment: { method: 'replacement' },
      shipping: { name, phone, addressLine1, addressLine2, city, district, state, pin, country },
    });
    await replacement.save({ session });
    return writeCase(record, { status: 'replacement_order_created', action: 'create_replacement', actorId: user._id, actorRole: role },
      { replacementOrder: { id: replacement._id, number: replacement.orderNumber } }, session);
  });
}

const checkRefundRole = (record, user) => {
  if (!record || user.role !== 'admin' || same(record.buyerId, user._id) || same(record.sellerId, user._id)) {
    fail(404, 'Return not found.');
  }
};

async function quoteRefund(record, session) {
  if (record.refund) return { amountMinor: record.refund.amountMinor, currency: record.refund.currency };
  const ready = (record.status === 'ready_for_resolution' && hasInspection(record)) ||
    (record.status === 'approved' && record.reason === 'not_received');
  if (!ready || effectiveResolution(record) !== 'refund') fail(409, 'This return is not ready for a refund.');
  const { order, item } = await readPurchase(record, session);
  const amounts = returnAmounts(order, item, record.quantity);
  if (!amounts) fail(409, 'This purchase has no verified line discount allocation. Finance needs to reconcile the amount.');
  const { refundMinor, grossMinor } = amounts;
  const paidMinor = minor(order.total);
  if (!Number.isSafeInteger(paidMinor) || paidMinor < 0 ||
      (order.returnRefundCommittedMinor ?? 0) + refundMinor > paidMinor) {
    fail(409, 'The return refund would exceed the remaining amount paid for this order.');
  }
  if (refundMinor > 0 && (order.currency !== 'INR' || refundMinor < 100 ||
      order.payment?.method !== 'razorpay' || !order.payment.razorpayPaymentId || !order.payment.razorpayOrderId ||
      !order.payment.paidAt)) {
    fail(409, 'This payment needs a manual refund review by Finance.');
  }
  let feeReversal;
  if (order.eventDiscount || order.settlementVersion) {
    const { receiptTotals, receiptLine } = require('./campaignEarnings');
    let row;
    try {
      if (order.settlementVersion) receiptTotals(order);
      row = receiptLine(order, order.items.indexOf(item));
    } catch {
      fail(409, 'Finance must reconcile the original receipt before refund.');
    }
    const share = amount => prorate(amount, record.quantity, item.qty);
    feeReversal = { platformMinor: share(row.platformMinor), gatewayMinor: share(row.gatewayMinor),
      eventMinor: share(row.event?.commissionPaise || 0) };
  }
  return { order, amountMinor: refundMinor, grossMinor, paidMinor, feeReversal, currency: order.currency };
}

async function getRefundQuote(recordId, user) {
  const record = await findCase(recordId);
  checkRefundRole(record, user);
  const { amountMinor, currency } = await quoteRefund(record);
  const key = gateway.configuredRefundKey();
  return {
    amountMinor, currency, revision: record.__v,
    providerReady: !amountMinor || Boolean(key && (!record.refund || record.refund.providerKeyId === key)),
  };
}

async function startRefund(id, user, confirmedAmount, expectedRevision) {
  const record = await mongoose.connection.transaction(async session => {
    const current = await findCase(id, session);
    checkRefundRole(current, user);
    const plan = await quoteRefund(current, session);
    if (plan.amountMinor !== confirmedAmount) fail(409, 'The refund amount changed. Review it again before confirming.');
    if (current.refund) return current;
    if (expectedRevision !== current.__v) fail(409, 'The return has changed. Review it again before confirming.');
    const { order, amountMinor, grossMinor, currency, paidMinor } = plan;
    const providerKeyId = amountMinor ? gateway.configuredRefundKey() : undefined;
    if (amountMinor && !providerKeyId) fail(503, 'Return refunds are disabled for this Razorpay account.');
    const earning = grossMinor
      ? await SellerEarning.findOneAndUpdate({
        orderId: order._id, sellerId: current.sellerId, status: { $in: ['pending', 'available'] }, currency,
        grossAmount: { $gte: grossMinor / 100 },
      }, { $inc: { returnRefundHolds: 1 } }, { returnDocument: 'after', session }).lean().maxTimeMS(timeout)
      : null;
    if (grossMinor && verifiedNetPaise(earning) === null) {
      fail(409, 'Finance must reconcile these seller earnings before the refund can be issued.');
    }
    if (plan.feeReversal && earning) {
      const { platformMinor, gatewayMinor, eventMinor } = plan.feeReversal;
      if (platformMinor > minor(earning.platformFee) || gatewayMinor > minor(earning.gatewayFee) ||
          eventMinor > minor(earning.eventCommission ?? 0) ||
          grossMinor - platformMinor - gatewayMinor - eventMinor > minor(earning.netAmount)) {
        fail(409, 'Campaign fees require reconciliation before refund.');
      }
    }
    await Order.updateOne({ _id: order._id }, { $inc: { returnRefundCommittedMinor: amountMinor, returnRefundCount: 1 } },
      { session }).maxTimeMS(timeout);
    return writeCase(current, { status: 'refund_pending', action: 'issue_item_refund', actorId: user._id, actorRole: 'admin' },
      { refund: {
        amountMinor, grossMinor, currency, paidMinor, feeReversal: plan.feeReversal, providerKeyId, receipt: refundReceipt(current._id),
        paymentId: order.payment?.razorpayPaymentId, providerOrderId: order.payment?.razorpayOrderId, earningId: earning?._id,
      } }, session);
  });
  if (record.status === 'refunded') return record;
  const provider = record.refund.amountMinor ? await gateway.issueOrCheckRefund(record.refund) : { status: 'processed' };
  return applyRefundResult(record._id, provider);
}

async function applyRefundResult(id, provider) {
  return mongoose.connection.transaction(async session => {
    const record = await findCase(id, session);
    if (!record?.refund) fail(409, 'This refund has no saved return record.');
    if (record.status === 'refunded') return record;
    const { earningId, grossMinor } = record.refund;
    if (record.refund.providerId && record.refund.providerId !== provider.id) fail(409, 'The refund reference changed.');
    if (!['processed', 'failed'].includes(provider.status)) {
      if (provider.id && !record.refund.providerId) {
        await OrderReturn.updateOne(cas(record), { $set: { 'refund.providerId': provider.id } }, { session }).maxTimeMS(timeout);
      }
      return findCase(id, session);
    }
    const status = provider.status === 'processed' ? 'refunded' : 'refund_failed';
    if (record.status === status) return record;
    const fields = provider.id ? { 'refund.providerId': provider.id } : {};
    if (status === 'refunded' && earningId) {
      const earning = await SellerEarning.findOne({ _id: earningId, orderId: record.orderId, sellerId: record.sellerId,
        currency: record.refund.currency, returnRefundHolds: { $gt: 0 },
        status: { $in: ['pending', 'available'] } }).session(session).lean().maxTimeMS(timeout);
      const grossBefore = minor(earning?.grossAmount);
      if (verifiedNetPaise(earning) === null || grossBefore < grossMinor) {
        fail(409, 'Finance must reconcile seller earnings for this confirmed gateway refund.');
      }
      const remaining = grossBefore - grossMinor;
      const platform = minor(earning.platformFee);
      const gatewayFee = minor(earning.gatewayFee);
      const fees = record.refund.feeReversal;
      const remainingPlatform = platform - (fees?.platformMinor ?? prorate(platform, grossMinor, grossBefore));
      const remainingGateway = gatewayFee - (fees?.gatewayMinor ?? prorate(gatewayFee, grossMinor, grossBefore));
      const remainingEvent = minor(earning.eventCommission ?? 0) - (fees?.eventMinor ?? 0);
      const remainingNet = remaining - remainingPlatform - remainingGateway - remainingEvent;
      if (![remainingPlatform, remainingGateway, remainingEvent, remainingNet].every(n => Number.isSafeInteger(n) && n >= 0)) {
        fail(409, 'Finance must reconcile the remaining seller balance.');
      }
      fields['refund.sellerReversal'] = {
        grossMinor, platformMinor: platform - remainingPlatform, gatewayMinor: gatewayFee - remainingGateway,
        ...(fees && { eventMinor: fees.eventMinor }),
        netMinor: grossMinor - (platform - remainingPlatform) - (gatewayFee - remainingGateway) - (fees?.eventMinor ?? 0),
      };
      await SellerEarning.updateOne({ _id: earningId }, {
        $inc: { returnRefundHolds: -1 },
        $set: {
          grossAmount: remaining / 100, platformFee: remainingPlatform / 100, gatewayFee: remainingGateway / 100,
          eventCommission: remainingEvent / 100, netAmount: remainingNet / 100,
          ...(remaining === 0 && { status: 'reversed' }),
        },
      }, { session }).maxTimeMS(timeout);
    }
    const initiator = record.events.find(event => event.action === 'issue_item_refund').actorId;
    return writeCase(record, {
      status, action: status === 'refunded' ? 'complete_item_refund' : 'provider_refund_failed', actorId: initiator, actorRole: 'system',
    }, fields, session);
  });
}

async function reconcileRefundWebhook(event) {
  if (!receiptPattern.test(event.receipt || '')) return false;
  const record = await OrderReturn.findOne({ 'refund.receipt': event.receipt }).maxTimeMS(timeout).lean();
  if (!record?.refund || record.refund.paymentId !== event.payment_id) fail(503, 'The return refund could not be matched.');
  if (record.status === 'refunded') return true;
  const refund = await gateway.fetchRefund(record.refund, event.id);
  await applyRefundResult(record._id, refund);
  return true;
}

module.exports = { createReplacement, getRefundQuote, startRefund, reconcileRefundWebhook };
