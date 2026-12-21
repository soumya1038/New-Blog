const mongoose = require('mongoose');
const { Report } = require('../models/OfferReconciliation');
const Notification = require('../models/Notification');
const User = require('../models/User');

const pending = { open: true, alertedAt: null };
const batchSize = 100;

// Open reports are the durable work list. Deliver a generic inbox digest
// without copying case IDs, customer data or money into notifications.
async function deliverBatch(session) {
  if (!session?.inTransaction()) throw Error('Alert delivery requires a transaction');
  const rows = await Report.find(pending).select('_id').sort({ _id: 1 }).limit(batchSize)
    .session(session).lean().maxTimeMS(3000);
  if (!rows.length) return { cases: 0, recipients: 0 };
  const admins = await User.find({ role: 'admin', isActive: true, isGuest: { $ne: true },
    $or: [{ suspendedUntil: null }, { suspendedUntil: { $lte: new Date() } }] })
    .select('_id').session(session).lean().maxTimeMS(3000);
  if (!admins.length) return { cases: rows.length, recipients: 0 };

  const message = 'Financial review required. Open Financial review in the admin dashboard.';
  await Notification.insertMany(admins.map(({ _id }) => ({
    recipient: _id, sender: _id, type: 'moderation', moderationPath: '/admin', message,
  })), { session, ordered: true });
  const result = await Report.updateMany({ ...pending, _id: { $in: rows.map(row => row._id) } },
    { $set: { alertedAt: new Date() } }, { session, maxTimeMS: 3000 });
  if (result.modifiedCount !== rows.length) throw Error('Incomplete alert batch');
  return { cases: rows.length, recipients: admins.length };
}

async function deliverAlerts() {
  // Avoid an idle transaction when no report needs attention.
  if (!await Report.exists(pending).maxTimeMS(3000)) return { cases: 0, recipients: 0 };
  return mongoose.connection.transaction(deliverBatch, {
    readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
  });
}

module.exports = { deliverAlerts, deliverBatch };
