const cron = require('node-cron');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const { claimMediaDeletion, deleteClaimedMedia } = require('../services/chatMediaLifecycleService');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError, logWarn } = require('../utils/safeErrorLog');

const hours = value => value * 60 * 60 * 1000;
const days = value => hours(value * 24);
const bounded = (value, fallback, min, max) => Math.max(min, Math.min(max, Number(value) || fallback));
const batchLimit = bounded(process.env.CHAT_MEDIA_CLEANUP_BATCH_LIMIT, 50, 1, 200);
const orphanAgeMs = hours(bounded(process.env.CHAT_MEDIA_ORPHAN_HOURS, 24, 1, 168));
const failedAgeMs = days(bounded(process.env.CHAT_MEDIA_FAILED_RETENTION_DAYS, 7, 1, 90));
const quarantineAgeMs = days(bounded(process.env.CHAT_MEDIA_QUARANTINE_RETENTION_DAYS, 30, 1, 3650));
const deletedEvidenceAgeMs = days(bounded(process.env.CHAT_MEDIA_DELETED_EVIDENCE_DAYS, 30, 1, 365));
const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const dueFilter = now => ({
  message: null,
  $and: [{ $or: [{ 'forwardCopy.claimUntil': null }, { 'forwardCopy.claimUntil': { $lte: now } }] }],
  $or: [
    { status: 'deleting' },
    { status: { $in: ['pending_upload', 'processing', 'ready'] }, updatedAt: { $lte: new Date(now.getTime() - orphanAgeMs) } },
    { status: 'failed', updatedAt: { $lte: new Date(now.getTime() - failedAgeMs) } },
    { status: 'quarantined', updatedAt: { $lte: new Date(now.getTime() - quarantineAgeMs) }, $or: [{ preservationHoldUntil: null }, { preservationHoldUntil: { $lte: now } }] },
  ],
});

const purgeDeletedEvidence = now => ChatMediaAsset.deleteMany({ status: 'deleted', message: null, deletedAt: { $lte: new Date(now.getTime() - deletedEvidenceAgeMs) } }).maxTimeMS(maxTimeMs);

const processChatMediaCleanupBatch = async (now = new Date()) => {
  if (!isChatPhase2FeatureEnabled('mediaPipeline')) return { skipped: true, cleaned: 0, failed: 0, purged: 0 };
  let cleaned = 0; let failed = 0;
  for (let index = 0; index < batchLimit; index += 1) {
    const asset = await claimMediaDeletion(dueFilter(now), now);
    if (!asset) break;
    try { if (await deleteClaimedMedia(asset)) cleaned += 1; }
    catch (error) { failed += 1; logError(`[chat-media-cleanup] Asset ${asset._id} cleanup failed:`, error); }
  }
  const purgeResult = await purgeDeletedEvidence(now);
  return { skipped: false, cleaned, failed, purged: purgeResult.deletedCount || 0 };
};

const startChatMediaCleanup = () => {
  if (!isChatPhase2FeatureEnabled('mediaPipeline')) return false;
  if (process.env.CHAT_MEDIA_CLEANUP_ENABLED !== 'true') { logWarn('[chat-media-cleanup] Cleanup remains disabled until CHAT_MEDIA_CLEANUP_ENABLED=true.'); return false; }
  cron.schedule('43 2 * * *', () => processChatMediaCleanupBatch().catch(error => logError('[chat-media-cleanup] Batch failed:', error)));
  return true;
};

module.exports = { dueFilter, processChatMediaCleanupBatch, startChatMediaCleanup };
