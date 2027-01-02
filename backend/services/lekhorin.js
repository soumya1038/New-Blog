const mongoose = require('mongoose');

// One Lekhorin = 100 indivisible test units. Never reads a payout or cash account.
const grant = 1000 * 100;
function enabled(db) {
  if (!db || db !== mongoose.connection.db || process.env.OFFER_CAMPAIGNS_ENABLED === 'true' ||
      process.env.RAZORPAYX_AUTO_PAYOUTS === 'true') return false;
  if (process.env.NODE_ENV === 'test') return process.env.LEKHORIN_TEST === '1' && require('./adPreview').isolated(db);
  return process.env.NODE_ENV === 'development' && db.databaseName === 'modern-blog' &&
    (!process.env.RENDER_EXTERNAL_HOSTNAME || process.env.RENDER_EXTERNAL_HOSTNAME === 'blog-backend-06c5.onrender.com');
}

// Lazily materialize the universal grant. Both documents have stable primary
// keys. A missing wallet with an existing journal entry cannot be recharged.
async function wallet(db, sellerId) {
  const { requireThat, managementTransaction } = require('./adCampaignSimulation');
  requireThat(enabled(db) && sellerId instanceof mongoose.mongo.ObjectId, 403, 'disabled');
  return managementTransaction(db, async (session, now) => {
    const wallets = db.collection('lekhorinWallets');
    const ledger = db.collection('adSimLedger');
    const key = 'lekhorin:welcome:' + sellerId;
    const current = await wallets.findOne({ _id: sellerId }, { session });
    if (current) {
      requireThat(current.paused === false && Number.isSafeInteger(current.availablePaise) &&
        current.availablePaise >= 0 && current.availablePaise <= grant &&
        await ledger.findOne({ _id: key, sellerId, delta: grant, kind: 'credit' }, { session }),
      409, 'wallet_review');
      return current.availablePaise;
    }
    await ledger.insertOne({ _id: key, sellerId, kind: 'credit', delta: grant, createdAt: now, unit: 'Lekhorin' }, { session });
    await wallets.insertOne({ _id: sellerId, availablePaise: grant, paused: false, createdAt: now }, { session });
    return grant;
  });
}

module.exports = { enabled, wallet, grant };
