const OrderReturn = require('../models/OrderReturn');
const BackInStockAlert = require('../models/BackInStockAlert');
const Product = require('../models/Product');
const Order = require('../models/Order');
const { resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { logWarn } = require('../utils/safeErrorLog');

const size = 20;
module.exports = async function buyerActivity(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?._id || req.user.isGuest || req.user.role === 'guest') {
    return res.status(403).json({ message: 'Sign in with a buyer account.' });
  }
  const view = req.params.view;
  const page = req.query.page ?? '1';
  if (!['returns', 'alerts', 'coupons'].includes(view) || typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page)) {
    return res.status(400).json({ message: 'Invalid history page.' });
  }
  const read = query => query.skip((Number(page) - 1) * size).limit(size + 1).lean().maxTimeMS(5000);
  try {
    if (view === 'coupons') {
      // Immutable claims include shipping savings. Current coupon definitions,
      // unpaid holds and the item-only discount total cannot reconstruct them.
      const rows = await read(Order.find({ buyerId: req.user._id, buyerHiddenAt: null,
        currency: 'INR', 'couponClaims.0': { $exists: true }, 'payment.paidAt': { $type: 'date' },
        status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed', 'refunded', 'cancelled'] },
      }).sort({ createdAt: -1, _id: -1 }).select('orderNumber status couponClaims.code couponClaims.amountPaise'));
      const items = rows.slice(0, size).map(({ _id, orderNumber, status, couponClaims }) => ({
        _id, orderNumber, status,
        coupons: Array.isArray(couponClaims) && couponClaims.every(c => typeof c?.code === 'string' &&
          c.code.trim() && Number.isSafeInteger(c.amountPaise) && c.amountPaise > 0)
          ? couponClaims.map(({ code, amountPaise }) => ({ code, amountPaise })) : [],
      }));
      return res.json({ items, more: rows.length > size });
    }
    if (view === 'returns') {
      const rows = await read(OrderReturn.find({ buyerId: req.user._id })
        .sort({ createdAt: -1, _id: -1 }).select('orderId orderNumber title status createdAt quantity'));
      return res.json({ items: rows.slice(0, size), more: rows.length > size });
    }
    const rows = await read(BackInStockAlert.find({ recipient: req.user._id })
      .sort({ productId: 1, variantId: 1 }).select('productId variantId'));
    const visible = rows.slice(0, size);
    const products = await Product.find({ _id: { $in: visible.map(row => row.productId) },
      status: 'active', type: 'physical' })
      .select('title slug type variantListings.id variantListings.active variantListings.title variantListings.values variantListings.price')
      .lean().maxTimeMS(5000);
    const byId = new Map(products.map(p => [String(p._id), p]));
    const items = visible.map(row => {
      const product = byId.get(String(row.productId));
      const variant = product && resolvePurchaseVariant(product, row.variantId);
      return variant ? { ...row, title: variant.title || product.title, slug: product.slug } : row;
    });
    return res.json({ items, more: rows.length > size });
  } catch (error) {
    logWarn('[buyer-activity] History unavailable', error);
    return res.status(503).json({ message: 'History is temporarily unavailable. Please try again.' });
  }
};
