const SellerEarning = require('../models/SellerEarning');
const { minor } = require('../utils/orderReturnAmounts');
const { fee } = require('../utils/sellerPricing');

function receiptLine(order, index) {
  const item = order.items[index];
  const saved = order.sellerPricing?.[index];
  const event = saved?.event;
  const discount = item?.eventDiscountMinor;
  if (!saved || saved.sellerId !== String(item?.sellerId) ||
      ![saved.grossMinor, saved.platformMinor, saved.gatewayMinor, item.chargedMinor, item.couponDiscountMinor,
        discount, event?.commissionPaise ?? 0].every(n => Number.isSafeInteger(n) && n >= 0) ||
      saved.grossMinor !== item.chargedMinor ||
      item.chargedMinor + item.couponDiscountMinor + discount !== minor(item.subtotal) ||
      discount !== (event?.amountPaise ?? 0) ||
      (event && (!event.eventId || !Number.isSafeInteger(event.commissionBasisPoints) ||
        event.commissionPaise !== fee(discount, event.commissionBasisPoints)))) {
    throw new Error('Campaign receipt needs reconciliation.');
  }
  return saved;
}

// Verify the booked rates and allocations independently of current settings.
function receiptTotals(order) {
  const first = order.sellerPricing?.[0];
  if (!first || order.sellerPricing.length !== order.items.length ||
      ![first.platformRate, first.gatewayRate].every(n => Number.isInteger(n) && n >= 0 && n <= 10000)) {
    throw new Error('Missing settlement terms.');
  }
  const totals = new Map();
  const byCode = new Map();
  let couponTotal = 0;
  let eventTotal = 0;
  let merchandise = 0;
  for (let i = 0; i < order.items.length; i++) {
    const row = receiptLine(order, i);
    const item = order.items[i];
    const discount = item.couponDiscountMinor + (item.shippingDiscountMinor ?? 0);
    if (!Number.isSafeInteger(discount) || discount < item.couponDiscountMinor || (discount && !item.appliedCode)) {
      throw new Error('Invalid discount allocation.');
    }
    if (item.appliedCode) byCode.set(item.appliedCode, (byCode.get(item.appliedCode) || 0) + discount);
    couponTotal += item.couponDiscountMinor;
    const amount = totals.get(row.sellerId) || { gross: 0, platform: 0, gateway: 0, event: 0 };
    amount.gross += row.grossMinor;
    amount.platform += row.platformMinor;
    amount.gateway += row.gatewayMinor;
    if (first.platformRate !== row.platformRate || first.gatewayRate !== row.gatewayRate ||
        amount.platform !== fee(amount.gross, first.platformRate) ||
        amount.gateway !== fee(amount.gross, first.gatewayRate)) {
      throw new Error('Stored seller fees require reconciliation.');
    }
    amount.event += row.event?.commissionPaise || 0;
    eventTotal += row.event?.amountPaise || 0;
    merchandise += row.grossMinor;
    totals.set(row.sellerId, amount);
  }
  for (const claim of order.couponClaims || []) {
    if (byCode.get(claim.code) !== claim.amountPaise) throw new Error('Coupon claim requires reconciliation.');
    byCode.delete(claim.code);
  }
  if (byCode.size || couponTotal !== minor(order.couponDiscount ?? 0) || eventTotal !== minor(order.eventDiscount ?? 0) ||
      merchandise + minor(order.shippingFee) + minor(order.platformFee) !== minor(order.total)) {
    throw new Error('Order total needs reconciliation.');
  }
  return totals;
}

// Called inside the paid transition, including free orders. Fulfillment retries
// must never reconstruct this ledger from a current fee rate or campaign.
async function postCampaignEarnings(order, session) {
  if (!order?.eventDiscount && !order?.settlementVersion) return;
  if (order.status !== 'paid' || !session?.inTransaction()) throw new Error('Missing paid transaction.');
  const totals = receiptTotals(order);
  const holdUntil = new Date(Date.now() + Number(process.env.SELLER_PAYOUT_HOLD_DAYS || 7) * 86400000);
  const entries = [...totals].map(([sellerId, amounts]) => {
    const net = amounts.gross - amounts.platform - amounts.gateway - amounts.event;
    if (!Number.isSafeInteger(net) || net < 0) throw new Error('Invalid campaign earning.');
    return { orderId: order._id, orderNumber: order.orderNumber, sellerId, currency: order.currency,
      grossAmount: amounts.gross / 100, platformFee: amounts.platform / 100, gatewayFee: amounts.gateway / 100,
      eventCommission: amounts.event / 100, netAmount: net / 100, status: 'pending', holdUntil, availableAt: holdUntil };
  });
  await SellerEarning.insertMany(entries, { session, ordered: true });
}

async function reverseCampaignEarnings(order, session) {
  if (!(order.eventDiscount || order.settlementVersion) || !order.payment?.paidAt) return;
  const sellers = new Set(order.items.map(item => String(item.sellerId)));
  const result = await SellerEarning.updateMany({ orderId: order._id, status: { $in: ['pending', 'available'] },
    returnRefundHolds: 0 }, { $set: { status: 'reversed', notes: 'Order cancelled/refunded' } }, { session });
  if (result.modifiedCount !== sellers.size) throw new Error('Campaign payout requires manual reconciliation.');
}

module.exports = { receiptLine, receiptTotals, postCampaignEarnings, reverseCampaignEarnings };
