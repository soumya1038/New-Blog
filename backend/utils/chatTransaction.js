const mongoose = require('mongoose');

const TRANSACTION_RETRY_LIMIT = Math.max(1, Number(process.env.CHAT_TRANSACTION_RETRY_LIMIT) || 3);
const syncTransactionOptions = Object.freeze({
  readConcern: { level: 'snapshot' },
  readPreference: 'primary',
  writeConcern: { w: 'majority' },
});

const majorityTransactionOptions = options => ({
  ...options,
  writeConcern: {
    ...(options?.writeConcern ?? mongoose.connection.getClient()?.writeConcern),
    w: 'majority',
  },
});

const runTransactionWithRetry = async (work, options) => {
  for (let attempt = 1; ; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(() => work(session), majorityTransactionOptions(options));
    } catch (error) {
      const retryable = error?.code === 11000 || error?.hasErrorLabel?.('TransientTransactionError');
      if (!retryable || attempt >= TRANSACTION_RETRY_LIMIT) throw error;
    } finally {
      await session.endSession();
    }
  }
};

module.exports = { runTransactionWithRetry, syncTransactionOptions, majorityTransactionOptions };
