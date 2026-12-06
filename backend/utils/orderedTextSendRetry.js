const mongoose = require('mongoose');
const { MongoError, MongoNetworkError, MongoServerSelectionError } = mongoose.mongo;

const orderedTextSendRetry = error => {
  if (error instanceof MongoNetworkError || error instanceof MongoServerSelectionError
    || (error instanceof MongoError && error.hasErrorLabel('UnknownTransactionCommitResult'))
    || (error instanceof mongoose.Error && /\bbuffering timed out after \d+ms$/.test(error.message))) {
    return {
      code: 'CHAT_SEND_RETRY_REQUIRED',
      message: 'Send could not be confirmed. Retry the same message.',
    };
  }
  return null;
};

module.exports = { orderedTextSendRetry };
