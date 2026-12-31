const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const SupportRequest = require('../models/SupportRequest');
const { sendSafeServerError } = require('../utils/safeErrorLog');

const timeout = 5000;
const referenceFor = (orderId, userId) =>
  'ORD-' + createHash('sha256').update(orderId + ':' + userId).digest('hex').slice(0, 24);

// One bounded lookup by unique references. Never include anyone else's
// status or turn a support outage into an order-history outage.
async function withSupportStatus(rows, userId, orderRole) {
  if (!rows.length) return rows;
  try {
    const references = rows.map(row => referenceFor(row._id, userId));
    const matches = await SupportRequest.find({ referenceNumber: { $in: references }, userId, orderRole })
      .select('orderId status').maxTimeMS(1000).lean();
    const byOrder = new Map(matches.map(row => [String(row.orderId), row.status]));
    return rows.map(row => ({ ...row, supportStatus: byOrder.get(String(row._id)) }));
  } catch {
    console.warn('[order-support] Conversation status unavailable');
    return rows;
  }
}
const maxMessages = 60;
const message = value => typeof value === 'string' && value.length <= 1500 &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ? value.trim() : '';
const conflict = res => res.status(409).json({ message: 'The conversation changed. Refresh before replying.' });
const thread = row => row && ({
  referenceNumber: row.referenceNumber, status: row.status, description: row.description,
  revision: row.__v, messages: row.messages || [], role: row.orderRole,
});
const respond = (res, row) => res.json({ success: true, thread: thread(row) });

async function orderConversation(req, res) {
  const { orderId } = req.params;
  const userId = req.user._id;
  const missing = () => res.status(404).json({ message: 'Order not found.' });
  if (!mongoose.isObjectIdOrHexString(orderId) || req.user.isGuest) return missing();
  try {
    const order = await Order.findOne({ _id: orderId, $or: [
      { buyerId: userId, buyerHiddenAt: null },
      ...(req.user.isSeller ? [{ 'items.sellerId': userId }] : []),
    ] }).select('buyerId orderNumber').lean().maxTimeMS(timeout);
    if (!order) return missing();
    const orderRole = String(order.buyerId) === String(userId) ? 'buyer' : 'seller';
    // Reuse the unique ticket index. The reference alone never grants access.
    const referenceNumber = referenceFor(order._id, userId);
    const scope = { referenceNumber, orderId: order._id, userId, orderRole };
    const read = () => SupportRequest.findOne(scope).select('referenceNumber status description messages orderRole __v')
      .lean().maxTimeMS(timeout);
    if (req.method === 'GET') return respond(res, await read());

    const text = message(req.body?.message);
    const revision = req.body?.revision;
    if (!Number.isSafeInteger(revision) || revision < -1 || text.length < (revision === -1 ? 20 : 1)) {
      return res.status(400).json({ message: 'Describe the issue in 20 to 1,500 characters. Replies may be shorter.' });
    }
    if (revision === -1) {
      if (!req.user.email) return res.status(400).json({ message: 'Add your contact email before opening a case.' });
      try {
        const row = await SupportRequest.create({
          ...scope, type: 'support', category: 'Order support', email: req.user.email, username: req.user.username,
          subject: 'Order help for ' + orderRole + ' - ' + order.orderNumber,
          reference: order.orderNumber, sourcePath: '/order/' + order._id, description: text,
        });
        return respond(res, row);
      } catch (error) {
        if (error.code !== 11000) throw error;
        const existing = await read();
        return existing?.description === text ? respond(res, existing) : conflict(res);
      }
    }
    const row = await SupportRequest.findOneAndUpdate({
      ...scope, __v: revision, status: { $ne: 'closed' }, ['messages.' + (maxMessages - 2)]: { $exists: false },
    }, {
      $push: { messages: { from: 'requester', text } }, $inc: { __v: 1 },
      $set: { status: 'open', resolvedAt: null },
    }, { returnDocument: 'after', runValidators: true, writeConcern: { w: 'majority' } }).maxTimeMS(timeout);
    if (row) return respond(res, row);
    const current = await read();
    const last = current?.messages?.at(-1);
    if (current?.__v === revision + 1 && last?.from === 'requester' && last.text === text) return respond(res, current);
    if (current?.messages.length >= maxMessages - 1) return res.status(409).json({ message: 'Contact Customer Care with your case reference to continue.' });
    return conflict(res);
  } catch (error) {
    return sendSafeServerError(res, '[order-support] request failed', error, 'Unable to load order support.');
  }
}

module.exports = { withSupportStatus, orderConversation, thread, message, conflict, maxMessages };
