const { deliveryQueueStateFilters } = require('./chatOutboxState');

const configuredAttempts = Number(process.env.CHAT_PUSH_MAX_ATTEMPTS);
const maxAttempts = Number.isSafeInteger(configuredAttempts) && configuredAttempts > 0 ? configuredAttempts : 8;
const lockMs = Math.max(5000, Number(process.env.CHAT_PUSH_LOCK_MS) || 60000);

const pushQueueStateFilters = now => deliveryQueueStateFilters(now, maxAttempts, lockMs);

module.exports = { maxAttempts, lockMs, pushQueueStateFilters };
