const IdempotencyKey = require('../models/IdempotencyKey');
const { randomUUID } = require('node:crypto');

const DEFAULT_LOCK_MS = 10 * 60 * 1000;

const isDuplicateKeyError = (error) => {
  return error?.code === 11000 || error?.code === 11001;
};

const errorToMessage = (error) => {
  if (!error) return 'Unknown error';
  return error.message || String(error);
};

const runOnce = async ({
  key,
  scope,
  resourceType = '',
  resourceId = '',
  lockMs = DEFAULT_LOCK_MS,
  retentionMs = 0,
  returnRecord = true,
  handler
}) => {
  if (!key) throw new Error('Idempotency key is required.');
  if (!scope) throw new Error('Idempotency scope is required.');
  if (typeof handler !== 'function') throw new Error('Idempotency handler is required.');

  const now = new Date();
  const leaseId = randomUUID();
  const lockedUntil = new Date(now.getTime() + lockMs);
  const expiresAt = Number(retentionMs) > 0 ? new Date(now.getTime() + Number(retentionMs)) : null;
  let marker = null;

  try {
    const fields = { key, scope, resourceType, resourceId, status: 'processing', leaseId, lockedUntil, expiresAt };
    if (returnRecord) {
      marker = await IdempotencyKey.create(fields);
    } else {
      // Only normalized capture and fulfillment operations skip hydration.
      // Keep the unique key, TTL, timestamps and lease fence identical.
      const capture = scope === 'razorpay-webhook-payment' && /^pay_[A-Za-z0-9_]{1,90}$/.test(resourceId) &&
        key === 'razorpay:v2:payment-captured:' + resourceId;
      const fulfillment = scope === 'marketplace-order-fulfillment' && /^[a-f0-9]{24}$/.test(resourceId) &&
        resourceType === 'Order' && key === 'order:' + resourceId + ':fulfillment';
      if (typeof resourceId !== 'string' || !(capture || fulfillment)) throw Error('Invalid operation.');
      marker = { ...fields, createdAt: now, updatedAt: now };
      const inserted = await IdempotencyKey.collection.insertOne(marker, { writeConcern: { w: 'majority' } });
      marker._id = inserted.insertedId;
    }
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;

    const existing = await IdempotencyKey.findOne({ key });
    if (existing?.status === 'completed') {
      return {
        skipped: true,
        alreadyCompleted: true,
        response: existing.response,
        record: existing
      };
    }

    const lockExpired = !existing?.lockedUntil || existing.lockedUntil <= now;
    if (existing?.status === 'processing' && !lockExpired) {
      return {
        skipped: true,
        inProgress: true,
        record: existing
      };
    }

    marker = await IdempotencyKey.findOneAndUpdate(
      {
        key,
        $or: [
          { status: 'failed' },
          { status: 'processing', lockedUntil: null },
          { status: 'processing', lockedUntil: { $lte: now } }
        ]
      },
      {
        $set: {
          scope,
          resourceType,
          resourceId,
          status: 'processing',
          leaseId,
          lockedUntil,
          error: '',
          expiresAt
        },
        $unset: { failedAt: '' }
      },
      { returnDocument: 'after' }
    );

    if (!marker) {
      return {
        skipped: true,
        inProgress: true,
        record: await IdempotencyKey.findOne({ key })
      };
    }
  }

  // A paused worker can resume after another instance reclaimed its lease.
  // It must never overwrite the new owner's result, including on failure.
  const owned = { _id: marker._id, status: 'processing', leaseId };
  try {
    const response = await handler(marker);
    const update = { $set: {
      status: 'completed', response: response || {}, completedAt: new Date(),
      lockedUntil: null, error: '', expiresAt
    } };
    if (!returnRecord) {
      update.$set.updatedAt = update.$set.completedAt;
      const result = await IdempotencyKey.collection.updateOne(owned, update, { writeConcern: { w: 'majority' } });
      if (!result.matchedCount) throw new Error('Operation lease changed. Retry the same request.');
      return { skipped: false, completed: true, response };
    }
    const completedRecord = await IdempotencyKey.findOneAndUpdate(owned, update, { returnDocument: 'after' });

    if (!completedRecord) throw new Error('Operation lease changed. Retry the same request.');
    return {
      skipped: false,
      completed: true,
      response,
      record: completedRecord
    };
  } catch (error) {
    await IdempotencyKey.updateOne(owned, {
      $set: {
        status: 'failed',
        error: errorToMessage(error),
        failedAt: new Date(),
        lockedUntil: null,
        expiresAt
      }
    });
    throw error;
  }
};

// Database-only operations must commit the result and the marker together.
// A transaction retry must never make an external call.
async function runDatabaseOnce({ key, scope, resourceType, resourceId, handler }) {
  async function apply(session) {
    const fields = { scope, resourceType, resourceId, status: 'completed',
      completedAt: new Date(), lockedUntil: null, error: '' };
    // The common first attempt needs one marker round trip. Read the old
    // state on collision without rewriting a completed operation.
    const marker = await IdempotencyKey.findOneAndUpdate({ key },
      { $setOnInsert: { ...fields, key, createdAt: fields.completedAt, updatedAt: fields.completedAt } },
      { session, upsert: true, returnDocument: 'before', timestamps: false }).lean();
    if (marker?.status === 'completed') return;
    if (marker?.status === 'processing' && marker.lockedUntil > new Date()) {
      throw Error('Prior operation is still in progress.');
    }
    if (marker) await IdempotencyKey.updateOne({ _id: marker._id }, { $set: fields }, { session });
    await handler(session);
  }
  try {
    await IdempotencyKey.db.transaction(apply, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } catch (error) {
    if (!isDuplicateKeyError(error) || !await IdempotencyKey.exists({ key, status: 'completed' })) throw error;
  }
}

module.exports = {
  runOnce, runDatabaseOnce
};
