const Order = require('../models/Order');
const Product = require('../models/Product');
const Coupon = require('../models/Coupon');
const { enqueueEmailJob } = require('../jobs/queueService');
const { createEarningsForOrder } = require('../controllers/earningsController');
const { runOnce, runDatabaseOnce } = require('./idempotencyService');

const { PAID_ORDER_STATUSES, lockPaidOrder, prepareShipmentsForOrder } = require('./shipmentWorkflowService');

const toId = (value) => value?.toString?.() || String(value || '');

const hasPhysicalItems = (order) => {
  return order.items.some((item) => item.type === 'physical');
};

const { orderProductQuantities } = require('../utils/purchaseVariant');

// Only queue contenders for the same product within this process. Wait
// outside MongoDB and release before the next item. Cross-process safety
// still comes from the paid-order guard and transactional sale marker.
const pendingSales = new Map();
async function recordSale(operation) {
  const productId = operation.resourceId;
  const prior = pendingSales.get(productId);
  const current = (prior || Promise.resolve()).then(() => runDatabaseOnce(operation));
  // A failed order rejects its own caller without poisoning the next sale.
  const finished = current.catch(() => {});
  pendingSales.set(productId, finished);
  try {
    await current;
  } finally {
    if (pendingSales.get(productId) === finished) pendingSales.delete(productId);
  }
}

const markProductSales = async (order) => {
  for (const [productId, qty] of orderProductQuantities(order.items)) {
    await recordSale({
      key: `order:${toId(order._id)}:product-sales:${productId}`,
      scope: 'marketplace-product-sales',
      resourceType: 'Product',
      resourceId: productId,
      handler: async session => {
        await lockPaidOrder(order, session);
        const product = await Product.updateOne({ _id: productId }, {
          $inc: { 'stats.sales': qty }
        }, { session });
        if (!product.matchedCount) throw Error('Product missing during fulfillment.');
      }
    });
  }
};

const markCouponUsage = async (order) => {
  if (order.couponClaims?.length || !order.couponCode) return null;

  return runOnce({
    key: `order:${toId(order._id)}:coupon:${String(order.couponCode).toUpperCase()}`,
    scope: 'marketplace-coupon-usage',
    resourceType: 'Coupon',
    resourceId: String(order.couponCode).toUpperCase(),
    handler: async () => {
      const coupon = await Coupon.findOneAndUpdate(
        {
          code: String(order.couponCode).toUpperCase(),
          'usedBy.orderId': { $ne: order._id },
          $or: [
            { usageLimit: null },
            { usageLimit: { $exists: false } },
            { $expr: { $lt: ['$usedCount', '$usageLimit'] } }
          ]
        },
        {
          $inc: { usedCount: 1 },
          $push: {
            usedBy: {
              userId: order.buyerId,
              orderId: order._id,
              usedAt: new Date()
            }
          }
        },
        { returnDocument: 'after' }
      );

      if (coupon && coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
        await Coupon.updateOne({ _id: coupon._id }, { $set: { isActive: false } });
      }

      if (!coupon) {
        await Coupon.updateOne(
          {
            code: String(order.couponCode).toUpperCase(),
            usageLimit: { $ne: null },
            $expr: { $gte: ['$usedCount', '$usageLimit'] }
          },
          { $set: { isActive: false } }
        );
      }

      return { couponCode: order.couponCode, applied: Boolean(coupon) };
    }
  });
};

const notifyOrderParticipants = async (order) => {
  const sellerIds = [...new Set(order.items.map((item) => toId(item.sellerId)))];

  for (const sellerId of sellerIds) {
    await enqueueEmailJob(
      'seller-new-order',
      {
        userId: sellerId,
        orderNumber: order.orderNumber,
        orderId: toId(order._id)
      },
      {
        jobId: `seller-new-order-${toId(order._id)}-${sellerId}`
      }
    );
  }

  await enqueueEmailJob(
    'buyer-order-confirmed',
    {
      userId: toId(order.buyerId),
      orderNumber: order.orderNumber,
      orderId: toId(order._id)
    },
    {
      jobId: `buyer-order-confirmed-${toId(order._id)}`
    }
  );
};

const fulfillOrderById = async (orderId) => {
  const result = await runOnce({
    key: `order:${toId(orderId)}:fulfillment`,
    scope: 'marketplace-order-fulfillment',
    returnRecord: false,
    resourceType: 'Order',
    resourceId: toId(orderId),
    lockMs: 15 * 60 * 1000,
    handler: async () => {
      const order = await Order.findById(orderId).lean();
      if (!order) throw new Error(`Order not found: ${orderId}`);
      if (!order.payment?.paidAt || !PAID_ORDER_STATUSES.has(order.status)) {
        throw new Error(`Order ${order.orderNumber || orderId} is not paid.`);
      }

      await markProductSales(order);
      if ((await markCouponUsage(order))?.inProgress) throw Error('Coupon update still pending.');
      if (!order.eventDiscount && !order.settlementVersion && order.items.length) {
        await Order.db.transaction(async session => {
          await lockPaidOrder(order, session);
          await createEarningsForOrder(order, session);
        }, { writeConcern: { w: 'majority' } });
      }
      // Shipment preparation only writes local records. A queue acknowledgement
      // is insufficient to complete the durable fulfillment event.
      if (hasPhysicalItems(order)) await prepareShipmentsForOrder(order._id);
      await notifyOrderParticipants(order);

      return {
        orderId: toId(order._id),
        orderNumber: order.orderNumber,
        status: order.status
      };
    }
  });
  if (result.completed || result.alreadyCompleted) {
    await require('./financialEvents').acknowledgeFulfillment(orderId);
  }
  return result;
};

const enqueueOrderFulfillment = async (order, options = {}) => {
  if (!order?._id) throw new Error('Order is required to enqueue fulfillment.');

  const { enqueueMarketplaceJob } = require('../jobs/queueService');
  try {
    return await enqueueMarketplaceJob(
      'fulfill-order',
      {
        orderId: toId(order._id),
        orderNumber: order.orderNumber,
        source: options.source || 'payment'
      },
      {
        jobId: `fulfill-order-${toId(order._id)}`,
        attempts: options.attempts || 5
      }
    );
  } catch (error) {
    // Never ask the buyer to retry payment for a queue outage. Older orders
    // without a committed handoff still need the caller's retry path.
    const Event = require('../models/FinancialEvent');
    const key = {
      _id: require('./financialEvents').fulfillmentKey(order._id),
      lane: 'fulfillment', orderId: order._id,
    };
    // Expedite only the initial delivery. Never shorten a retry backoff,
    // take a worker's lease or reopen a completed order.
    const now = new Date();
    const expedited = await Event.updateOne({
      ...key, finishedAt: null, owner: null, attempts: 0, issue: null, dueAt: { $gt: now },
    }, { $set: { dueAt: now } }, { writeConcern: { w: 'majority' } }).maxTimeMS(5000);
    if (expedited.modifiedCount) {
      require('../jobs/financialRecovery').wakeFulfillment();
      return { durable: true, expedited: true };
    }
    const handoff = await Event.exists({
      ...key,
      $or: [{ dueAt: { $type: 'date' } }, { finishedAt: { $type: 'date' } }],
    }).readConcern('majority').maxTimeMS(5000);
    if (!handoff) throw error;
    console.warn('[financial-recovery] Queue dispatch failed, durable handoff verified');
    return { durable: true };
  }
};

module.exports = {
  enqueueOrderFulfillment,
  fulfillOrderById
};
