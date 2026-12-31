// Read-only development preflight. Never import server.js or start a worker here.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const mongoose = require('mongoose');
const { readCheckpoints, coverage } = require('../jobs/operationsMonitor');

async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: 'error', cache: 'no-store' });
    return { status: response.status, data: await response.json() };
  } catch { return { status: 0 }; }
}

function assess(api, operations, storage, redisConfigured) {
  const checks = operations.data?.checks;
  const failed = [];
  if (!redisConfigured) failed.push('redis-not-configured');
  if (api.status !== 200 || api.data?.service !== 'lekhon-backend' || api.data?.status !== 'ready') failed.push('api');
  if (api.status && api.data?.checks?.fulfillment !== 'ready') failed.push('fulfillment-monitor');
  if (operations.status !== 200 || operations.data?.status !== 'ready') failed.push('operations');
  for (const key of ['orderScheduler', 'orderCompletion', 'reconciliation', 'messageRetention', 'searchIndexes']) {
    if (operations.status && checks?.[key] !== 'ready') failed.push(key);
  }
  if (storage.orderCompletion !== 'ready') failed.push('database-completion');
  if (storage.reconciliation !== 'ready') failed.push('database-reconciliation');
  if (storage.openReviews) failed.push('financial-review');
  if (storage.overdueEvents) failed.push('overdue-events');
  return { ready: !failed.length, failed, apiStatus: api.status, operationsStatus: operations.status };
}

async function inspect(db) {
  const checkpoints = await readCheckpoints();
  const now = Date.now();
  const options = { maxTimeMS: 3500, limit: 100, readConcern: { level: 'majority' } };
  const openReviews = await db.collection('offerreconciliations').countDocuments({ open: true }, options);
  const overdueEvents = await db.collection('financialevents').countDocuments({
    lane: { $in: ['provider', 'fulfillment'] }, dueAt: { $lte: new Date(now - 30000) },
  }, options);
  return { ...coverage(checkpoints, now), openReviews, overdueEvents,
    coveredThrough: checkpoints.completion?.coveredThrough?.toISOString() || null,
    oldestReconciliation: checkpoints.oldest ? new Date(checkpoints.oldest).toISOString() : null };
}

async function main() {
  if (process.argv[2] !== '--check-development' || process.env.NODE_ENV === 'production') {
    throw Error('Expected --check-development');
  }
  const env = require('dotenv').parse(readFileSync(resolve(__dirname, '../.env')));
  if (env.NODE_ENV !== 'development' || new URL(env.MONGODB_URI).pathname !== '/modern-blog' ||
      env.OFFER_CAMPAIGNS_ENABLED === 'true' || env.RAZORPAYX_AUTO_PAYOUTS === 'true') {
    throw Error('Expected development configuration with billing and automatic payouts off');
  }
  const port = Number(env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const url = 'http://127.0.0.1:' + port;
  const [api, operations] = await Promise.all([probe(url + '/ready'), probe(url + '/ready/operations')]);
  // Disable schema writes before loading the application models.
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  try {
    await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false,
      maxPoolSize: 1, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 5000,
      waitQueueTimeoutMS: 5000, socketTimeoutMS: 6500 });
    const storage = await inspect(mongoose.connection.db);
    const result = assess(api, operations, storage, Boolean(env.REDIS_URL));
    console.log('Development operations only. Counts capped at 100.', { ...result, storage });
    if (!result.ready) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}

module.exports = { assess, inspect };
if (require.main === module) main().catch(error => {
  console.error('Development readiness unavailable. Check target, flags and reader access.', error.name);
  process.exitCode = 1;
});
