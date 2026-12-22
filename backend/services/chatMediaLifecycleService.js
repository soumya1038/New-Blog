const ChatMediaAsset = require('../models/ChatMediaAsset');
const cloudinary = require('../utils/cloudinary');

const derivativeKinds = new Set(['image', 'gif', 'sticker', 'video', 'video_note', 'audio', 'voice']);
const cleanupClaimMs = Math.max(60000, Number(process.env.CHAT_MEDIA_CLEANUP_CLAIM_MS) || 15 * 60 * 1000);
const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const majority = { writeConcern: { w: 'majority' } };
const ownerCancellation = 'OWNER_CANCELLED';

const claimMediaDeletion = (filter, now, { cancelledByOwner = false } = {}) => ChatMediaAsset.findOneAndUpdate(
  { $and: [filter, { message: null, $or: [
    { 'cleanup.claimedAt': null },
    { 'cleanup.claimedAt': { $lte: new Date(now.getTime() - cleanupClaimMs) } },
  ] }] },
  { $set: {
    status: 'deleting', 'cleanup.claimedAt': now,
    ...(cancelledByOwner ? { failureCode: ownerCancellation } : {}),
  }, $inc: { 'cleanup.attempts': 1 } },
  { returnDocument: 'after', sort: { updatedAt: 1, _id: 1 }, ...majority },
).select('+storageKey +providerMetadata.resourceType +providerMetadata.deliveryType +cleanup.claimedAt +failureCode').maxTimeMS(maxTimeMs);

const deleteClaimedMedia = async asset => {
  const claim = { _id: asset._id, status: 'deleting', message: null, 'cleanup.claimedAt': asset.cleanup.claimedAt };
  try {
    if (asset.storageProvider !== 'cloudinary') throw Object.assign(new Error('Unsupported media storage provider'), { code: 'UNSUPPORTED_STORAGE_PROVIDER' });
    const result = await cloudinary.uploader.destroy(asset.storageKey, {
      resource_type: asset.providerMetadata?.resourceType || 'raw',
      type: asset.providerMetadata?.deliveryType || 'authenticated',
      invalidate: true,
    });
    if (!['ok', 'not found'].includes(result?.result)) throw Object.assign(new Error('Provider did not confirm media deletion'), { code: 'MEDIA_DELETION_UNCONFIRMED' });
    if (asset.failureCode === ownerCancellation) {
      const removed = await ChatMediaAsset.deleteOne(claim, majority).maxTimeMS(maxTimeMs);
      return removed.deletedCount === 1;
    }
    const finalized = await ChatMediaAsset.updateOne(claim, { $set: {
      status: 'deleted', deletedAt: new Date(), storageKey: `deleted/${asset._id}`, checksumSha256: null,
      'cleanup.claimedAt': null, 'cleanup.lastErrorCode': '',
    } }, majority).maxTimeMS(maxTimeMs);
    return finalized.modifiedCount === 1;
  } catch (error) {
    // A provider timeout may mean the object is already gone; never restore it to ready.
    await ChatMediaAsset.updateOne(claim, { $set: {
      'cleanup.lastErrorCode': String(error.code || error.name || 'MEDIA_CLEANUP_ERROR').slice(0, 120),
    } }).maxTimeMS(maxTimeMs).catch(() => {});
    throw error;
  }
};

const recordMediaScanResult = async ({ assetId, verdict, engine = '', session = null }) => {
  if (!['clean', 'malicious', 'error'].includes(verdict)) throw Object.assign(new Error('Invalid media scan verdict'), { statusCode: 400 });
  const current = await ChatMediaAsset.findOne({ _id: assetId, status: { $in: ['pending_upload', 'processing'] }, message: null }).select('kind').session(session || null);
  if (!current) throw Object.assign(new Error('Media asset is not awaiting a scan'), { statusCode: 409 });
  const needsDerivatives = verdict === 'clean' && derivativeKinds.has(current.kind);
  const status = verdict === 'clean' ? (needsDerivatives ? 'processing' : 'ready') : verdict === 'malicious' ? 'quarantined' : 'failed';
  const now = new Date();
  const asset = await ChatMediaAsset.findOneAndUpdate(
    { _id: assetId, status: { $in: ['pending_upload', 'processing'] }, message: null },
    { $set: { status, 'scan.verdict': verdict, 'scan.scannedAt': now, 'scan.engine': String(engine || '').slice(0, 120), 'derivatives.status': needsDerivatives ? 'pending' : 'not_required', readyAt: verdict === 'clean' && !needsDerivatives ? now : null, failureCode: verdict === 'error' ? 'SCAN_ERROR' : verdict === 'malicious' ? 'MALWARE_DETECTED' : null } },
    { returnDocument: 'after', session }
  );
  if (!asset) throw Object.assign(new Error('Media asset is not awaiting a scan'), { statusCode: 409 });
  return asset;
};

const recordMediaDerivatives = async ({ assetId, preview = null, playback = null, session = null }) => {
  const now = new Date();
  const asset = await ChatMediaAsset.findOneAndUpdate(
    { _id: assetId, status: 'processing', message: null, 'scan.verdict': 'clean', 'derivatives.status': 'pending' },
    { $set: {
      status: 'ready', readyAt: now, 'derivatives.status': 'ready', 'derivatives.generatedAt': now,
      'derivatives.previewFormat': preview?.format || '', 'derivatives.previewTransformation': preview?.transformation || null,
      'derivatives.playbackFormat': playback?.format || '', 'derivatives.playbackTransformation': playback?.transformation || null,
      'scan.claimedAt': null,
    } }, { returnDocument: 'after', session }
  );
  if (!asset) throw Object.assign(new Error('Media asset is not awaiting derivatives'), { statusCode: 409 });
  return asset;
};

module.exports = { recordMediaScanResult, recordMediaDerivatives, claimMediaDeletion, deleteClaimedMedia };
