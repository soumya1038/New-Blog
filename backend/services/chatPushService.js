const webpush = require('web-push');
const { GoogleAuth } = require('google-auth-library');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const DeviceSession = require('../models/DeviceSession');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Message = require('../models/Message');
const User = require('../models/User');
const BotDirectChat = require('../models/BotDirectChat');
const webPushTransport = require('./chatWebPushTransport');
const { loadEventTopicScope, readableTopicStates } = require('./chatTopicVisibilityService');
const { maxAttempts, lockMs, pushQueueStateFilters } = require('../utils/chatPushQueueState');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError, logWarn } = require('../utils/safeErrorLog');
const {
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');

const batchLimit = Math.max(1, Math.min(100, Math.floor(Number(process.env.CHAT_PUSH_BATCH_LIMIT)) || 25));
const providerTimeoutMs = Math.max(1000, Math.min(30000, Math.floor(Number(process.env.CHAT_PUSH_PROVIDER_TIMEOUT_MS) || 10000)));
const intervalMs = Math.max(1000, Number(process.env.CHAT_PUSH_INTERVAL_MS) || 5000);
const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const audienceBatchSize = Math.max(
  50,
  Math.min(1000, Number(process.env.CHAT_GROUP_FANOUT_BATCH_SIZE) || 500)
);
const SMALL_BATCH_DEVICE_LIMIT = 32;
let timer = null;
let running = false;
let webConfigured = false;

const unique = values => [...new Set((values || []).map(String).filter(Boolean))];
const recipientIds = event => unique([
  ...(event.payload?.receiverIds || []),
  ...(event.payload?.memberIds || []),
]).filter(id => id !== String(event.payload?.senderId || ''));

const allowsPush = (preference, mentioned, user, now) => (
  !(preference.mutedUntil && preference.mutedUntil > now)
  && !(preference.notificationLevel === 'muted' && !preference.mutedUntil)
  && (preference.notificationLevel !== 'mentions' || mentioned.has(String(user)))
);

const genericPayload = event => {
  const topicKey = String(event.payload?.topicKey || '');
  const topicSequence = String(event.payload?.topicSequence || 0);
  const groupId = String(event.payload?.groupId || '');
  const channelKey = String(event.payload?.channelKey || '');
  const postNumber = String(event.payload?.postNumber || 0);
  return {
    version: '1',
    type: 'chat.message',
    title: 'New message',
    body: 'Open Lekhon to view it',
    conversationId: String(event.conversation || event.payload?.conversationId || ''),
    messageId: String(event.payload?.messageId || event.aggregateId || ''),
    route: channelKey && Number(postNumber) > 0
      ? `/channels/${channelKey}/posts/${postNumber}`
      : (topicKey && groupId
        ? `/groups/${groupId}/topics/${topicKey}?message=${topicSequence}`
        : '/chat'),
    badgeDelta: '1',
    sequence: String(event.payload?.sequence || 0),
    ...(topicKey ? { topicKey, topicSequence } : {}),
    ...(channelKey ? { channelKey, postNumber } : {}),
    actions: ['open', 'mark_read'],
  };
};

const findPushDevices = users => DeviceSession.find({
  user: { $in: users }, revokedAt: null, pushProvider: { $in: ['webpush', 'fcm'] }, pushEnabledAt: { $ne: null },
}).select('_id user pushProvider').lean().maxTimeMS(maxTimeMs);

const deliveryOperation = (event, device, payload) => ({ updateOne: {
  filter: { sourceOutboxEvent: event._id, device: device._id },
  update: { $setOnInsert: { sourceOutboxEvent: event._id, device: device._id, user: device.user, provider: device.pushProvider, payload } },
  upsert: true,
} });

const writePushJobs = async operations => {
  if (!operations.length) return 0;
  const result = await ChatPushDelivery.bulkWrite(operations, { ordered: false });
  return result.upsertedCount || 0;
};

const enqueueMembershipPushBatch = async ({ event, memberships, topic }) => {
  const now = new Date();
  const mentioned = new Set((event.payload?.mentionedUserIds || []).map(String));
  let allowedUsers = memberships.filter(member => allowsPush(member, mentioned, member.user, now)).map(member => member.user);
  const topicKey = String(event.payload?.topicKey || '').trim().toLowerCase();
  if (topicKey && allowedUsers.length) {
    if (!topic) return 0;
    const preferences = await ConversationTopicPreference.find({
      topic: topic._id,
      user: { $in: allowedUsers },
    }).select('user notificationLevel mutedUntil').lean().maxTimeMS(maxTimeMs);
    const preferenceByUser = new Map(preferences.map(preference => [
      String(preference.user),
      preference,
    ]));
    allowedUsers = allowedUsers.filter(userId => {
      const preference = preferenceByUser.get(String(userId));
      return !preference || allowsPush(preference, mentioned, userId, now);
    });
  }
  if (!allowedUsers.length) return 0;
  const devices = await findPushDevices(allowedUsers);
  if (!devices.length) return 0;
  const payload = genericPayload(event);
  return writePushJobs(devices.map(device => deliveryOperation(event, device, payload)));
};

const wantsPush = event => event.eventType === 'message.created' && event.payload?.silent !== true;
const enqueuePushDeliveries = async event => {
  if (!isChatPhase2FeatureEnabled('push') || !wantsPush(event)) return 0;
  const scope = await loadEventTopicScope(event, maxTimeMs);
  if (!scope) return 0;
  const topic = scope.topicId
    ? await ConversationTopic.findOne({
      _id: scope.topicId,
      conversation: event.conversation,
      key: scope.topicKey,
      status: { $in: readableTopicStates },
    }).select('_id').lean().maxTimeMS(maxTimeMs)
    : null;
  if (scope.topicId && !topic) return 0;

  if (event.audienceType !== 'active_conversation_members') {
    const users = recipientIds(event);
    if (!users.length) return 0;
    const memberships = await ConversationMember.find({
      conversation: event.conversation,
      user: { $in: users },
      status: 'active',
      ...(topic ? { $or: [{ historyStartSequence: { $lte: scope.conversationSequence } }, { historyStartSequence: { $exists: false } }] } : {}),
    })
      .select('user notificationLevel mutedUntil')
      .lean()
      .maxTimeMS(maxTimeMs);
    return enqueueMembershipPushBatch({ event, memberships, topic });
  }

  let lastId = null;
  let enqueued = 0;
  while (true) {
    const memberships = await ConversationMember.find({
      conversation: event.conversation,
      status: 'active',
      user: { $ne: event.payload?.senderId },
      $or: [
        {
          historyStartSequence: {
            $lte: scope.conversationSequence ?? Math.max(1, Number(event.conversationSequence) || 1),
          },
        },
        { historyStartSequence: { $exists: false } },
      ],
      ...(lastId ? { _id: { $gt: lastId } } : {}),
    })
      .select('_id user notificationLevel mutedUntil')
      .sort({ _id: 1 })
      .limit(audienceBatchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!memberships.length) break;
    enqueued += await enqueueMembershipPushBatch({ event, memberships, topic });
    lastId = memberships[memberships.length - 1]._id;
    if (memberships.length < audienceBatchSize) break;
  }
  return enqueued;
};

const enqueueSmallPersonalPushBatch = async events => {
  if (!isChatPhase2FeatureEnabled('push')) return 0;
  const eligible = events.filter(wantsPush);
  const individually = async () => {
    let enqueued = 0;
    for (const event of eligible) enqueued += await enqueuePushDeliveries(event);
    return enqueued;
  };
  if (eligible.length < 2 || eligible.some(event => event.audienceType !== 'explicit' || String(event.payload?.topicKey || '').trim())) {
    return individually();
  }
  const plans = eligible.map(event => ({ event, users: recipientIds(event) })).filter(plan => plan.users.length > 0);
  if (!plans.length) return 0;
  const memberships = await ConversationMember.find({ status: 'active', $or: plans.map(({ event, users }) => ({
    conversation: event.conversation, user: { $in: users },
  })) }).select('conversation user notificationLevel mutedUntil').lean().maxTimeMS(maxTimeMs);
  const byMembership = new Map(memberships.map(member => [`${member.conversation}:${member.user}`, member]));
  const now = new Date();
  for (const plan of plans) {
    const mentioned = new Set((plan.event.payload?.mentionedUserIds || []).map(String));
    plan.users = plan.users.filter(user => {
      const member = byMembership.get(`${plan.event.conversation}:${user}`);
      return member && allowsPush(member, mentioned, user, now);
    });
  }
  const users = unique(plans.flatMap(plan => plan.users));
  if (!users.length) return 0;
  const devices = await findPushDevices(users).limit(SMALL_BATCH_DEVICE_LIMIT + 1);
  if (devices.length > SMALL_BATCH_DEVICE_LIMIT) return individually();
  return writePushJobs(plans.flatMap(({ event, users: recipients }) => {
    const payload = genericPayload(event);
    return devices.filter(device => recipients.includes(String(device.user))).map(device => deliveryOperation(event, device, payload));
  }));
};

const currentPushPayload = async delivery => {
  const event = await ChatOutboxEvent.findOne({ _id: delivery.sourceOutboxEvent, eventType: 'message.created' })
    .select('conversation aggregateId audienceType +payload').lean().maxTimeMS(maxTimeMs);
  const user = String(delivery.user);
  if (!event?.conversation || event.payload?.silent === true || String(event.payload?.senderId || '') === user) return null;
  if (event.audienceType !== 'active_conversation_members' && !recipientIds(event).includes(user)) return null;

  const now = new Date();
  const [conversation, message, member] = await Promise.all([
    Conversation.findOne({ _id: event.conversation, status: 'active' }).select('type').lean().maxTimeMS(maxTimeMs),
    Message.findOne({
      _id: event.aggregateId, conversation: event.conversation, deletedForEveryone: { $ne: true }, deletedBy: { $ne: delivery.user },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).select('sender receiver botSender sequence topic topicKey').lean().maxTimeMS(maxTimeMs),
    ConversationMember.findOne({ conversation: event.conversation, user: delivery.user, status: 'active' })
      .select('historyStartSequence notificationLevel mutedUntil').lean().maxTimeMS(maxTimeMs),
  ]);
  if (!conversation || !message || !member || !Number.isSafeInteger(message.sequence)
    || message.sequence < Math.max(1, Number(member.historyStartSequence) || 1)) return null;
  const mentioned = new Set((event.payload?.mentionedUserIds || []).map(String));
  if (!allowsPush(member, mentioned, user, now)) return null;

  if (conversation.type === 'direct') {
    if (!message.sender || String(message.receiver) !== user) return null;
    const permittedParticipants = await User.countDocuments({
      isActive: { $ne: false },
      $or: [
        { _id: message.sender, blockedUsers: { $ne: delivery.user } },
        { _id: delivery.user, blockedUsers: { $ne: message.sender } },
      ],
    }).maxTimeMS(maxTimeMs);
    if (permittedParticipants !== 2) return null;
  } else if (conversation.type === 'bot' && (!message.botSender || !await BotDirectChat.exists({
    conversation: event.conversation, user: delivery.user, bot: message.botSender, status: 'active',
  }).maxTimeMS(maxTimeMs))) return null;

  if (message.topic || message.topicKey || event.payload?.topicKey) {
    if (!message.topic || !message.topicKey || (event.payload?.topicKey && event.payload.topicKey !== message.topicKey)) return null;
    const topic = await ConversationTopic.exists({
      _id: message.topic, conversation: event.conversation,
      key: message.topicKey, status: { $in: readableTopicStates },
    }).maxTimeMS(maxTimeMs);
    if (!topic) return null;
    const preference = await ConversationTopicPreference.findOne({ topic: topic._id, user: delivery.user })
      .select('notificationLevel mutedUntil').lean().maxTimeMS(maxTimeMs);
    if (preference && !allowsPush(preference, mentioned, user, now)) return null;
  }
  return genericPayload({ ...event, payload: { ...event.payload, messageId: event.aggregateId, sequence: message.sequence } });
};

const configureWebPush = () => {
  if (webConfigured) return true;
  const subject = process.env.WEB_PUSH_VAPID_SUBJECT;
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
  if (!subject || !publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey); webConfigured = true; return true;
};

let googleAuth;
let fcmTokenInFlight;
const fcmAccessToken = async () => {
  if (!process.env.FIREBASE_PROJECT_ID) return null;
  if (fcmTokenInFlight) throw Object.assign(new Error('A previous FCM credential request is still pending'), { code: 'FCM_AUTH_IN_FLIGHT' });
  googleAuth ||= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
  fcmTokenInFlight = googleAuth.getAccessToken().finally(() => { fcmTokenInFlight = null; });
  return fcmTokenInFlight;
};

const subscriptionFilter = device => ({
  _id: device._id,
  user: device.user,
  revokedAt: null,
  pushProvider: device.pushProvider,
  pushTokenHash: device.pushTokenHash,
  pushEnabledAt: device.pushEnabledAt,
});

const sendDelivery = async (delivery, device, payload, signal) => {
  const { decrypt } = require('../utils/encryption');
  const target = decrypt(device.pushTokenEncrypted);
  if (delivery.provider === 'webpush') {
    if (!configureWebPush()) { const error = new Error('Web Push credentials unavailable'); error.code = 'WEB_PUSH_NOT_CONFIGURED'; throw error; }
    const response = await webPushTransport.sendWebPushRequest(JSON.parse(target), JSON.stringify(payload), { TTL: 60, urgency: 'high', topic: String(payload.conversationId || '').slice(0, 32) }, signal);
    return String(response?.headers?.location || response?.statusCode || 'sent');
  }
  const accessToken = await fcmAccessToken();
  signal.throwIfAborted();
  if (!accessToken) { const error = new Error('FCM credentials unavailable'); error.code = 'FCM_NOT_CONFIGURED'; throw error; }
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(process.env.FIREBASE_PROJECT_ID)}/messages:send`, {
    method: 'POST', signal, redirect: 'error', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { token: target, data: Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : String(value)])), android: { priority: 'high', notification: { title: 'New message', body: 'Open Lekhon to view it', tag: `chat:${payload.conversationId}`, channelId: 'chat_messages', defaultSound: true } } } }),
  });
  const body = await response.json().catch(() => ({}));
  signal.throwIfAborted();
  if (!response.ok) { const error = new Error('FCM delivery failed'); error.statusCode = response.status; error.code = body?.error?.details?.[0]?.errorCode || body?.error?.status || 'FCM_ERROR'; throw error; }
  return String(body.name || 'sent');
};

const sendDeliveryWithTelemetry = instrumentChatOperation(
  { service: 'push', operation: 'push_handoff' },
  async (delivery, device, payload, claimStartedAt) => {
    const timeoutMs = Math.min(providerTimeoutMs, Math.floor(lockMs - (performance.now() - claimStartedAt) - 1000));
    const error = Object.assign(new Error('Push provider deadline exceeded'), { code: 'PUSH_PROVIDER_TIMEOUT' });
    if (timeoutMs <= 0) throw error;
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { reject(error); controller.abort(error); }, timeoutMs);
    });
    try { return await Promise.race([sendDelivery(delivery, device, payload, controller.signal), deadline]); }
    finally { clearTimeout(timer); }
  }
);

const permanentProviderError = error => error?.permanent || [404, 410].includes(error?.statusCode) || ['messaging/registration-token-not-registered', 'messaging/installation-id-not-registered', 'messaging/invalid-registration-token'].includes(error?.code);

const discardExpiredFinalClaims = async (now, scope) => {
  const filter = pushQueueStateFilters(now).expiredFinalClaim;
  const candidates = await ChatPushDelivery.find({ ...filter, ...scope }).select('_id').limit(batchLimit).lean().maxTimeMS(maxTimeMs);
  if (!candidates.length) return 0;
  const result = await ChatPushDelivery.updateMany({ ...filter, _id: { $in: candidates.map(row => row._id) } }, {
    $set: { status: 'discarded', lockedAt: null, nextAttemptAt: null, lastErrorCode: 'PUSH_LEASE_EXPIRED' },
  }).maxTimeMS(maxTimeMs);
  return result.modifiedCount;
};

const processChatPushBatch = async ({ deliveryIds = null } = {}) => {
  if (running || deliveryIds?.length === 0 || !isChatPhase2FeatureEnabled('push')) return { skipped: true, sent: 0, failed: 0, expired: 0 };
  running = true; let sent = 0; let failed = 0;
  try {
    const scope = deliveryIds === null ? {} : { _id: { $in: deliveryIds } };
    const expired = await discardExpiredFinalClaims(new Date(), scope).catch(error => {
      logWarn('[chat-push] Could not finalize expired claims:', error);
      return 0;
    });
    for (let index = 0; index < batchLimit; index += 1) {
      const claimStartedAt = performance.now();
      const now = new Date();
      const delivery = await ChatPushDelivery.findOneAndUpdate({
        ...scope, ...pushQueueStateFilters(now).ready,
      }, { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } }, {
        returnDocument: 'after', sort: { createdAt: 1, _id: 1 },
      }).maxTimeMS(maxTimeMs);
      if (!delivery) break;
      const claim = { _id: delivery._id, status: 'processing', lockedAt: delivery.lockedAt, attempts: delivery.attempts };
      let device;
      try {
        const payload = await currentPushPayload(delivery);
        if (!payload) throw Object.assign(new Error('Push message unavailable'), { code: 'PUSH_MESSAGE_UNAVAILABLE', permanent: true });
        device = await DeviceSession.findOne({
          _id: delivery.device, user: delivery.user, revokedAt: null,
          pushProvider: delivery.provider, pushEnabledAt: { $ne: null }, pushTokenHash: { $type: 'string' },
        }).select('+pushTokenEncrypted +pushTokenHash').maxTimeMS(maxTimeMs);
        if (!device?.pushTokenEncrypted) {
          device = null;
          throw Object.assign(new Error('Push device unavailable'), { code: 'PUSH_DEVICE_UNAVAILABLE', permanent: true });
        }
        const providerMessageId = await sendDeliveryWithTelemetry(delivery, device, payload, claimStartedAt);
        const updated = await ChatPushDelivery.updateOne(claim, { $set: { status: 'sent', sentAt: new Date(), lockedAt: null, providerMessageId, lastErrorCode: '' } }).maxTimeMS(maxTimeMs);
        if (updated.modifiedCount !== 1) continue;
        await DeviceSession.updateOne(subscriptionFilter(device), { $set: { pushLastSuccessAt: new Date(), pushFailureCount: 0 } }).maxTimeMS(maxTimeMs);
        sent += 1;
      } catch (error) {
        failed += 1; const permanent = permanentProviderError(error);
        const terminal = permanent || delivery.attempts >= maxAttempts;
        const updated = await ChatPushDelivery.updateOne(claim, { $set: {
          status: terminal ? 'discarded' : 'failed', lockedAt: null,
          nextAttemptAt: terminal ? null : new Date(Date.now() + Math.min(300000, 1000 * (2 ** Math.min(delivery.attempts, 8)))),
          lastErrorCode: String(error.code || error.statusCode || error.name || 'PUSH_ERROR').slice(0, 120),
        } }).maxTimeMS(maxTimeMs);
        if (updated.modifiedCount === 1 && device) {
          await DeviceSession.updateOne(subscriptionFilter(device), { $inc: { pushFailureCount: 1 }, ...(permanent ? { $set: { pushProvider: 'none', pushTokenEncrypted: null, pushTokenHash: null, pushEnabledAt: null } } : {}) }).maxTimeMS(maxTimeMs);
        }
        if (!['WEB_PUSH_NOT_CONFIGURED', 'FCM_NOT_CONFIGURED', 'FCM_AUTH_IN_FLIGHT', 'PUSH_DEVICE_UNAVAILABLE', 'PUSH_MESSAGE_UNAVAILABLE'].includes(error.code)) logError('[chat-push] Delivery failed:', error);
      }
    }
    return { skipped: false, sent, failed, expired };
  } finally { running = false; }
};

const startChatPushWorker = () => {
  if (timer || !isChatPhase2FeatureEnabled('push')) return timer;
  processChatPushBatch().catch(error => logWarn('[chat-push] Startup batch failed:', error));
  timer = setInterval(() => processChatPushBatch().catch(error => logWarn('[chat-push] Worker batch failed:', error)), intervalMs); timer.unref?.(); return timer;
};
const stopChatPushWorker = () => { if (timer) clearInterval(timer); timer = null; };

module.exports = { enqueuePushDeliveries, enqueueSmallPersonalPushBatch, genericPayload, processChatPushBatch, startChatPushWorker, stopChatPushWorker };
