const Message = require('../models/Message');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const { parsePositiveInt } = require('../utils/cacheStore');
const { deleteCloudinaryPublicIdAcrossResourceTypes } = require('../utils/cloudinaryCleanup');

const cleanupLockMs = parsePositiveInt(process.env.MESSAGE_CLEANUP_LOCK_MS, 2 * 60 * 60 * 1000);
const maxTimeMs = parsePositiveInt(process.env.MESSAGE_CLEANUP_QUERY_MAX_TIME_MS, 10000);

const pendingTombstoneMedia = {
  // Channel post moderation may need the original attachment for an appeal.
  channel: null,
  deletedForEveryone: true,
  $or: [
    { cloudinaryPublicId: { $type: 'string', $ne: '' } },
    { mediaAsset: { $type: 'objectId' } },
  ],
};

const deleteRetentionMediaAsset = async (asset, messageId) => {
  if (!asset) return;
  if (!asset.message || String(asset.message) !== String(messageId)) {
    throw new Error('Media cleanup reference does not belong to the message');
  }
  if (asset.storageProvider !== 'cloudinary') {
    throw new Error('Unsupported message retention storage provider');
  }
  await deleteCloudinaryPublicIdAcrossResourceTypes(asset.storageKey, { requireConfirmation: true });
};

const availableCleanupLease = (staleLockCutoff) => ({
  $or: [{ cleanupStartedAt: null }, { cleanupStartedAt: { $lte: staleLockCutoff } }],
});

const tombstoneMediaDue = (now = new Date()) => ({
  $and: [pendingTombstoneMedia, availableCleanupLease(new Date(now.getTime() - cleanupLockMs))],
});

const cleanupTombstoneMedia = async (messageId) => {
  const claimTime = new Date();
  const claimed = await Message.findOneAndUpdate(
    { _id: messageId, ...tombstoneMediaDue(claimTime) },
    { $set: { cleanupStartedAt: claimTime } },
    { returnDocument: 'after' }
  ).select('_id cloudinaryPublicId mediaAsset').maxTimeMS(maxTimeMs).lean();
  if (!claimed) return;

  const claim = { _id: messageId, deletedForEveryone: true, cleanupStartedAt: claimTime };
  try {
    if (claimed.cloudinaryPublicId) {
      await deleteCloudinaryPublicIdAcrossResourceTypes(claimed.cloudinaryPublicId, { requireConfirmation: true });
    }
    if (claimed.mediaAsset) {
      const asset = await ChatMediaAsset.findById(claimed.mediaAsset)
        .select('_id storageKey storageProvider message').maxTimeMS(maxTimeMs).lean();
      await deleteRetentionMediaAsset(asset, messageId);
      if (asset) {
        const removed = await ChatMediaAsset.deleteOne({ _id: asset._id, message: messageId, storageKey: asset.storageKey })
          .maxTimeMS(maxTimeMs);
        if (removed.deletedCount !== 1) throw new Error('Tombstone media asset changed during cleanup');
      }
    }
    await Message.updateOne(claim, { $set: { cloudinaryPublicId: null, mediaAsset: null, cleanupStartedAt: null } })
      .maxTimeMS(maxTimeMs);
  } catch (error) {
    await Message.updateOne(claim, { $set: { cleanupStartedAt: null } }).maxTimeMS(maxTimeMs).catch(() => {});
    throw error;
  }
};

module.exports = { pendingTombstoneMedia, availableCleanupLease, tombstoneMediaDue, cleanupTombstoneMedia, deleteRetentionMediaAsset };
