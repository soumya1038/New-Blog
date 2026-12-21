const { fee, rate, verifiedNetPaise } = require('../utils/sellerPricing');
const SellerEarning   = require('../models/SellerEarning');
const Payout          = require('../models/Payout');
const Order           = require('../models/Order');
const User            = require('../models/User');
const SellerApplication = require('../models/SellerApplication');
const mongoose        = require('mongoose');
const { decrypt }     = require('../utils/encryption');
const { enqueueEmailJob } = require('../jobs/queueService');
const { logError } = require('../utils/safeErrorLog');
const { getRazorpayProviderTimeoutMs } = require('../utils/providerTimeouts');

const HOLD_DAYS           = parseInt(process.env.SELLER_PAYOUT_HOLD_DAYS  || '7');
const COMMISSION_RATE     = parseFloat(process.env.COMMISSION_RATE         || '0');
const GATEWAY_FEE_RATE    = parseFloat(process.env.RAZORPAY_FEE_RATE       || '2.36'); // Razorpay ~2% + 18% GST
const AUTO_RAZORPAYX_PAYOUTS = process.env.RAZORPAYX_AUTO_PAYOUTS === 'true';
const MAX_EARNINGS_PAGE_LIMIT = Math.max(1, Number(process.env.MAX_EARNINGS_PAGE_LIMIT) || 100);
const MAX_ADMIN_PAYOUT_PAGE_LIMIT = Math.max(1, Number(process.env.MAX_ADMIN_PAYOUT_PAGE_LIMIT) || 100);
const MAX_PAYOUT_EARNING_BATCH = Math.max(1, Number(process.env.MAX_PAYOUT_EARNING_BATCH) || 500);
const EARNINGS_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.EARNINGS_QUERY_MAX_TIME_MS) || 5000);
const EARNING_STATUSES = new Set(['pending', 'available', 'processing', 'paid_out', 'reversed']);
const PAYOUT_STATUSES = new Set(['queued', 'processing', 'processed', 'reversed', 'failed']);
const payoutFields = '_id grossAmount platformFee gatewayFee eventCommission netAmount';
const batchPaise = rows => {
  let total = 0;
  for (const row of rows) {
    const net = verifiedNetPaise(row);
    if (net === null || !Number.isSafeInteger(total + net)) return null;
    total += net;
  }
  return total;
};

const sendEarningsServerError = (res, error) => {
  logError('[earningsController] request failed:', error);
  return res.status(500).json({ success: false, message: 'Unable to process earnings request' });
};

const isRazorpayXConfigured = () => Boolean(
  process.env.RAZORPAY_KEY_ID &&
  process.env.RAZORPAY_KEY_SECRET &&
  process.env.RAZORPAYX_ACCOUNT_NUMBER
);

const sanitizeRazorpayContactName = (value, fallback = 'Lekhon Seller') => {
  let cleaned = String(value || '')
    .replace(/[^a-zA-Z0-9 ’\-_/().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50)
    .trim();

  while (cleaned && !/[a-zA-Z0-9.]$/.test(cleaned)) {
    cleaned = cleaned.slice(0, -1).trim();
  }

  return cleaned.length >= 3 ? cleaned : fallback;
};

const buildRazorpayReference = (prefix, value) =>
  `${prefix}-${String(value || '')}`
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 40);

const getPagination = ({ page = 1, limit = 20 }, maxLimit) => {
  const pageNumber = Math.max(1, parseInt(page, 10) || 1);
  const limitNumber = Math.min(maxLimit, Math.max(1, parseInt(limit, 10) || 20));
  return { page: pageNumber, limit: limitNumber, skip: (pageNumber - 1) * limitNumber };
};

const maskUpi = (value = '') => {
  const upi = String(value || '').trim().toLowerCase();
  const [name, handle] = upi.split('@');
  if (!name || !handle) return upi;
  return `${name.slice(0, 2)}${name.length > 2 ? '***' : ''}@${handle}`;
};

const serializePayout = (payout, { includeFailureReason = false } = {}) => {
  if (!payout) return payout;
  const item = typeof payout.toObject === 'function' ? payout.toObject() : { ...payout };

  if (item.payoutDetails) {
    item.payoutDetails = {
      method: item.method,
      upiId: item.method === 'upi' ? maskUpi(item.payoutDetails.upiId) : '',
      bankAccount: item.method === 'bank' ? item.payoutDetails.bankAccount || '' : '',
      ifsc: item.method === 'bank' ? item.payoutDetails.ifsc || '' : '',
    };
  }
  if (item.sellerId && typeof item.sellerId === 'object') {
    item.sellerId = {
      _id: item.sellerId._id,
      username: item.sellerId.username || '',
      name: item.sellerId.name || '',
      profileImage: item.sellerId.profileImage || '',
    };
  }
  if (!includeFailureReason || item.status !== 'failed') item.failureReason = '';
  delete item.earningIds;
  delete item.razorpayFundAccountId;
  delete item.__v;
  return item;
};

const queuePayoutForManualProcessing = async (
  payout,
  notes = 'Queued for manual admin processing.'
) => {
  payout.status = 'queued';
  payout.failureReason = '';
  payout.notes = notes;
  await payout.save();
};

// ─────────────────────────────────────────────────────────────────────────────
//  Internal helper — called from paymentController after order is paid
// ─────────────────────────────────────────────────────────────────────────────
exports.createEarningsForOrder = async (order, session) => {
  try {
    // Discounted orders with a frozen receipt were posted in the payment transaction.
    if (order.eventDiscount || order.settlementVersion) return;
    // Group items by seller
    const bySeller = {};
    for (const item of order.items) {
      const sid = item.sellerId.toString();
      if (!bySeller[sid]) bySeller[sid] = [];
      bySeller[sid].push(item);
    }

    const holdUntil   = new Date(Date.now() + HOLD_DAYS * 24 * 60 * 60 * 1000);
    const availableAt = holdUntil;

    for (const [sellerId, items] of Object.entries(bySeller)) {
      const grossMinor = items.reduce((sum, item) => sum + Math.round(item.subtotal * 100)
        - (order.couponClaims?.length ? item.couponDiscountMinor : 0), 0);
      if (!Number.isSafeInteger(grossMinor) || grossMinor < 0) throw new Error('Order discount allocation requires reconciliation.');
      const platformMinor = fee(grossMinor, rate(COMMISSION_RATE));
      const gatewayMinor = fee(grossMinor, rate(GATEWAY_FEE_RATE));
      const grossAmount = grossMinor / 100;
      const platformFee = platformMinor / 100;
      const gatewayFee = gatewayMinor / 100;
      const netAmount = (grossMinor - platformMinor - gatewayMinor) / 100;

      await SellerEarning.updateOne(
        { orderId: order._id, sellerId },
        {
          $setOnInsert: {
            sellerId,
            orderId:     order._id,
            orderNumber: order.orderNumber,
            grossAmount,
            platformFee,
            gatewayFee,
            netAmount,
            currency:    order.currency || 'INR',
            status:      'pending',
            holdUntil,
            availableAt,
          }
        },
        { upsert: true, session }
      ).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
    }
  } catch (err) {
    logError('[earningsController] createEarningsForOrder error:', err);
    throw err;
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  Reverse earnings when order is cancelled or refunded
// ─────────────────────────────────────────────────────────────────────────────
exports.reverseEarningsForOrder = async (orderId, session) => {
  try {
    await SellerEarning.updateMany(
      { orderId, status: { $in: ['pending', 'available'] } },
      { status: 'reversed', notes: 'Order cancelled/refunded' }, { session }
    ).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
  } catch (err) {
    logError('[earningsController] reverseEarningsForOrder error:', err);
    if (session) throw err;
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  GET /api/seller/earnings
// ─────────────────────────────────────────────────────────────────────────────
exports.getMyEarnings = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const { status, page = 1, limit = 20 } = req.query;
    const pagination = getPagination({ page, limit }, MAX_EARNINGS_PAGE_LIMIT);

    const query = { sellerId };
    const normalizedStatus = String(status || '').trim().toLowerCase();
    if (normalizedStatus && normalizedStatus !== 'all') {
      if (!EARNING_STATUSES.has(normalizedStatus)) {
        return res.status(400).json({ success: false, message: 'Invalid earning status.' });
      }
      query.status = normalizedStatus;
    }

    const [earnings, total] = await Promise.all([
      SellerEarning.find(query)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .populate('orderId', 'orderNumber status createdAt')
        .lean()
        .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
      SellerEarning.countDocuments(query).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
    ]);

    const paise = field => ({ $round: [{ $multiply: [{ $ifNull: [field, 0] }, 100] }, 0] });
    const netFor = status => ({ $sum: { $cond: [
      { $eq: ['$status', status] }, paise('$netAmount'), 0,
    ] } });
    // The withdrawal rail is INR-only. Keep other currencies in the history,
    // but never combine them with the rupee balances or transfer amount.
    const [summaryTotals] = await SellerEarning.aggregate([
      { $match: { sellerId, currency: 'INR', status: { $ne: 'reversed' } } },
      { $group: {
        _id: null,
        totalGross: { $sum: paise('$grossAmount') },
        totalFees: { $sum: { $add: [paise('$platformFee'), paise('$gatewayFee'), paise('$eventCommission')] } },
        totalEventCommission: { $sum: paise('$eventCommission') },
        totalNet: { $sum: paise('$netAmount') },
        available: { $sum: { $cond: [{ $and: [
          { $eq: ['$status', 'available'] }, { $eq: [{ $ifNull: ['$returnRefundHolds', 0] }, 0] },
        ] }, paise('$netAmount'), 0] } },
        pending: netFor('pending'), paidOut: netFor('paid_out'),
      } },
    ]).option({ maxTimeMS: EARNINGS_QUERY_MAX_TIME_MS });
    const summary = {
      currency: 'INR',
      totalGross: (summaryTotals?.totalGross || 0) / 100,
      totalFees: (summaryTotals?.totalFees || 0) / 100,
      totalEventCommission: (summaryTotals?.totalEventCommission || 0) / 100,
      totalNet: (summaryTotals?.totalNet || 0) / 100,
      available: (summaryTotals?.available || 0) / 100,
      pending: (summaryTotals?.pending || 0) / 100,
      paidOut: (summaryTotals?.paidOut || 0) / 100,
      commissionRate: COMMISSION_RATE,
      gatewayFeeRate: GATEWAY_FEE_RATE,
      holdDays:       HOLD_DAYS,
    };

    for (const row of earnings) {
      row.totalFees = [row.platformFee, row.gatewayFee, row.eventCommission]
        .reduce((sum, value) => sum + Math.round((value ?? 0) * 100), 0) / 100;
    }
    res.json({ success: true, earnings, total, summary, page: pagination.page });
  } catch (error) {
    return sendEarningsServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  POST /api/seller/earnings/request-payout
//  Seller requests payout for a bounded batch of available earnings
// ─────────────────────────────────────────────────────────────────────────────
exports.requestPayout = async (req, res) => {
  try {
    const sellerId = req.user._id;

    const payoutEligible = { sellerId, currency: 'INR', status: 'available', returnRefundHolds: { $in: [0, null] } };
    const availableCount = await SellerEarning.countDocuments(payoutEligible)
      .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
    const available = await SellerEarning.find(payoutEligible)
      .select(payoutFields)
      .sort({ createdAt: 1, _id: 1 })
      .limit(MAX_PAYOUT_EARNING_BATCH)
      .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS)
      .lean();
    if (!available.length) {
      return res.status(400).json({ success: false, message: 'No earnings available for payout yet. Check the hold period.' });
    }

    const earningIds = available.map(e => e._id);
    const payoutPaise = batchPaise(available);
    if (payoutPaise === null) {
      return res.status(409).json({ success: false, message: 'Earnings require reconciliation before payout.' });
    }
    const totalAmount = payoutPaise / 100;
    if (totalAmount < 10) {
      return res.status(400).json({ success: false, message: 'Minimum payout amount is ₹10.' });
    }

    // Get seller's payout details from application
    const application = await SellerApplication.findOne({ userId: sellerId, status: 'approved' })
      .select('+payoutMethod.bankAccount')
      .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
    if (!application?.payoutMethod?.type) {
      return res.status(400).json({ success: false, message: 'No payout method on file. Update your seller profile.' });
    }

    const { type, upiId, bankAccount, ifsc, accountHolderName } = application.payoutMethod;

    // Publish a payout only if the whole quoted batch is still payable.
    const automatic = AUTO_RAZORPAYX_PAYOUTS && isRazorpayXConfigured();
    const payout = new Payout({
      sellerId,
      earningIds,
      amount:        totalAmount,
      method:        type,
      payoutDetails: {
        upiId:             type === 'upi' ? upiId : '',
        bankAccount:       type === 'bank' ? '****' + decrypt(bankAccount || '').slice(-4) : '',
        ifsc:              type === 'bank' ? ifsc : '',
        accountHolderName: accountHolderName || '',
      },
      // Persist the hold before the first network call. Another instance
      // cannot mistake an in-flight or ambiguous transfer for a manual job.
      status: automatic ? 'processing' : 'queued',
      initiatedBy: req.user._id,
    });

    const conflict = new Error('Payout batch changed');
    try {
      await mongoose.connection.transaction(async session => {
        await payout.save({ session });
        const claim = await SellerEarning.updateMany(
          { ...payoutEligible, $or: available.map(row => ({ ...row, eventCommission: row.eventCommission ?? null })) },
          { $set: { status: 'processing', payoutId: payout._id } },
          { session }
        ).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
        if (claim.modifiedCount !== available.length) throw conflict;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      payout.$session(null);
    } catch (err) {
      if (err !== conflict) throw err;
      return res.status(409).json({
        success: false,
        message: 'Available earnings changed. Please refresh and retry.',
      });
    }

    // Attempt RazorpayX transfer
    if (!AUTO_RAZORPAYX_PAYOUTS) {
      await queuePayoutForManualProcessing(payout);
    } else if (!isRazorpayXConfigured()) {
      console.warn('[earningsController] RazorpayX auto payouts disabled: missing configuration.');
      await queuePayoutForManualProcessing(
        payout,
        'Queued for manual admin processing. RazorpayX is not fully configured.'
      );
    } else {
      try {
        const transfer = await initiateRazorpayXPayout({
          amount: payoutPaise, // paise
          type,
          upiId: type === 'upi' ? upiId : undefined,
          bankAccount: type === 'bank' ? decrypt(bankAccount || '') : undefined,
          ifsc: type === 'bank' ? ifsc : undefined,
          name: accountHolderName || req.user.name,
          sellerId: sellerId.toString(),
          reference: payout._id.toString(),
        });

        payout.razorpayPayoutId = transfer.id;
        payout.razorpayFundAccountId = transfer.fundAccountId;
        payout.failureReason = '';
        payout.notes = '';
        await payout.save();
      } catch (rzpErr) {
        // A timeout or lost write can follow provider acceptance. Never
        // initiate a second payment, or represent this outcome as settled.
        console.error('[earnings] Transfer needs reconciliation', { status: Number(rzpErr.response?.status) || 0 });
        return res.status(202).json({ success: true, reviewRequired: true,
          message: 'Transfer confirmation is pending review. Your earnings remain reserved.' });
      }
    }

    const payoutMessage = payout.status === 'processing'
      ? `Payout of \u20b9${totalAmount.toFixed(2)} has been initiated to your ${type === 'upi' ? 'UPI' : 'bank account'}.`
      : `Payout request of \u20b9${totalAmount.toFixed(2)} is queued for admin processing.`;

    // Notify seller
    await enqueueEmailJob('seller-payout-initiated', {
      userId: sellerId.toString(),
      amount: totalAmount,
      method: type,
      message: payoutMessage,
    });

    const io = req.app.get('io');
    if (io) io.to(`user:${sellerId}`).emit('notification:payout_processed', {
      message: payoutMessage,
    });

    res.json({
      success: true,
      payout: serializePayout(payout, { includeFailureReason: true }),
      payoutBatch: {
        count: available.length,
        limit: MAX_PAYOUT_EARNING_BATCH,
        hasMoreAvailable: availableCount > available.length,
      },
      message: payoutMessage,
    });
  } catch (error) {
    return sendEarningsServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  GET /api/seller/payouts
// ─────────────────────────────────────────────────────────────────────────────
exports.getMyPayouts = async (req, res) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    const pagination = getPagination({ page, limit }, MAX_EARNINGS_PAGE_LIMIT);
    const query = { sellerId: req.user._id };

    const [payouts, total] = await Promise.all([
      Payout.find(query)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
      Payout.countDocuments(query).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
    ]);

    res.json({
      success: true,
      payouts: payouts.map((payout) => serializePayout(payout, { includeFailureReason: true })),
      total,
      page: pagination.page,
    });
  } catch (error) {
    return sendEarningsServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  ADMIN — GET /api/admin/payouts
// ─────────────────────────────────────────────────────────────────────────────
exports.getAdminPayouts = async (req, res) => {
  try {
    const { status = 'queued', page = 1, limit = 30 } = req.query;
    const normalizedStatus = String(status || 'queued').trim().toLowerCase();
    if (normalizedStatus !== 'all' && !PAYOUT_STATUSES.has(normalizedStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid payout status.' });
    }
    const pagination = getPagination({ page, limit }, MAX_ADMIN_PAYOUT_PAGE_LIMIT);
    const query = normalizedStatus === 'all' ? {} : { status: normalizedStatus };
    const [payouts, total] = await Promise.all([
      Payout.find(query)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .populate({
          path: 'sellerId',
          select: 'username name profileImage',
          options: { maxTimeMS: EARNINGS_QUERY_MAX_TIME_MS },
        })
        .maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
      Payout.countDocuments(query).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS),
    ]);
    res.json({
      success: true,
      payouts: payouts.map((payout) => serializePayout(payout, { includeFailureReason: true })),
      total,
      page: pagination.page,
    });
  } catch (error) {
    return sendEarningsServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  ADMIN — PATCH /api/admin/payouts/:id/mark-paid
// ─────────────────────────────────────────────────────────────────────────────
exports.adminMarkPayoutPaid = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid payout id.' });
    }
    const reference = String(req.body.reference || 'manual').trim().slice(0, 120) || 'manual';
    const notes = String(req.body.notes || '').trim().slice(0, 1000);
    const mismatch = new Error('Payout requires reconciliation.');
    const initial = await Payout.findById(req.params.id).select('status amount currency razorpayPayoutId razorpayFundAccountId')
      .lean().maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
    if (!initial) return res.status(404).json({ success: false, message: 'Payout not found.' });
    let confirmed;
    if (initial.status === 'processing') {
      if (!/^pout_[a-zA-Z0-9]{1,80}$/.test(initial.razorpayPayoutId) || initial.razorpayPayoutId !== reference ||
          !initial.razorpayFundAccountId || !isRazorpayXConfigured()) {
        return res.status(409).json({ success: false, message: mismatch.message });
      }
      try {
        const timeout = getRazorpayProviderTimeoutMs();
        const { data } = await require('axios').get('https://api.razorpay.com/v1/payouts/' + initial.razorpayPayoutId, {
          auth: { username: process.env.RAZORPAY_KEY_ID, password: process.env.RAZORPAY_KEY_SECRET },
          timeout, signal: AbortSignal.timeout(timeout), maxRedirects: 0, maxContentLength: 262144,
        });
        confirmed = data;
      } catch {
        return res.status(503).json({ success: false, message: 'Transfer verification unavailable. Retry later.' });
      }
    }
    let result;
    try {
      result = await mongoose.connection.transaction(async session => {
        const payout = await Payout.findById(req.params.id).session(session).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
        if (!payout) return null;
        const replay = payout.status === 'processed';
        if (!replay && payout.status === 'processing' &&
            (!confirmed || confirmed.status !== 'processed' || confirmed.id !== payout.razorpayPayoutId ||
             confirmed.reference_id !== String(payout._id) || confirmed.fund_account_id !== payout.razorpayFundAccountId ||
             confirmed.currency !== payout.currency || !Number.isSafeInteger(confirmed.amount) ||
             confirmed.amount / 100 !== payout.amount)) throw mismatch;
        if (!replay && payout.status === 'queued' && (initial.status !== 'queued' || /^pout_/i.test(reference))) throw mismatch;
        if ((!replay && !['queued', 'processing'].includes(payout.status)) ||
            ((replay || payout.razorpayPayoutId) && payout.razorpayPayoutId !== reference) ||
            payout.currency !== 'INR' || !payout.earningIds.length || payout.amount <= 0) throw mismatch;

        // Verify the entire linked set, including unexpected rows. Never use
        // an amount from the admin request or apply a partial batch.
        const rows = await SellerEarning.find({ payoutId: payout._id }).session(session)
          .select(payoutFields + ' sellerId currency status returnRefundHolds razorpayPayoutId')
          .limit(payout.earningIds.length + 1).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS).lean();
        const ids = new Set(payout.earningIds.map(String));
        const net = batchPaise(rows);
        if (rows.length !== payout.earningIds.length || net === null || net / 100 !== payout.amount ||
            rows.some(row => !ids.delete(String(row._id)) || String(row.sellerId) !== String(payout.sellerId) ||
              row.currency !== payout.currency || (row.returnRefundHolds ?? 0) !== 0 ||
              row.status !== (replay ? 'paid_out' : 'processing') ||
              (replay && row.razorpayPayoutId !== reference))) throw mismatch;
        if (replay) return { payout, replay };

        const processedAt = new Date();
        const change = await SellerEarning.updateMany(
          { _id: { $in: payout.earningIds }, payoutId: payout._id, status: 'processing' },
          { $set: { status: 'paid_out', paidOutAt: processedAt, razorpayPayoutId: reference } },
          { session }
        ).maxTimeMS(EARNINGS_QUERY_MAX_TIME_MS);
        if (change.modifiedCount !== rows.length) throw mismatch;
        payout.set({ status: 'processed', razorpayPayoutId: reference, processedAt, failureReason: '', notes });
        await payout.save({ session });
        return { payout, replay };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) {
      if (error !== mismatch) throw error;
      return res.status(409).json({ success: false, message: mismatch.message });
    }
    if (!result) return res.status(404).json({ success: false, message: 'Payout not found.' });
    const { payout, replay } = result;
    if (replay) return res.json({ success: true, payout: serializePayout(payout), reused: true });

    // Notify seller
    const io = req.app.get('io');
    if (io) io.to(`user:${payout.sellerId}`).emit('notification:payout_processed', {
      message: `₹${payout.amount.toFixed(2)} has been transferred to your account.`,
    });
    await enqueueEmailJob('seller-payout-completed', {
      userId: payout.sellerId.toString(),
      amount: payout.amount,
    });

    res.json({ success: true, payout: serializePayout(payout, { includeFailureReason: true }) });
  } catch (error) {
    return sendEarningsServerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  Internal: RazorpayX payout initiation
// ─────────────────────────────────────────────────────────────────────────────
async function initiateRazorpayXPayout({ amount, type, upiId, bankAccount, ifsc, name, sellerId, reference }) {
  const axios   = require('axios');
  const keyId   = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) throw new Error('Razorpay credentials not configured');

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const timeout = getRazorpayProviderTimeoutMs();
  const headers = {
    Authorization: `Basic ${auth}`,
    'Content-Type': 'application/json',
  };
  const client = axios.create({
    baseURL: 'https://api.razorpay.com/v1',
    headers,
    timeout,
    maxRedirects: 0,
  });
  const contactName = sanitizeRazorpayContactName(name);
  const sellerReference = buildRazorpayReference('seller', sellerId || reference);

  // RazorpayX returns the existing object when the same unique contact details are reused.
  const contactResponse = await client.post('/contacts', {
    name: contactName,
    type: 'vendor',
    reference_id: sellerReference,
    notes: {
      payout_reference: String(reference || '').slice(0, 40),
    },
  });
  const contactId = contactResponse?.data?.id;
  if (!contactId) {
    throw new Error('RazorpayX contact id not returned');
  }

  const fundAccountPayload = {
    contact_id: contactId,
    account_type: type === 'upi' ? 'vpa' : 'bank_account',
    ...(type === 'upi'
      ? { vpa: { address: upiId } }
      : { bank_account: { name: contactName, ifsc, account_number: bankAccount } }
    ),
  };
  const fundAccountResponse = await client.post('/fund_accounts', fundAccountPayload);
  const fundAccountId = fundAccountResponse?.data?.id;
  if (!fundAccountId) {
    throw new Error('RazorpayX fund account id not returned');
  }

  const payoutPayload = {
    account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER, // Platform's RazorpayX account
    fund_account_id: fundAccountId,
    amount,                // in paise
    currency: 'INR',
    mode: type === 'upi' ? 'UPI' : 'NEFT',
    purpose: 'vendor bill',
    queue_if_low_balance: true,
    reference_id: reference,
    narration: 'Lekhon Seller Payout',
  };

  const response = await client.post(
    '/payouts',
    payoutPayload,
    {
      headers: {
        'X-Payout-Idempotency': reference,
      },
    }
  );

  const transfer = response.data;
  if (!/^pout_[a-zA-Z0-9]{1,80}$/.test(transfer?.id) || transfer.reference_id !== reference ||
      transfer.fund_account_id !== fundAccountId || transfer.amount !== amount || transfer.currency !== 'INR') {
    throw Error('RazorpayX transfer needs reconciliation.');
  }
  return { id: transfer.id, fundAccountId };
}
