// Keep the dashboard counter and its queue on the same seller-scoped predicate.
function pendingFor(sellerId) {
  return {
    status: { $in: ['paid', 'processing'] },
    items: { $elemMatch: { sellerId, type: { $in: ['physical', 'service'] } } },
    'shipping.parcels.sellerId': { $ne: sellerId },
    inventoryReleased: { $ne: true }, fullRefundProcessingId: null,
    'payment.cancellationRefundStatus': null,
    $or: [
      { 'payment.paidAt': { $type: 'date' }, total: 0 },
      { 'payment.paidAt': { $type: 'date' }, total: { $gt: 0 }, 'payment.razorpayPaymentId': { $type: 'string', $ne: '' } },
      { replacementForOrderId: { $type: 'objectId' }, 'payment.method': 'replacement', total: 0 },
    ],
  };
}

function replacement(order) {
  return Boolean(order?.replacementForOrderId && order.payment?.method === 'replacement' &&
    order.total === 0 && !order.payment.paidAt && !order.payment.razorpayPaymentId &&
    !order.payment.cancellationRefundStatus && !order.fullRefundProcessingId &&
    order.items?.length === 1 && order.items[0].type === 'physical' && !order.inventoryReleased);
}

function cleared(order) {
  if (!order || order.inventoryReleased || order.fullRefundProcessingId || order.payment?.cancellationRefundStatus) return false;
  if (order.replacementForOrderId || order.payment?.method === 'replacement') return replacement(order);
  return Boolean(order.payment?.paidAt && (order.total === 0 || (order.total > 0 && order.payment.razorpayPaymentId)));
}

// A replacement never gets a paid timestamp. Verify its provenance inside
// dispatch so no synthetic capture, sales counter or earning is needed.
async function linkedReplacement(order, session) {
  if (!replacement(order)) return false;
  const [item] = order.items;
  const record = await require('../models/OrderReturn').findOne({
    orderId: order.replacementForOrderId, buyerId: order.buyerId, sellerId: item.sellerId,
    status: 'replacement_order_created', 'replacementOrder.id': order._id, quantity: item.qty,
    'events.confirmInspection': true,
  }).select('itemId').session(session).lean().maxTimeMS(5000);
  return Boolean(record && await require('../models/Order').exists({
    _id: order.replacementForOrderId, buyerId: order.buyerId,
    status: { $in: ['completed', 'delivered'] }, fullRefundProcessingId: null,
    items: { $elemMatch: { _id: record.itemId, productId: item.productId, sellerId: item.sellerId,
      variantId: item.variantId || { $in: [null, ''] } } },
  }).session(session).maxTimeMS(5000));
}

module.exports = { pendingFor, replacement, linkedReplacement, cleared };
