const mongoose = require('mongoose');
const BackInStockAlert = require('../models/BackInStockAlert');
const Product = require('../models/Product');
const Notification = require('../models/Notification');
const { parseVariantId, resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { logWarn } = require('../utils/safeErrorLog');

const CHECK_INTERVAL_MS = 60_000;
const CHECK_BATCH = 40;
const QUERY_TIMEOUT_MS = 5000;
const PRODUCT_FIELDS = 'title slug sellerId status type physical.stock physical.minimumOrderQuantity variantListings.id variantListings.active variantListings.stock variantListings.price variantListings.title variantListings.values';

const isSellable = (product, variant) =>
  (variant.stock ?? Number(product.physical?.stock || 0)) >= Math.max(1, Number(product.physical?.minimumOrderQuantity) || 1);

const handleStockAlert = async (req, res) => {
  const productId = req.params.id;
  const variantId = parseVariantId(req.method === 'PUT' ? req.body?.variantId : req.query.variantId);
  if (!mongoose.isValidObjectId(productId) || variantId === null) {
    return res.status(400).json({ success: false, message: 'Invalid product or variant.' });
  }
  if (req.user.isGuest || req.user.role === 'guest') {
    return res.status(403).json({ success: false, message: 'Sign in to use stock alerts.' });
  }
  const key = { recipient: req.user._id, productId, variantId };
  try {
    if (req.method === 'GET') {
      const alert = await BackInStockAlert.exists(key).maxTimeMS(QUERY_TIMEOUT_MS);
      return res.json({ success: true, subscribed: Boolean(alert) });
    }
    if (req.method === 'DELETE') {
      await BackInStockAlert.deleteOne(key).maxTimeMS(QUERY_TIMEOUT_MS);
      return res.json({ success: true, subscribed: false });
    }
    const product = await Product.findOne({ _id: productId, status: 'active', type: 'physical' })
      .select(PRODUCT_FIELDS).maxTimeMS(QUERY_TIMEOUT_MS).lean();
    const variant = product && resolvePurchaseVariant(product, variantId);
    if (!variant) return res.status(404).json({ success: false, message: 'This product or variant is unavailable.' });
    if (isSellable(product, variant)) return res.status(409).json({ success: false, message: 'This selection is already in stock. Refresh to see the latest availability.' });
    try {
      await BackInStockAlert.updateOne(key, { $setOnInsert: { ...key, nextCheckAt: new Date() } }, { upsert: true })
        .maxTimeMS(QUERY_TIMEOUT_MS);
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    return res.json({ success: true, subscribed: true });
  } catch (error) {
    logWarn('[back-in-stock] Subscription request failed:', error);
    return res.status(500).json({ success: false, message: 'Stock alerts are unavailable right now. Try again.' });
  }
};

const processStockAlerts = async (io, now = new Date()) => {
  const due = { nextCheckAt: { $lte: now } };
  const candidates = await BackInStockAlert.find(due).select('_id')
    .sort({ nextCheckAt: 1, _id: 1 }).limit(CHECK_BATCH).maxTimeMS(QUERY_TIMEOUT_MS).lean();
  let sent = 0;
  let failed = 0;
  for (const { _id } of candidates) {
    const alert = await mongoose.connection.transaction(async session => {
      const subscription = await BackInStockAlert.findOne({ _id, ...due }).session(session).maxTimeMS(QUERY_TIMEOUT_MS).lean();
      if (!subscription) return null;
      const product = await Product.findById(subscription.productId).select(PRODUCT_FIELDS)
        .session(session).maxTimeMS(QUERY_TIMEOUT_MS).lean();
      const variant = product && resolvePurchaseVariant(product, subscription.variantId);
      if (!variant || product.type !== 'physical' || product.status === 'archived') {
        await BackInStockAlert.deleteOne({ _id }, { session });
        return null;
      }
      if (product.status !== 'active' || !product.slug || !isSellable(product, variant)) {
        await BackInStockAlert.updateOne({ _id }, { $set: { nextCheckAt: new Date(now.getTime() + CHECK_INTERVAL_MS) } }, { session });
        return null;
      }
      await BackInStockAlert.deleteOne({ _id }, { session });
      await Notification.create([{
        recipient: subscription.recipient,
        sender: product.sellerId,
        type: 'back_in_stock',
        productSlug: product.slug,
        productVariantId: subscription.variantId,
        message: `${variant.title || product.title} is back in stock.`,
        silent: true,
      }], { session });
      return subscription;
    }).catch(error => {
      failed++;
      logWarn('[back-in-stock] Could not process subscription:', error);
      return null;
    });
    if (alert) {
      sent++;
      io?.to(`user:${alert.recipient}`).emit('notifications:updated', { silent: true });
    }
  }
  return { checked: candidates.length, sent, failed };
};

let worker;
let running = false;
const startBackInStockAlerts = (io) => {
  if (worker) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await processStockAlerts(io);
      if (result.sent) console.log('[back-in-stock] Notifications delivered:', result.sent);
    } catch (error) {
      logWarn('[back-in-stock] Sweep failed:', error);
    } finally {
      running = false;
    }
  };
  worker = setInterval(tick, CHECK_INTERVAL_MS);
  worker.unref?.();
};

module.exports = { handleStockAlert, processStockAlerts, startBackInStockAlerts };
