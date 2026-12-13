const { randomUUID } = require('node:crypto');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');

const readableTopicStates = ['open', 'closed'];
const topicAdminRoles = ['owner', 'admin'];
const TOPIC_ACTION_FIELDS = 'topic topicKey topicSequence sequence deletedBy expiresAt';
const ROOT_MESSAGE_SCOPE = { topic: null, topicKey: { $in: ['', null] }, topicSequence: null };
const hasTopicScope = message => Boolean(message?.topic || message?.topicKey || message?.topicSequence != null);
const historyAudience = sequence => sequence === null ? {} : {
  $or: [{ historyStartSequence: { $lte: sequence } }, { historyStartSequence: { $exists: false } }],
};

const loadTopicAudience = async ({ conversationId, topicKey, topicId, conversationSequence, session = null, maxTimeMs }) => {
  if (!conversationId || !topicKey || !topicId || !Number.isSafeInteger(conversationSequence) || conversationSequence < 1) return null;
  if (!await Conversation.exists({ _id: conversationId, status: 'active', type: { $in: ['group', 'forum'] } }).session(session).maxTimeMS(maxTimeMs)) return null;
  const topic = await ConversationTopic.findOne({ _id: topicId, conversation: conversationId, key: topicKey })
    .select('status').session(session).lean().maxTimeMS(maxTimeMs);
  if (!topic) return null;
  if (topic.status === 'hidden') return { role: { $in: topicAdminRoles } };
  return readableTopicStates.includes(topic.status) ? {} : null;
};

const requireTopicMessageAccess = async ({ message, userId, session = null, maxTimeMs }) => {
  if (!hasTopicScope(message)) return null;
  const unavailable = () => Object.assign(new Error('Message not found'), { statusCode: 404 });
  if (!Number.isSafeInteger(message.topicSequence) || message.topicSequence < 1) throw unavailable();
  if ((message.expiresAt && message.expiresAt <= new Date()) || message.deletedBy?.some(id => String(id) === String(userId))) throw unavailable();
  const scope = { conversationId: message.conversation, topicId: message.topic, topicKey: message.topicKey, conversationSequence: message.sequence };
  const filter = await loadTopicAudience({ ...scope, session, maxTimeMs });
  if (!filter || !await ConversationMember.exists({ conversation: scope.conversationId, user: userId, status: 'active',
    ...historyAudience(scope.conversationSequence), ...filter,
  }).session(session).maxTimeMS(maxTimeMs)) throw unavailable();
  return scope;
};
// Older generic mutation events did not carry their message's topic key.
const unscopedMutations = ['message.poll_updated', 'message.live_location_updated', 'message.live_location_stopped'];
const needsTopicCheck = event => (event.payload?.topicKey != null && event.payload.topicKey !== '') || unscopedMutations.includes(event.eventType);
const storedTopicScope = { $ifNull: ['$payload.topicKey', ''] };
const checkTopicScope = { $or: [{ $ne: [storedTopicScope, ''] }, { $in: ['$eventType', unscopedMutations] }] };

const loadEventTopicScope = async (event, maxTimeMs) => {
  if (!needsTopicCheck(event)) return {};
  if (!event.conversation) return null;
  const message = await Message.findOne({ _id: event.aggregateId, conversation: event.conversation })
    .select('topic topicKey topicSequence sequence').lean().maxTimeMS(maxTimeMs);
  if (!message) return null;
  const markedKey = event.payload?.topicKey;
  if (markedKey != null && markedKey !== '' && markedKey !== message.topicKey) return null;
  if (!hasTopicScope(message)) return {};
  if (!message.topic || !message.topicKey || !Number.isSafeInteger(message.sequence) || message.sequence < 1) return null;
  if (!Number.isSafeInteger(message.topicSequence) || message.topicSequence < 1) return null;
  return { topicId: message.topic, topicKey: message.topicKey, conversationSequence: message.sequence };
};

const topicLookupStages = [
  { $lookup: { from: ConversationTopic.collection.name, localField: '_message.topic', foreignField: '_id', as: '_topics',
    pipeline: [{ $project: { conversation: 1, key: 1, status: 1 } }] } },
  { $set: { _topic: { $first: '$_topics' } } },
  { $lookup: { from: Conversation.collection.name, localField: '_topic.conversation', foreignField: '_id', as: '_parent',
    pipeline: [{ $match: { status: 'active', type: { $in: ['group', 'forum'] } } }, { $project: { _id: 1 } }] } },
];

const authorizedTopicMatch = memberships => ({
  '_topic._id': { $type: 'objectId' },
  '_message.topicSequence': { $type: 'number', $gte: 1 },
  '_parent.0': { $exists: true },
  $or: memberships.map(member => ({
    conversation: member.conversation,
    '_message.sequence': { $type: 'number', $gte: Math.max(1, Number(member.historyStartSequence) || 1) },
    '_topic.status': { $in: topicAdminRoles.includes(member.role) ? [...readableTopicStates, 'hidden'] : readableTopicStates },
  })),
  $expr: { $and: [
    { $eq: ['$_message.conversation', '$conversation'] },
    { $eq: ['$_topic.conversation', '$conversation'] },
    { $eq: ['$_topic.key', '$_message.topicKey'] },
  ] },
});

const enqueueTopicMessageInvalidation = async ({ message, scope, eventType, onlyUserId, session }) => {
  await ChatOutboxEvent.create([{
    eventId: randomUUID(), aggregateType: 'message', aggregateId: message._id,
    conversation: scope.conversationId, conversationSequence: scope.conversationSequence,
    audienceType: onlyUserId ? 'explicit' : 'active_conversation_members', eventType,
    payload: {
      messageId: message._id, conversationId: scope.conversationId,
      topicKey: scope.topicKey, sequence: scope.conversationSequence, version: message.version,
      ...(onlyUserId ? { audienceUserIds: [onlyUserId] } : {}),
    },
  }], { session });
};

const loadVisibleReplayPage = async ({ model, filter, cursorField, entityField, versionField, memberships, limit, session, maxTimeMs }) => {
  const fields = [cursorField, entityField, 'conversation', 'eventType', 'createdAt', ...(versionField ? [versionField] : [])];
  const sort = { [cursorField]: 1 };
  const first = await model.find(filter).select(`+payload ${fields.join(' ')}`).sort(sort).limit(limit + 1).session(session).lean().maxTimeMS(maxTimeMs);
  if (!first.some(needsTopicCheck)) return first;

  const accepted = [
    { _checkTopicScope: false },
    // Keep ordinary mutations only when their source is still a root message in this conversation.
    { _checkTopicScope: true, '_message._id': { $type: 'objectId' }, '_message.topic': null, '_message.topicKey': { $in: [null, ''] }, '_message.topicSequence': null,
      $expr: { $and: [{ $eq: [storedTopicScope, ''] }, { $eq: ['$_message.conversation', '$conversation'] }] } },
  ];
  if (memberships.length) accepted.push({ $and: [authorizedTopicMatch(memberships), { $expr: { $in: [storedTopicScope, ['', '$_topic.key']] } }] });

  // Filter before the page limit so skipped rows never truncate a page or advance the public cursor.
  return model.aggregate([
    { $match: filter },
    { $sort: sort },
    { $set: { _checkTopicScope: checkTopicScope, _checkedMessageId: { $cond: [checkTopicScope, `$${entityField}`, null] } } },
    { $lookup: { from: Message.collection.name, localField: '_checkedMessageId', foreignField: '_id', as: '_messages',
      pipeline: [{ $project: { conversation: 1, sequence: 1, topic: 1, topicKey: 1, topicSequence: 1 } }] } },
    { $set: { _message: { $first: '$_messages' } } },
    ...topicLookupStages,
    { $match: { $or: accepted } },
    { $limit: limit + 1 },
    { $set: { payload: { $cond: [
      { $and: ['$_checkTopicScope', { $eq: [{ $type: '$_topic._id' }, 'objectId'] }] },
      { $mergeObjects: ['$payload', { topicKey: '$_topic.key' }] }, '$payload',
    ] } } },
    { $project: Object.fromEntries([...fields, 'payload'].map(field => [field, 1])) },
  ]).session(session).option({ maxTimeMS: maxTimeMs });
};

module.exports = { TOPIC_ACTION_FIELDS, ROOT_MESSAGE_SCOPE, hasTopicScope, requireTopicMessageAccess, historyAudience, loadTopicAudience, loadEventTopicScope, loadVisibleReplayPage, readableTopicStates, topicLookupStages, authorizedTopicMatch, enqueueTopicMessageInvalidation };
