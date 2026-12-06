#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED = 'true';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_SEARCH_HMAC_SECRET =
  'qa-chat-search-secret-at-least-thirty-two-characters';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotDirectChat = require('../models/BotDirectChat');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const User = require('../models/User');
const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
const {
  authenticateBotToken,
  createBot,
  createBotToken,
  updateBot,
} = require('../services/botFoundationService');
const {
  sendBotTextMessage,
} = require('../services/botActionService');
const {
  listBotDirectMessages,
  removeUserBotDirectChatData,
  resolveBotDeepLink,
  sendUserBotTextMessage,
  startBotDirectChat,
  stopBotDirectChat,
} = require('../services/botDirectChatService');
const { decrypt } = require('../utils/encryption');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const loadUpdatePayload = async query => {
  const update = await BotUpdate.findOne(query)
    .select('+payloadEncrypted')
    .sort({ sequence: -1 });
  return {
    update,
    payload: update ? JSON.parse(decrypt(update.payloadEncrypted)) : null,
  };
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot direct-chat integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const owner = {
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_direct_owner_${runId}`,
    fullName: 'QA Bot Direct Owner',
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const user = {
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_direct_user_${runId}`,
    fullName: 'QA Bot Direct User',
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let botObjectId = null;
  let conversationId = null;

  try {
    await User.collection.insertMany([owner, user], { ordered: true });
    const created = await createBot({
      ownerUserId: owner._id,
      username: `qd${runId}bot`,
      displayName: `Direct Bot ${runId}`,
      description: 'Direct chat integration bot',
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    await updateBot({
      botId: created.botId,
      userId: owner._id,
      expectedVersion: 0,
      allowedScopes: [
        'updates:read',
        'messages:write',
      ],
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: owner._id,
      label: 'direct reply',
      scopes: ['messages:write', 'updates:read'],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write'],
    });

    const descriptor = await resolveBotDeepLink({
      username: created.username,
      startParameter: `campaign_${runId}`,
    });
    assert.equal(descriptor.requires_user_confirmation, true);
    assert.equal(descriptor.bot.automated, true);
    assert.equal(
      descriptor.app_path,
      `/bot/${created.username}?start=campaign_${runId}`
    );
    await expectCode(
      () => resolveBotDeepLink({
        username: created.username,
        startParameter: 'contains spaces',
      }),
      'BOT_START_PARAMETER_INVALID'
    );

    const started = await startBotDirectChat({
      username: created.username,
      userId: user._id,
      startParameter: `campaign_${runId}`,
      clientMessageId: `direct-${runId}-start`,
    });
    conversationId = started.chat.conversation_id;
    assert.equal(started.idempotentReplay, false);
    assert.equal(started.chat.status, 'active');
    assert.equal(started.chat.bot.automated, true);
    assert.equal(started.message.text, `/start campaign_${runId}`);
    const conversation = await Conversation.findById(conversationId)
      .select('+directKey');
    assert.equal(conversation.type, 'bot');
    assert.match(conversation.directKey, /^bot:v1:[0-9a-f]{64}$/);
    assert.equal(
      await ConversationMember.countDocuments({
        conversation: conversationId,
        user: user._id,
        status: 'active',
      }),
      1
    );
    const chat = await BotDirectChat.findOne({
      conversation: conversationId,
    }).select('+user');
    assert.equal(String(chat.user), String(user._id));

    let updateResult = await loadUpdatePayload({
      bot: botObjectId,
      sourceConversation: conversationId,
      type: 'command.received',
    });
    assert.ok(updateResult.update);
    assert.equal(updateResult.payload.command, 'start');
    assert.equal(updateResult.payload.arguments, `campaign_${runId}`);
    assert.equal(updateResult.payload.chat_id, chat.chatId);
    assert.equal(updateResult.payload.from.chat_scoped_id, chat.chatId);
    assert.equal(
      JSON.stringify(updateResult.payload).includes(String(user._id)),
      false
    );

    const startReplay = await startBotDirectChat({
      username: created.username,
      userId: user._id,
      startParameter: `campaign_${runId}`,
      clientMessageId: `direct-${runId}-start`,
    });
    assert.equal(startReplay.idempotentReplay, true);
    assert.equal(startReplay.message.message_id, started.message.message_id);
    assert.equal(
      await BotUpdate.countDocuments({
        bot: botObjectId,
        sourceConversation: conversationId,
        type: 'command.received',
      }),
      1
    );
    await expectCode(
      () => startBotDirectChat({
        username: created.username,
        userId: user._id,
        startParameter: 'different_payload',
        clientMessageId: `direct-${runId}-start`,
      }),
      'BOT_CHAT_IDEMPOTENCY_CONFLICT'
    );

    const userMessage = await sendUserBotTextMessage({
      chatId: chat.chatId,
      userId: user._id,
      text: 'Hello direct bot',
      clientMessageId: `direct-${runId}-user-1`,
    });
    assert.equal(userMessage.idempotentReplay, false);
    updateResult = await loadUpdatePayload({
      bot: botObjectId,
      sourceEventId: `message:${userMessage.message.message_id}:message.created`,
    });
    assert.equal(updateResult.payload.text, 'Hello direct bot');
    assert.equal(updateResult.payload.conversation_type, 'private');

    const replyCommand = {
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `direct-${runId}-bot-1`,
      conversationId,
      text: 'Automated direct reply',
    };
    const botReply = await sendBotTextMessage(replyCommand);
    assert.equal(botReply.message.sender.type, 'bot');
    assert.equal(botReply.message.text, 'Automated direct reply');
    const directOutbox = await ChatOutboxEvent.findOne({
      aggregateId: botReply.message.message_id,
    }).select('+payload');
    assert.equal(directOutbox.audienceType, 'explicit');
    assert.deepEqual(
      directOutbox.payload.audienceUserIds,
      [String(user._id)]
    );
    assert.equal(
      await BotUpdate.countDocuments({
        bot: botObjectId,
        sourceEventId: `message:${botReply.message.message_id}:message.created`,
      }),
      0
    );

    const history = await listBotDirectMessages({
      chatId: chat.chatId,
      userId: user._id,
      limit: 20,
    });
    assert.equal(history.messages.length, 3);
    assert.deepEqual(
      history.messages.map(message => message.sequence),
      [1, 2, 3]
    );
    assert.equal(history.messages[2].sender.automated, true);
    const continuation = await listBotDirectMessages({
      chatId: chat.chatId,
      userId: user._id,
      beforeSequence: history.messages[2].sequence,
    });
    assert.deepEqual(continuation.messages.map(message => message.sequence), [1, 2]);
    await expectCode(() => listBotDirectMessages({
      chatId: chat.chatId,
      userId: owner._id,
    }), 'BOT_DIRECT_CHAT_NOT_FOUND');
    const historyMetrics = getChatOperationalSnapshot().records;
    for (const page of ['first', 'continuation']) {
      const record = historyMetrics.find(item => item.operation === `bot_history_${page}_page`);
      assert.equal(record.outcomes.success, 1);
      assert.equal(record.outcomes.client_error, page === 'first' ? 1 : 0);
      assert.equal(record.eligible_availability_percent, 100);
    }
    assert.ok(!JSON.stringify(historyMetrics).includes(chat.chatId));

    const stopped = await stopBotDirectChat({
      chatId: chat.chatId,
      userId: user._id,
      expectedVersion: 0,
    });
    assert.equal(stopped.status, 'stopped');
    await expectCode(() => sendBotTextMessage(replyCommand), 'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED');
    await expectCode(
      () => sendUserBotTextMessage({
        chatId: chat.chatId,
        userId: user._id,
        text: 'Must be stopped',
        clientMessageId: `direct-${runId}-stopped-user`,
      }),
      'BOT_DIRECT_CHAT_NOT_FOUND'
    );
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `direct-${runId}-stopped-bot`,
        conversationId,
        text: 'Must be stopped',
      }),
      'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
    );

    const restarted = await startBotDirectChat({
      username: created.username,
      userId: user._id,
      startParameter: '',
      clientMessageId: `direct-${runId}-restart`,
    });
    assert.equal(restarted.chat.status, 'active');
    assert.equal(restarted.chat.version, 2);
    assert.equal(restarted.message.text, '/start');

    const cleanup = await removeUserBotDirectChatData({
      userId: user._id,
    });
    assert.equal(cleanup.removedChats, 1);
    assert.equal(
      await BotDirectChat.countDocuments({ conversation: conversationId }),
      0
    );
    assert.equal(
      await Conversation.countDocuments({ _id: conversationId }),
      0
    );
    assert.equal(
      await Message.countDocuments({ conversation: conversationId }),
      0
    );
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({
        conversation: conversationId,
      }),
      0
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({ conversation: conversationId }),
      0
    );
    assert.equal(
      await BotUpdate.countDocuments({
        sourceConversation: conversationId,
      }),
      0
    );
    assert.equal(
      await BotApiIdempotencyRecord.countDocuments({
        bot: botObjectId,
      }),
      0
    );

    console.log('consentful direct bot start/deep-link, bot-scoped user identity, atomic ordered user updates, idempotent replay/conflict, explicit bot reply, stop/restart and account cleanup integration smoke ok');
  } finally {
    if (conversationId) {
      await Promise.all([
        BotDirectChat.deleteMany({ conversation: conversationId }),
        BotUpdate.deleteMany({ sourceConversation: conversationId }),
        ChatMessageSearchIndex.deleteMany({ conversation: conversationId }),
        ChatOutboxEvent.deleteMany({ conversation: conversationId }),
        Message.deleteMany({ conversation: conversationId }),
        ConversationMember.deleteMany({ conversation: conversationId }),
      ]);
      await Conversation.deleteOne({ _id: conversationId });
    }
    if (botObjectId) {
      await Promise.all([
        BotApiIdempotencyRecord.deleteMany({ bot: botObjectId }),
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotAuditEvent.deleteMany({ bot: botObjectId }),
        BotTokenCredential.deleteMany({ bot: botObjectId }),
        BotTeamMember.deleteMany({ bot: botObjectId }),
      ]);
      await BotAccount.deleteOne({ _id: botObjectId });
    }
    await User.deleteMany({ _id: { $in: [owner._id, user._id] } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-direct-chat-integration] Failed:', error);
  process.exitCode = 1;
});
