if (require.main === module) require('dotenv').config();
const mongoose = require('mongoose');
const { initializeBackgroundQueues, shutdownBackgroundQueues, getBackgroundQueueStatus } = require('./queueService');
const recovery = require('./financialRecovery');
const { initSentry } = require('../utils/sentry');
const { assertValidEnvironment } = require('../utils/envValidation');
const { logError } = require('../utils/safeErrorLog');

assertValidEnvironment({ profile: 'worker' });

initSentry();

let shuttingDown = false;

// The schema owner provisions these keys before the first worker starts.
// Do not race migrations or consume work with missing uniqueness guarantees.
async function verifyFulfillmentIndexes() {
  for (const [model, key] of [
    [require('../models/IdempotencyKey'), { key: 1 }],
    [require('../models/Shipment'), { orderId: 1, sellerId: 1, provider: 1 }],
    [require('../models/SellerEarning'), { orderId: 1, sellerId: 1 }],
  ]) {
    const indexes = await model.collection.indexes({ maxTimeMS: 10000 });
    const matches = indexes.some(index => index.unique && !index.sparse && !index.partialFilterExpression &&
      JSON.stringify(index.key) === JSON.stringify(key));
    if (!matches) throw Error('Missing required unique index for ' + model.modelName);
  }
}

const gracefulShutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[queue-worker] Received ${signal}. Shutting down...`);

  try {
    await recovery.stop();
    await shutdownBackgroundQueues();
    await mongoose.connection.close();
    process.exit(0);
  } catch (error) {
    logError('[queue-worker] Shutdown failed:', error);
    process.exit(1);
  }
};

const startWorker = async ({ monitorCommands = false } = {}) => {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is required for queue worker.');
    }

    await mongoose.connect(process.env.MONGODB_URI, {
      monitorCommands,
      autoIndex: false,
      autoCreate: false,
      maxPoolSize: Number(process.env.QUEUE_WORKER_MONGODB_MAX_POOL_SIZE) || 20,
      waitQueueTimeoutMS: Number(process.env.MONGODB_WAIT_QUEUE_TIMEOUT_MS) || 10000,
      serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS) || 10000,
      socketTimeoutMS: Number(process.env.MONGODB_SOCKET_TIMEOUT_MS) || 45000,
    });
    console.log('[queue-worker] MongoDB connected.');
    await verifyFulfillmentIndexes();
    // Resolve the fulfillment handler and its models before taking jobs.
    require('../services/marketplaceFulfillmentService');

    await initializeBackgroundQueues({ startWorkers: true });
    const status = getBackgroundQueueStatus();
    if (!status.ready || !status.workersStarted) throw Error('Queue worker requires a connected Redis server.');
    recovery.start('worker');
    require('./financialMonitor').start('worker');
    console.log('[queue-worker] Queue worker is running.');
  } catch (error) {
    logError('[queue-worker] Failed to start:', error);
    process.exit(1);
  }
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

if (require.main === module) startWorker();
module.exports = { startWorker, gracefulShutdown, verifyFulfillmentIndexes };
