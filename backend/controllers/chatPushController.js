const crypto = require('crypto');
const mongoose = require('mongoose');
const DeviceSession = require('../models/DeviceSession');
const ConversationMember = require('../models/ConversationMember');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const { encrypt } = require('../utils/encryption');
const { hashDeviceId } = require('../utils/deviceIdentity');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { runTransactionWithRetry } = require('../services/orderedMessageCommandService');
const { logError } = require('../utils/safeErrorLog');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const tokenHash = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const unavailable = res => res.status(404).json({ message: 'Chat push notifications are unavailable' });
const getDeviceId = req => req.body?.deviceId || req.get('X-Chat-Device-ID');
const normalizeWebSubscription = value => {
  const endpoint = String(value?.endpoint || '').trim();
  const p256dh = String(value?.keys?.p256dh || '').trim();
  const auth = String(value?.keys?.auth || '').trim();
  try { if (new URL(endpoint).protocol !== 'https:') return null; } catch (_) { return null; }
  if (endpoint.length > 4096 || !/^[A-Za-z0-9_-]{20,512}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,256}$/.test(auth)) return null;
  return JSON.stringify({ endpoint, expirationTime: null, keys: { p256dh, auth } });
};

exports.getPushConfiguration = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('push')) return unavailable(res);
  let subscribed = false;
  try {
    const rawDeviceId = getDeviceId(req);
    if (rawDeviceId) {
      const deviceIdHash = hashDeviceId(rawDeviceId);
      subscribed = Boolean(await DeviceSession.exists({ user: req.user._id, deviceIdHash, revokedAt: null, pushProvider: { $in: ['webpush', 'fcm'] }, pushEnabledAt: { $ne: null } }));
    }
  } catch (_) { subscribed = false; }
  return res.json({ webPushPublicKey: process.env.WEB_PUSH_VAPID_PUBLIC_KEY || null, privacyMode: 'generic_preview', actions: ['open', 'mark_read'], subscribed });
};

exports.registerPush = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('push')) return unavailable(res);
    const deviceIdHash = hashDeviceId(getDeviceId(req));
    const provider = String(req.body?.provider || '');
    let serialized;
    if (provider === 'webpush') serialized = normalizeWebSubscription(req.body?.subscription);
    else if (provider === 'fcm') {
      const token = String(req.body?.token || '').trim();
      serialized = token.length >= 20 && token.length <= 4096 ? token : null;
    }
    if (!serialized || !['webpush', 'fcm'].includes(provider)) return res.status(400).json({ message: 'Invalid push subscription' });
    const device = await DeviceSession.findOneAndUpdate(
      { user: req.user._id, deviceIdHash, revokedAt: null },
      { $set: { pushProvider: provider, pushTokenEncrypted: encrypt(serialized), pushTokenHash: tokenHash(serialized), pushEnabledAt: new Date(), pushFailureCount: 0, lastActiveAt: new Date() } },
      { returnDocument: 'after' }
    ).select('_id platform pushProvider pushEnabledAt');
    if (!device) return res.status(404).json({ message: 'Register this chat device before enabling push' });
    return res.json({ device });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'This push subscription belongs to another device' });
    if (error.statusCode === 400) return res.status(400).json({ message: error.message });
    logError('[chat-push] Registration failed:', error);
    return res.status(500).json({ message: 'Unable to register push notifications' });
  }
};

exports.unregisterPush = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('push')) return unavailable(res);
    const deviceIdHash = hashDeviceId(getDeviceId(req));
    await DeviceSession.updateOne({ user: req.user._id, deviceIdHash }, { $set: { pushProvider: 'none', pushTokenEncrypted: null, pushTokenHash: null, pushEnabledAt: null, pushFailureCount: 0 } }).maxTimeMS(maxTimeMs);
    return res.json({ success: true });
  } catch (error) { logError('[chat-push] Unregister failed:', error); return res.status(500).json({ message: 'Unable to disable push notifications' }); }
};

exports.listNotificationPreferences = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('push')) return unavailable(res);
    const memberships = await ConversationMember.find({ user: req.user._id, status: 'active' }).select('conversation notificationLevel mutedUntil updatedAt').lean().maxTimeMS(maxTimeMs);
    return res.json({ preferences: memberships });
  } catch (error) { logError('[chat-push] Preferences read failed:', error); return res.status(500).json({ message: 'Unable to load notification preferences' }); }
};

exports.updateNotificationPreference = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('push')) return unavailable(res);
    if (!mongoose.isValidObjectId(req.params.conversationId)) return res.status(400).json({ message: 'Invalid conversation' });
    const notificationLevel = String(req.body?.notificationLevel || '');
    if (!['all', 'mentions', 'muted'].includes(notificationLevel)) return res.status(400).json({ message: 'Invalid notification level' });
    let mutedUntil = null;
    if (notificationLevel === 'muted' && req.body?.mutedUntil) {
      mutedUntil = new Date(req.body.mutedUntil);
      if (!Number.isFinite(mutedUntil.getTime()) || mutedUntil <= new Date() || mutedUntil > new Date(Date.now() + 366 * 86400000)) return res.status(400).json({ message: 'Invalid mute duration' });
    }
    const preference = await runTransactionWithRetry(async session => {
      const member = await ConversationMember.findOneAndUpdate(
        { conversation: req.params.conversationId, user: req.user._id, status: 'active' },
        { $set: { notificationLevel, mutedUntil } }, { returnDocument: 'after', session }
      ).select('conversation notificationLevel mutedUntil updatedAt');
      if (!member) { const error = new Error('Conversation not found'); error.statusCode = 404; throw error; }
      await ChatOutboxEvent.create([{ eventId: crypto.randomUUID(), aggregateType: 'membership', aggregateId: member._id, conversation: member.conversation, eventType: 'membership.notification_changed', payload: { conversationId: member.conversation, userId: req.user._id, audienceUserIds: [req.user._id], notificationLevel, mutedUntil, version: Math.floor(new Date(member.updatedAt).getTime()) } }], { session });
      return member;
    });
    return res.json({ preference });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    logError('[chat-push] Preference update failed:', error); return res.status(500).json({ message: 'Unable to update notification preference' });
  }
};
