const crypto = require('crypto');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { runTransactionWithRetry } = require('../services/orderedMessageCommandService');
const { logError } = require('../utils/safeErrorLog');

const queryMaxMs = Math.max(100, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const allowedSeconds = new Set([86400, 604800, 2592000, 7776000, 31536000]);
const unavailable = res => res.status(404).json({ message: 'Chat retention controls are unavailable' });
const serialize = conversation => ({
  conversationId: conversation._id,
  mode: conversation.retention?.mode || 'inherit',
  seconds: conversation.retention?.seconds || null,
  version: Number(conversation.retention?.version || 0),
  updatedBy: conversation.retention?.updatedBy || null,
  updatedAt: conversation.retention?.updatedAt || null,
});

exports.getRetention = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('retentionControls')) return unavailable(res);
    if (!mongoose.isValidObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Invalid conversation' });
    const membership = await ConversationMember.exists({ conversation: req.params.conversationId, user: req.user._id, status: 'active' }).maxTimeMS(queryMaxMs);
    if (!membership) return res.status(404).json({ message: 'Conversation not found' });
    const conversation = await Conversation.findOne({ _id: req.params.conversationId, status: 'active' }).select('retention type').lean().maxTimeMS(queryMaxMs);
    if (!conversation) return res.status(404).json({ message: 'Conversation not found' });
    return res.json({ retention: serialize(conversation), appliesTo: 'new_messages_only', allowedSeconds: [...allowedSeconds] });
  } catch (error) {
    logError('[chat-retention] Read failed:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

exports.putRetention = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('retentionControls')) return unavailable(res);
    if (!mongoose.isValidObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Invalid conversation' });
    const mode = String(req.body.mode || '');
    const seconds = mode === 'auto_delete' ? Number(req.body.seconds) : null;
    const expectedVersion = Number(req.body.expectedVersion);
    if (!['keep', 'auto_delete'].includes(mode) || (mode === 'auto_delete' && !allowedSeconds.has(seconds)) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return res.status(400).json({ message: 'Invalid retention setting' });
    }
    const retention = await runTransactionWithRetry(async session => {
      const membership = await ConversationMember.findOne({ conversation: req.params.conversationId, user: req.user._id, status: 'active' }).select('role permissions').session(session);
      if (!membership) { const error = new Error('Conversation not found'); error.statusCode = 404; throw error; }
      const now = new Date();
      const versionFilter = expectedVersion === 0
        ? { $or: [{ 'retention.version': 0 }, { 'retention.version': { $exists: false } }] }
        : { 'retention.version': expectedVersion };
      const conversation = await Conversation.findOneAndUpdate(
        { _id: req.params.conversationId, status: 'active', ...versionFilter },
        { $set: { 'retention.mode': mode, 'retention.seconds': seconds, 'retention.updatedBy': req.user._id, 'retention.updatedAt': now }, $inc: { 'retention.version': 1 } },
        { returnDocument: 'after', session }
      );
      if (!conversation) { const error = new Error('Retention changed on another device'); error.statusCode = 409; throw error; }
      await ChatOutboxEvent.create([{
        eventId: crypto.randomUUID(), aggregateType: 'conversation', aggregateId: conversation._id, conversation: conversation._id,
        eventType: 'conversation.retention_changed', payload: { conversationId: conversation._id, mode, seconds, version: conversation.retention.version, updatedBy: req.user._id },
      }], { session });
      return serialize(conversation);
    });
    return res.json({ retention, appliesTo: 'new_messages_only' });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    logError('[chat-retention] Update failed:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};
