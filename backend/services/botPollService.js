const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  buildBotScopedUserId,
} = require('../utils/botPseudonymousIdentity');
const {
  isChatPhase2FeatureEnabled,
  isChatPhase7FeatureEnabled,
} = require('../utils/chatFeatureFlags');
const { validateRichMessage } = require('../utils/richMessageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  searchableMessageText,
  upsertMessageSearchIndex,
} = require('./chatSearchIndexService');
const {
  hashActionRequest,
  hashIdempotencyKey,
  normalizeIdempotencyKey,
} = require('./botActionService');
const {
  botError,
  retentionDate,
  runBotTransaction,
} = require('./botFoundationService');
const {
  enqueueBotUpdateInTransaction,
} = require('./botUpdateService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const requireFeature = () => {
  if (
    !isChatPhase7FeatureEnabled('botPolls')
    || !isChatPhase2FeatureEnabled('richMessages')
  ) {
    throw botError(404, 'Bot polls are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, `Invalid ${label}`, 'BOT_POLL_TARGET_INVALID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const getExpiry = conversation => (
  conversation.retention?.mode === 'auto_delete'
  && Number(conversation.retention?.seconds) > 0
)
  ? new Date(
    Date.now() + Number(conversation.retention.seconds) * 1000
  )
  : null;
const readStoredPoll = message => {
  try {
    const poll = JSON.parse(
      message.encrypted ? decrypt(message.richPayload) : message.richPayload
    );
    if (!Array.isArray(poll?.options)) throw new Error('bad poll');
    return poll;
  } catch {
    throw botError(
      500,
      'Stored bot poll is invalid',
      'BOT_POLL_PAYLOAD_CORRUPT'
    );
  }
};
const serializeBotPoll = message => ({
  message_id: String(message._id),
  poll_id: String(message._id),
  conversation_id: String(message.conversation),
  sequence: message.sequence,
  topic_id: message.topic ? String(message.topic) : null,
  topic_key: message.topicKey || null,
  topic_sequence: message.topicSequence || null,
  sender: {
    type: 'bot',
    bot_id: message.botAuthor.botId,
    username: message.botAuthor.username,
    display_name: message.botAuthor.displayName,
    verification_status: message.botAuthor.verificationStatus,
    automated: true,
  },
  type: 'poll',
  poll: {
    ...readStoredPoll(message),
    closed: Boolean(message.pollClosedAt),
  },
  version: message.version,
  created_at: message.createdAt,
  closed_at: message.pollClosedAt || null,
});
const validateCredential = async ({
  credentialId,
  botId,
  session,
}) => {
  const credential = await BotTokenCredential.findOne({
    _id: credentialId,
    bot: botId,
    status: 'active',
    expiresAt: { $gt: new Date() },
    scopes: { $all: ['messages:write', 'polls:write'] },
  }).session(session);
  if (!credential) {
    throw botError(
      401,
      'Bot credential is no longer authorized for polls',
      'BOT_TOKEN_INVALID'
    );
  }
  return credential;
};
const resolveTarget = async ({
  currentBot,
  conversationId,
  topicId,
  session,
  reserveTopic = false,
}) => {
  const conversation = await Conversation.findOne({
    _id: conversationId,
    status: 'active',
    type: { $in: ['group', 'forum', 'bot'] },
  }).session(session);
  if (!conversation) {
    throw botError(404, 'Conversation not found', 'BOT_POLL_TARGET_INVALID');
  }
  let directChat = null;
  let installation = null;
  let audienceType = 'active_conversation_members';
  let audienceUserIds = null;
  if (conversation.type === 'bot') {
    if (
      !isChatPhase7FeatureEnabled('botDirectChats')
      || topicId
    ) {
      throw botError(
        403,
        'Direct bot chat is unavailable',
        'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
      );
    }
    directChat = await BotDirectChat.findOne({
      bot: currentBot._id,
      conversation: conversation._id,
      status: 'active',
    })
      .select('+user')
      .session(session);
    if (!directChat) {
      throw botError(
        403,
        'Direct bot chat is not active',
        'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
      );
    }
    audienceType = 'explicit';
    audienceUserIds = [String(directChat.user)];
  } else {
    if (!currentBot.allowedScopes.includes('groups:write')) {
      throw botError(
        403,
        'Bot is not authorized to create group polls',
        'BOT_ACTION_SCOPE_REQUIRED'
      );
    }
    installation = await BotInstallation.findOne({
      bot: currentBot._id,
      conversation: conversation._id,
      status: 'active',
      'permissions.sendMessages': true,
      'permissions.createPolls': true,
    }).session(session);
    if (!installation) {
      throw botError(
        403,
        'Bot does not have poll permission in this group',
        'BOT_INSTALLATION_POLL_PERMISSION_REQUIRED'
      );
    }
  }
  await assertBotTargetAllowed({
    bot: currentBot,
    userId: directChat?.user || null,
    conversationId: conversation._id,
    conversationType: conversation.type,
    session,
  });
  let topic = null;
  if (topicId) {
    const topicQuery = {
      _id: topicId,
      conversation: conversation._id,
      status: 'open',
      ...(installation?.permissions.manageMessages
        ? {}
        : { postingRole: 'member' }),
    };
    topic = reserveTopic
      ? await ConversationTopic.findOneAndUpdate(
        topicQuery,
        {
          $inc: { lastSequence: 1, messageCount: 1 },
          $set: { lastMessageAt: new Date() },
        },
        { returnDocument: 'after', session }
      )
      : await ConversationTopic.findOne(topicQuery).session(session);
    if (!topic) {
      throw botError(
        403,
        'Bot cannot post a poll in this topic',
        'BOT_TOPIC_SEND_PERMISSION_REQUIRED'
      );
    }
  }
  return {
    conversation,
    directChat,
    installation,
    audienceType,
    audienceUserIds,
    topic,
  };
};
const currentBotForPoll = async ({ botId, session }) => {
  const bot = await BotAccount.findOne({
    _id: botId,
    status: 'active',
    allowedScopes: { $all: ['messages:write', 'polls:write'] },
  }).session(session);
  if (!bot) {
    throw botError(
      403,
      'Bot is not authorized to create polls',
      'BOT_ACTION_SCOPE_REQUIRED'
    );
  }
  return bot;
};
const createOutbox = async ({
  message,
  target,
  eventType,
  session,
}) => ChatOutboxEvent.create([{
  eventId: crypto.randomUUID(),
  aggregateType: 'message',
  aggregateId: message._id,
  conversation: target.conversation._id,
  conversationSequence: message.sequence,
  audienceType: target.audienceType,
  eventType,
  payload: {
    messageId: message._id,
    conversationId: target.conversation._id,
    sequence: message.sequence,
    topicKey: message.topicKey || '',
    topicSequence: message.topicSequence,
    actorType: 'bot',
    botId: message.botAuthor.botId,
    messageType: 'poll',
    version: message.version,
    ...(target.audienceUserIds
      ? { audienceUserIds: target.audienceUserIds }
      : {}),
  },
}], { session });

const sendBotPoll = async ({
  bot,
  credential,
  idempotencyKey,
  conversationId,
  topicId = null,
  poll,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const safeTopicId = topicId ? normalizeObjectId(topicId, 'topic') : null;
  const validation = validateRichMessage('poll', poll);
  if (validation.error) {
    throw botError(400, validation.error, 'BOT_POLL_INVALID');
  }
  const requestShape = {
    conversationId: String(safeConversationId),
    topicId: safeTopicId ? String(safeTopicId) : null,
    poll: validation.value,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'send_poll',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'send_poll',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const currentBot = await currentBotForPoll({
      botId: bot._id,
      session,
    });
    const currentCredential = await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const receipt = await BotApiIdempotencyRecord.findOne({
      bot: currentBot._id,
      method: 'send_poll',
      idempotencyKeyHash: keyHash,
    }).session(session);
    if (receipt) {
      if (receipt.requestHash !== requestHash) {
        throw botError(
          409,
          'Idempotency key was used for a different poll',
          'BOT_IDEMPOTENCY_CONFLICT'
        );
      }
      await resolveTarget({ currentBot, conversationId: safeConversationId, topicId: safeTopicId, session });
      const existing = await Message.findOne({
        _id: receipt.resource,
        conversation: safeConversationId,
        topic: safeTopicId,
        botSender: currentBot._id,
        senderType: 'bot',
        type: 'poll',
        deletedForEveryone: { $ne: true },
      }).session(session);
      if (!existing) {
        throw botError(
          409,
          'Idempotent bot poll is unavailable',
          'BOT_IDEMPOTENCY_RESOURCE_MISSING'
        );
      }
      return {
        poll: serializeBotPoll(existing),
        idempotentReplay: true,
      };
    }
    const target = await resolveTarget({
      currentBot,
      conversationId: safeConversationId,
      topicId: safeTopicId,
      session,
      reserveTopic: true,
    });
    const sequence = await allocateConversationSequence({
      conversationId: target.conversation._id,
      session,
    });
    const storedClientId = `bot-poll:${currentBot.botId}:${keyHash.slice(0, 64)}`;
    const [message] = await Message.create([{
      sender: null,
      senderType: 'bot',
      botSender: currentBot._id,
      botAuthor: {
        botId: currentBot.botId,
        username: currentBot.username,
        displayName: currentBot.displayName,
        verificationStatus: currentBot.verificationStatus,
        automated: true,
      },
      group: target.installation?.legacyGroup || null,
      conversation: target.conversation._id,
      sequence,
      topic: target.topic?._id || null,
      topicKey: target.topic?.key || '',
      topicSequence: target.topic?.lastSequence || null,
      clientMessageId: storedClientId,
      type: 'poll',
      content: encrypt('[Poll]'),
      richPayload: encrypt(JSON.stringify(validation.value)),
      richPayloadVersion: 1,
      encrypted: true,
      version: 0,
      expiresAt: getExpiry(target.conversation),
    }], { session });
    await upsertMessageSearchIndex({
      message,
      content: searchableMessageText({
        type: 'poll',
        content: '[Poll]',
        richPayload: validation.value,
      }),
      session,
    });
    await createOutbox({
      message,
      target,
      eventType: 'message.created',
      session,
    });
    if (target.directChat) {
      await BotDirectChat.updateOne(
        { _id: target.directChat._id, status: 'active' },
        { $set: { lastBotMessageAt: message.createdAt } },
        { session }
      );
    }
    await BotApiIdempotencyRecord.create([{
      recordId: crypto.randomUUID(),
      bot: currentBot._id,
      method: 'send_poll',
      idempotencyKeyHash: keyHash,
      requestHash,
      tokenCredential: currentCredential._id,
      resourceType: 'message',
      resource: message._id,
      retentionReviewAt: retentionDate(),
    }], { session });
    return {
      poll: serializeBotPoll(message),
      idempotentReplay: false,
    };
  });
};
const aggregatePoll = async ({ message, session }) => {
  const poll = readStoredPoll(message);
  const [rows, totalVoters] = await Promise.all([
    MessagePollVote.aggregate([
      { $match: { message: message._id } },
      { $unwind: '$optionIndexes' },
      { $group: { _id: '$optionIndexes', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).session(session),
    MessagePollVote.countDocuments({ message: message._id }).session(session),
  ]);
  const counts = Array(poll.options.length).fill(0);
  rows.forEach(row => {
    if (Number.isInteger(row._id) && row._id < counts.length) {
      counts[row._id] = row.count;
    }
  });
  return { counts, totalVoters, poll };
};
const closeBotPoll = async ({
  bot,
  credential,
  idempotencyKey,
  messageId,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeMessageId = normalizeObjectId(messageId, 'poll');
  const requestShape = { messageId: String(safeMessageId) };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'close_poll',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'close_poll',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const currentBot = await currentBotForPoll({
      botId: bot._id,
      session,
    });
    const currentCredential = await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const receipt = await BotApiIdempotencyRecord.findOne({
      bot: currentBot._id,
      method: 'close_poll',
      idempotencyKeyHash: keyHash,
    }).session(session);
    if (receipt && receipt.requestHash !== requestHash) {
      throw botError(409, 'Idempotency key was used for another poll', 'BOT_IDEMPOTENCY_CONFLICT');
    }
    const message = await Message.findOne({
      _id: safeMessageId,
      botSender: currentBot._id,
      senderType: 'bot',
      type: 'poll',
      deletedForEveryone: { $ne: true },
    }).session(session);
    if (receipt && (!message?.pollClosedAt || String(message._id) !== String(receipt.resource))) {
      throw botError(409, 'Idempotent poll closure is unavailable', 'BOT_IDEMPOTENCY_RESOURCE_MISSING');
    }
    if (!message) {
      throw botError(404, 'Bot poll not found', 'BOT_POLL_NOT_FOUND');
    }
    if (message.pollClosedAt && !receipt) {
      throw botError(409, 'Bot poll is already closed', 'BOT_POLL_CLOSED');
    }
    const target = await resolveTarget({
      currentBot,
      conversationId: message.conversation,
      topicId: message.topic,
      session,
    });
    if (receipt) return { poll: serializeBotPoll(message), idempotentReplay: true };
    const closed = await Message.findOneAndUpdate(
      {
        _id: message._id,
        pollClosedAt: null,
        version: message.version,
      },
      {
        $set: { pollClosedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!closed) {
      throw botError(
        409,
        'Bot poll changed while closing',
        'BOT_POLL_STATE_CONFLICT'
      );
    }
    const aggregate = await aggregatePoll({
      message: closed,
      session,
    });
    await createOutbox({
      message: closed,
      target,
      eventType: 'message.poll_updated',
      session,
    });
    await enqueueBotUpdateInTransaction({
      bot: currentBot,
      type: 'poll.updated',
      sourceEventId: `poll-close:${closed._id}:${closed.version}`,
      sourceConversation: closed.conversation,
      payload: {
        poll_id: String(closed._id),
        message_id: String(closed._id),
        conversation_id: String(closed.conversation),
        counts: aggregate.counts,
        total_voters: aggregate.totalVoters,
        anonymous: aggregate.poll.anonymous !== false,
        closed: true,
      },
      session,
    });
    await BotApiIdempotencyRecord.create([{
      recordId: crypto.randomUUID(),
      bot: currentBot._id,
      method: 'close_poll',
      idempotencyKeyHash: keyHash,
      requestHash,
      tokenCredential: currentCredential._id,
      resourceType: 'poll_close',
      resource: closed._id,
      retentionReviewAt: retentionDate(),
    }], { session });
    return {
      poll: serializeBotPoll(closed),
      idempotentReplay: false,
    };
  });
};
const projectBotPollVoteInTransaction = async ({
  message,
  vote,
  userId,
  session,
}) => {
  if (
    !isChatPhase7FeatureEnabled('botPolls')
    || !message?.botSender
    || !session
  ) {
    return { projected: false };
  }
  const bot = await BotAccount.findOne({
    _id: message.botSender,
    status: 'active',
    allowedScopes: 'updates:read',
  }).session(session);
  if (!bot) return { projected: false };
  const conversation = await Conversation.findOne({
    _id: message.conversation,
    status: 'active',
  }).session(session);
  if (!conversation) return { projected: false };
  try {
    await assertBotTargetAllowed({
      bot,
      userId,
      conversationId: conversation._id,
      conversationType: conversation.type,
      session,
    });
  } catch (error) {
    if (
      error?.code === 'BOT_SANDBOX_TARGET_REQUIRED'
      || error?.code === 'BOT_REVIEW_REQUIRED'
    ) {
      return { projected: false };
    }
    throw error;
  }
  let actor;
  if (conversation.type === 'bot') {
    const directChat = await BotDirectChat.findOne({
      bot: bot._id,
      conversation: conversation._id,
      user: userId,
      status: 'active',
    }).session(session);
    if (!directChat) return { projected: false };
    actor = {
      type: 'bot_scoped_user',
      id: buildBotScopedUserId({
        botId: bot.botId,
        userId,
      }),
      chat_id: directChat.chatId,
    };
  } else if (['group', 'forum'].includes(conversation.type)) {
    const installation = await BotInstallation.findOne({
      bot: bot._id,
      conversation: conversation._id,
      status: 'active',
    }).session(session);
    if (!installation) return { projected: false };
    actor = {
      type: 'group_member',
      id: String(userId),
    };
  } else {
    return { projected: false };
  }
  const aggregate = await aggregatePoll({ message, session });
  const anonymous = aggregate.poll.anonymous !== false;
  const payload = {
    poll_id: String(message._id),
    message_id: String(message._id),
    conversation_id: String(message.conversation),
    counts: aggregate.counts,
    total_voters: aggregate.totalVoters,
    anonymous,
    closed: Boolean(message.pollClosedAt),
    ...(!anonymous ? {
      answer: {
        user: actor,
        option_indexes: [...vote.optionIndexes],
        vote_version: vote.version,
      },
    } : {}),
  };
  const result = await enqueueBotUpdateInTransaction({
    bot,
    type: anonymous ? 'poll.updated' : 'poll.answer_received',
    sourceEventId: `poll-vote:${vote._id}:${vote.version}`,
    sourceConversation: message.conversation,
    payload,
    session,
  });
  return {
    projected: Boolean(result.update),
    anonymous,
  };
};

module.exports = {
  closeBotPoll,
  projectBotPollVoteInTransaction,
  sendBotPoll,
  serializeBotPoll,
};
