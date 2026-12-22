const ScheduledChatMessage = require('../models/ScheduledChatMessage');
const Notification = require('../models/Notification');
const { decrypt } = require('../utils/encryption');
const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');

const intervalMs = Math.max(1000, Number(process.env.CHAT_SCHEDULED_DISPATCH_INTERVAL_MS) || 5000);
const lockMs = Math.max(10000, Number(process.env.CHAT_SCHEDULED_DISPATCH_LOCK_MS) || 60000);
const maxAttempts = Math.max(1, Number(process.env.CHAT_SCHEDULED_DISPATCH_MAX_ATTEMPTS) || 10);
const batchSize = Math.max(1, Math.min(100, Number(process.env.CHAT_SCHEDULED_DISPATCH_BATCH_SIZE) || 25));
let timer = null;
let running = false;
let dispatcherIo = null;

const claimDueScheduledMessage = async () => {
  const now = new Date();
  return ScheduledChatMessage.findOneAndUpdate({
    attempts: { $lt: maxAttempts },
    $or: [
      { status: { $in: ['pending', 'failed'] }, scheduledAt: { $lte: now }, nextAttemptAt: { $lte: now } },
      { status: 'processing', lockedAt: { $lte: new Date(now.getTime() - lockMs) } },
    ],
  }, { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } }, { returnDocument: 'after', sort: { scheduledAt: 1, _id: 1 } }).select('+encryptedContent');
};

const dispatchClaimedScheduledMessage = async scheduled => {
  const result = await sendDirectTextCommand({
    senderId: scheduled.sender,
    receiverId: scheduled.receiver,
    content: decrypt(scheduled.encryptedContent),
    clientMessageId: scheduled.clientMessageId,
    silent: scheduled.silent,
  });
  await Notification.updateOne(
    { recipient: scheduled.receiver, sourceMessage: result.message._id },
    { $setOnInsert: { recipient: scheduled.receiver, sender: scheduled.sender, type: 'message', sourceMessage: result.message._id, message: 'sent you a scheduled message', silent: scheduled.silent } },
    { upsert: true }
  );
  const updated = await ScheduledChatMessage.updateOne(
    { _id: scheduled._id, status: 'processing', lockedAt: scheduled.lockedAt },
    { $set: { status: 'sent', message: result.message._id, sentAt: new Date(), lockedAt: null, lastErrorCode: '' } }
  );
  if (updated.modifiedCount !== 1) throw new Error('Scheduled message claim was lost before completion');
  const event = { conversationId: scheduled.conversation, messageId: result.message._id, senderId: scheduled.sender, receiverId: scheduled.receiver, silent: scheduled.silent };
  dispatcherIo?.to(`user:${scheduled.sender}`).emit('chat:scheduled:sent', event);
  dispatcherIo?.to(`user:${scheduled.receiver}`).emit('chat:scheduled:sent', event);
  dispatcherIo?.to(`user:${scheduled.receiver}`).emit('notification:message', { sender: { _id: scheduled.sender }, silent: scheduled.silent });
  return result.message;
};

const failClaimedScheduledMessage = async (scheduled, error) => {
  const delay = Math.min(5 * 60 * 1000, 1000 * (2 ** Math.min(scheduled.attempts, 8)));
  await ScheduledChatMessage.updateOne(
    { _id: scheduled._id, status: 'processing', lockedAt: scheduled.lockedAt },
    { $set: { status: 'failed', lockedAt: null, nextAttemptAt: new Date(Date.now() + delay), lastErrorCode: String(error?.code || error?.name || 'DISPATCH_ERROR').slice(0, 100) } }
  );
};

const processScheduledChatBatch = async () => {
  if (running || !isChatPhase2FeatureEnabled('chatOrganization')) return { skipped: true, processed: 0, failed: 0 };
  running = true;
  let processed = 0; let failed = 0;
  try {
    for (let index = 0; index < batchSize; index += 1) {
      const scheduled = await claimDueScheduledMessage();
      if (!scheduled) break;
      try { await dispatchClaimedScheduledMessage(scheduled); processed += 1; }
      catch (error) { failed += 1; await failClaimedScheduledMessage(scheduled, error); logError('[scheduled-chat] Dispatch failed:', error); }
    }
    return { skipped: false, processed, failed };
  } finally { running = false; }
};

const startScheduledChatDispatcher = io => {
  if (timer || !isChatPhase2FeatureEnabled('chatOrganization')) return timer;
  dispatcherIo = io || null;
  processScheduledChatBatch().catch(error => logError('[scheduled-chat] Startup dispatch failed:', error));
  timer = setInterval(() => processScheduledChatBatch().catch(error => logError('[scheduled-chat] Dispatch tick failed:', error)), intervalMs);
  timer.unref?.();
  return timer;
};

const stopScheduledChatDispatcher = () => { if (timer) clearInterval(timer); timer = null; dispatcherIo = null; };

module.exports = { claimDueScheduledMessage, dispatchClaimedScheduledMessage, processScheduledChatBatch, startScheduledChatDispatcher, stopScheduledChatDispatcher };
