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

const { verifyFulfillmentIndexes } = require('../utils/mongoStartup');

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
