const readInteger = (value, fallback, minimum) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.max(parsed, minimum) : fallback;
};

const deliveryQueueStateFilters = (now, maxAttempts, lockMs) => {
  const staleLock = new Date(now.getTime() - lockMs);
  const expiredClaim = {
    status: 'processing',
    $or: [{ lockedAt: null }, { lockedAt: { $lte: staleLock } }],
  };
  const atLimit = { $gte: maxAttempts };

  return {
    ready: {
      attempts: { $lt: maxAttempts },
      $or: [
        { status: { $in: ['pending', 'failed'] }, nextAttemptAt: { $lte: now } },
        expiredClaim,
      ],
    },
    processing: { status: 'processing', lockedAt: { $gt: staleLock } },
    exhausted: {
      attempts: atLimit,
      $or: [{ status: { $in: ['pending', 'failed'] } }, expiredClaim],
    },
    expiredFinalClaim: { ...expiredClaim, attempts: atLimit },
  };
};

const outboxStateFilters = (now = new Date()) => deliveryQueueStateFilters(
  now,
  readInteger(process.env.CHAT_OUTBOX_MAX_ATTEMPTS, 10, 1),
  readInteger(process.env.CHAT_OUTBOX_LOCK_MS, 60000, 5000)
);

module.exports = { deliveryQueueStateFilters, outboxStateFilters };
