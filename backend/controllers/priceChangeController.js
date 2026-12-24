const mongoose = require('mongoose');
const Product = require('../models/Product');
const PriceChangeRequest = require('../models/PriceChangeRequest');
const { logError } = require('../utils/safeErrorLog');

const sendPriceChangeServerError = (res, error) => {
  logError('[priceChangeController] request failed:', error);
  return res.status(500).json({ success: false, message: 'Unable to process price change request' });
};

const PRICE_CHANGE_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.PRICE_CHANGE_QUERY_MAX_TIME_MS) || 5000);
const PRICE_CHANGE_STATUSES = new Set(['pending', 'approved', 'rejected', 'cancelled', 'expired']);

const { exactAmount: toMoney } = require('../utils/sellerAmount');

const boundedLimit = (value, fallback, max) => Math.min(max, Math.max(1, Math.trunc(Number(value)) || fallback));

const parseStatusFilter = (value, fallback) => {
  const status = String(value || fallback || 'all').trim().toLowerCase();
  if (status === 'all') return { status };
  if (!PRICE_CHANGE_STATUSES.has(status)) {
    return { error: 'Invalid price-change status filter.' };
  }
  return { status };
};

const formatRequest = async (request, { includeSellerEmail = false } = {}) => {
  if (!request) return request;
  return request.populate([
    { path: 'sellerId', select: includeSellerEmail ? 'name username email' : 'name username', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } },
    { path: 'productId', select: 'title slug thumbnail price status', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } },
    { path: 'reviewedBy', select: 'name username', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } },
  ]);
};

exports.getPublicPriceHistory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    const product = await Product.findOne({ _id: id, type: 'physical', status: 'active' })
      .select('sellerId currency variantListings.id').maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS).lean();
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - 90 * 24 * 60 * 60 * 1000);
    const currency = product.currency || 'INR';
    const records = product.variantListings?.length ? [] : await PriceChangeRequest.find({
      productId: product._id,
      sellerId: product.sellerId,
      status: 'approved',
      currency,
      appliedAt: { $gte: windowStart, $lte: windowEnd },
    }).select('appliedAt oldPrice requestedPrice')
      .sort({ appliedAt: -1, _id: -1 }).limit(61).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS).lean();

    const changes = records.slice(0, 60).reverse()
      .filter(record => Number.isFinite(record.oldPrice) && Number.isFinite(record.requestedPrice))
      .map(record => ({ recordedAt: record.appliedAt, previousPrice: record.oldPrice, price: record.requestedPrice }));
    return res.json({ success: true, currency, windowStart, windowEnd, changes, truncated: records.length > 60 });
  } catch (error) {
    return sendPriceChangeServerError(res, error);
  }
};

exports.createPriceChangeRequest = async (req, res) => {
  try {
    const { productId, requestedPrice, reason } = req.body;
    const nextPrice = toMoney(requestedPrice);
    const cleanReason = String(reason || '').trim();

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: 'Valid product is required.' });
    }

    if (!Number.isFinite(nextPrice) || nextPrice < 0) {
      return res.status(400).json({ success: false, message: 'Valid requested price is required.' });
    }

    if (!cleanReason) {
      return res.status(400).json({ success: false, message: 'Reason is required.' });
    }
    if (cleanReason.length > 1000) {
      return res.status(400).json({ success: false, message: 'Reason must be 1000 characters or less.' });
    }

    const product = await Product.findOne({ _id: productId, sellerId: req.user._id })
      .maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
    if (!product || product.status !== 'active') {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (product.qcManaged) return res.status(409).json({success:false,message:'Submit price changes through product verification.'});
    const currentPrice = toMoney(product.price);
    if (!Number.isFinite(currentPrice) || nextPrice <= currentPrice) {
      return res.status(400).json({
        success: false,
        message: 'Only price increases need approval. You can lower or keep the price from edit product.',
      });
    }

    await PriceChangeRequest.updateMany(
      {
        sellerId: req.user._id,
        productId: product._id,
        status: 'pending',
        expiresAt: { $lte: new Date() },
      },
      { $set: { status: 'expired' } }
    ).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);

    const existing = await PriceChangeRequest.findOne({
      sellerId: req.user._id,
      productId: product._id,
      status: 'pending',
    }).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);

    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'A pending price-change token already exists for this product.',
        request: await formatRequest(existing),
      });
    }

    const request = await PriceChangeRequest.create({
      sellerId: req.user._id,
      productId: product._id,
      oldPrice: currentPrice,
      requestedPrice: nextPrice,
      currency: product.currency || 'INR',
      reason: cleanReason,
      snapshot: {
        productTitle: product.title,
        productSlug: product.slug,
        thumbnail: product.thumbnail,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Price-change token submitted for admin approval.',
      request: await formatRequest(request),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A pending price-change token already exists for this product.',
      });
    }
    return sendPriceChangeServerError(res, error);
  }
};

exports.getSellerPriceChangeRequests = async (req, res) => {
  try {
    const { status = 'all', limit = 50 } = req.query;
    const statusFilter = parseStatusFilter(status, 'all');
    if (statusFilter.error) {
      return res.status(400).json({ success: false, message: statusFilter.error });
    }
    const page = boundedLimit(req.query.page, 1, 1000);
    const size = boundedLimit(limit, 50, 100);
    const now = new Date();
    const query = { sellerId: req.user._id };
    if (statusFilter.status === 'expired') {
      query.$or = [{ status: 'expired' }, { status: 'pending', expiresAt: { $lte: now } }];
    } else if (statusFilter.status !== 'all') {
      query.status = statusFilter.status;
      if (query.status === 'pending') query.expiresAt = { $gt: now };
    }

    const requests = await PriceChangeRequest.find(query)
      .populate({ path: 'productId', select: 'title slug thumbnail price status', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } })
      .populate({ path: 'reviewedBy', select: 'name username', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * size).limit(size + 1).lean()
      .maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);

    for (const row of requests) {
      if (row.status === 'pending' && row.expiresAt <= now) row.status = 'expired';
    }
    res.json({ success: true, requests: requests.slice(0, size),
      pagination: { page, limit: size, hasMore: requests.length > size && page < 1000 } });
  } catch (error) {
    return sendPriceChangeServerError(res, error);
  }
};

exports.cancelSellerPriceChangeRequest = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid request id.' });
    }
    const request = await PriceChangeRequest.findOneAndUpdate(
      {
        _id: req.params.id,
        sellerId: req.user._id,
        status: 'pending', expiresAt: { $gt: new Date() },
      },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after', runValidators: true }
    ).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);

    if (!request) {
      return res.status(404).json({ success: false, message: 'Pending request not found.' });
    }

    res.json({
      success: true,
      message: 'Price-change token cancelled.',
      request: await formatRequest(request),
    });
  } catch (error) {
    return sendPriceChangeServerError(res, error);
  }
};

exports.getAdminPriceChangeRequests = async (req, res) => {
  try {
    const { status = 'pending', limit = 100 } = req.query;
    const statusFilter = parseStatusFilter(status, 'pending');
    if (statusFilter.error) {
      return res.status(400).json({ success: false, message: statusFilter.error });
    }
    const query = {};
    if (statusFilter.status !== 'all') query.status = statusFilter.status;

    const requests = await PriceChangeRequest.find(query)
      .populate({ path: 'sellerId', select: 'name username email', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } })
      .populate({ path: 'productId', select: 'title slug thumbnail price status', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } })
      .populate({ path: 'reviewedBy', select: 'name username', options: { maxTimeMS: PRICE_CHANGE_QUERY_MAX_TIME_MS } })
      .sort({ status: 1, createdAt: -1 })
      .limit(boundedLimit(limit, 100, 200))
      .maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);

    res.json({ success: true, requests });
  } catch (error) {
    return sendPriceChangeServerError(res, error);
  }
};

exports.approvePriceChangeRequest = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid request id.' });
    }
    const result = await mongoose.connection.transaction(async session => {
      const pending = { _id: req.params.id, status: 'pending' };
      const request = await PriceChangeRequest.findOne(pending).session(session)
        .maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
      if (!request) return { status: 404, message: 'Pending request not found.' };
      const now = new Date();
      if (!request.expiresAt || request.expiresAt <= now) {
        await PriceChangeRequest.updateOne(pending, { $set: {
          status: 'expired', reviewedBy: req.user._id, reviewedAt: now,
          adminNote: 'Request expired before review.',
        } }, { session }).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
        return { status: 409, message: 'This price-change token has expired.' };
      }
      if (!(toMoney(request.requestedPrice) > toMoney(request.oldPrice))) {
        return { status: 409, message: 'Invalid price increase. Create a new request.' };
      }
      const product = await Product.findOneAndUpdate({
        _id: request.productId, sellerId: request.sellerId, status: 'active',
        qcManaged: { $ne: true }, price: request.oldPrice, currency: request.currency,
      }, { $set: { price: request.requestedPrice, isFree: false } },
      { session, returnDocument: 'after', runValidators: true }).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
      if (!product) return { status: 409, message: 'Listing changed. Review it and create a new request.' };

      const appliedAt = new Date();
      const approved = await PriceChangeRequest.findOneAndUpdate(
        { ...pending, expiresAt: { $gt: appliedAt } },
        { $set: { status: 'approved', reviewedBy: req.user._id, reviewedAt: appliedAt, appliedAt,
          adminNote: String(req.body?.adminNote || '').trim().slice(0, 1000) } },
        { session, returnDocument: 'after', runValidators: true }
      ).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
      // Returning a conflict here would commit the price without its approval.
      if (!approved) throw Object.assign(Error('Price request changed.'), { approvalConflict: true });
      return { product, approved };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 });
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    res.json({ success: true, message: 'Price change approved and applied.',
      request: await formatRequest(result.approved, { includeSellerEmail: true }), product: result.product });
  } catch (error) {
    if (error.approvalConflict) return res.status(409).json({ success: false, message: 'Price request changed or expired.' });
    return sendPriceChangeServerError(res, error);
  }
};

exports.rejectPriceChangeRequest = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid request id.' });
    }
    const request = await PriceChangeRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      {
        $set: {
          status: 'rejected',
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          adminNote: String(req.body.adminNote || '').trim().slice(0, 1000),
        },
      },
      { returnDocument: 'after', runValidators: true }
    ).maxTimeMS(PRICE_CHANGE_QUERY_MAX_TIME_MS);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Pending request not found.' });
    }

    res.json({
      success: true,
      message: 'Price change rejected.',
      request: await formatRequest(request, { includeSellerEmail: true }),
    });
  } catch (error) {
    return sendPriceChangeServerError(res, error);
  }
};
