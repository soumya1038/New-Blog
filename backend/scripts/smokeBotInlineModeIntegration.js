#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_CALLBACKS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INLINE_MODE_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_SEARCH_HMAC_SECRET =
  'qa-chat-search-secret-at-least-thirty-two-characters';
process.env.CHAT_BOT_INLINE_QUERY_EXPIRY_SECONDS = '300';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotCallbackQuery = require('../models/BotCallbackQuery');
const BotInlineQuery = require('../models/BotInlineQuery');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  authenticateBotToken,
  createBot,
  createBotToken,
  updateBot,
} = require('../services/botFoundationService');
const {
  answerBotCallback,
  submitBotCallback,
} = require('../services/botCallbackService');
const {
  answerBotInlineQuery,
  getBotInlineQuery,
  selectBotInlineResult,
  submitBotInlineQuery,
} = require('../services/botInlineQueryService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const {
  sendDirectTextCommand,
} = require('../services/orderedMessageCommandService');
const { decrypt } = require('../utils/encryption');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot inline-mode integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_inline_${runId}_${index}`,
    fullName: `QA Bot Inline ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const groupId = new mongoose.Types.ObjectId();
  let botObjectId = null;
  let directConversationId = null;
  let groupConversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const seed = await sendDirectTextCommand({
      senderId: users[1]._id,
      receiverId: users[2]._id,
      content: 'Direct inline seed',
      clientMessageId: `inline-${runId}-seed`,
    });
    directConversationId = seed.message.conversation;

    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qi${runId}bot`,
      displayName: `Inline Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: [
        'updates:read',
        'inline:query',
        'callbacks:answer',
      ],
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[0]._id,
      label: 'inline lifecycle',
      scopes: [
        'updates:read',
        'inline:query',
        'callbacks:answer',
      ],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['inline:query', 'callbacks:answer'],
    });

    const submitted = await submitBotInlineQuery({
      username: created.username,
      actorUserId: users[1]._id,
      contextConversationId: directConversationId,
      query: 'weather kolkata',
      offset: '',
      clientInteractionId: `inline-${runId}-query-1`,
    });
    assert.equal(submitted.idempotentReplay, false);
    assert.equal(submitted.inlineQuery.status, 'pending');
    const update = await BotUpdate.findOne({
      sourceEventId:
        `inline-query:${submitted.inlineQuery.inline_query_id}`,
    }).select('+payloadEncrypted');
    const updatePayload = JSON.parse(decrypt(update.payloadEncrypted));
    assert.equal(updatePayload.query, 'weather kolkata');
    assert.ok(updatePayload.from.bot_scoped_user_id);
    assert.equal(
      JSON.stringify(updatePayload).includes(String(users[1]._id)),
      false
    );
    const rawQuery = await BotInlineQuery.collection.findOne({
      inlineQueryId: submitted.inlineQuery.inline_query_id,
    });
    assert.equal(
      String(rawQuery.queryEncrypted).includes('weather kolkata'),
      false
    );

    const queryReplay = await submitBotInlineQuery({
      username: created.username.toUpperCase(),
      actorUserId: users[1]._id,
      contextConversationId: directConversationId,
      query: 'weather kolkata',
      clientInteractionId: `inline-${runId}-query-1`,
    });
    assert.equal(queryReplay.idempotentReplay, true);
    await expectCode(
      () => submitBotInlineQuery({
        username: created.username,
        actorUserId: users[1]._id,
        contextConversationId: directConversationId,
        query: 'different query',
        clientInteractionId: `inline-${runId}-query-1`,
      }),
      'BOT_INLINE_IDEMPOTENCY_CONFLICT'
    );
    await expectCode(
      () => submitBotInlineQuery({
        username: created.username,
        actorUserId: users[0]._id,
        contextConversationId: directConversationId,
        query: 'outsider',
        clientInteractionId: `inline-${runId}-outsider`,
      }),
      'BOT_INLINE_CONTEXT_NOT_AUTHORIZED'
    );

    const results = [
      {
        id: 'current_weather',
        type: 'article',
        title: 'Current weather',
        description: 'Current conditions',
        message_text: 'Kolkata: clear, 30 C',
        reply_markup: {
          inline_keyboard: [[{
            text: 'Refresh',
            callback_data: `refresh:${runId}`,
          }]],
        },
      },
      {
        id: 'forecast',
        type: 'article',
        title: 'Forecast',
        description: 'Tomorrow',
        message_text: 'Tomorrow: scattered rain',
      },
    ];
    const answered = await answerBotInlineQuery({
      bot: authenticated.bot,
      credential: authenticated.credential,
      inlineQueryId: submitted.inlineQuery.inline_query_id,
      results,
      nextOffset: 'page_2',
      cacheTimeSeconds: 30,
      isPersonal: true,
    });
    assert.equal(answered.idempotentReplay, false);
    assert.equal(answered.inlineQuery.results.length, 2);
    const refreshButton =
      answered.inlineQuery.results[0].reply_markup.rows[0][0];
    assert.equal(Object.hasOwn(refreshButton, 'callback_data'), false);
    const rawAnswered = await BotInlineQuery.collection.findOne({
      inlineQueryId: submitted.inlineQuery.inline_query_id,
    });
    assert.equal(
      String(rawAnswered.resultsEncrypted).includes('Kolkata'),
      false
    );
    const answerOutbox = await ChatOutboxEvent.findOne({
      eventType: 'bot.inline_query_answered',
      aggregateId: rawAnswered._id,
    }).select('+payload');
    assert.equal(answerOutbox.aggregateType, 'bot');
    assert.equal(
      JSON.stringify(answerOutbox.payload).includes('Kolkata'),
      false
    );
    const answerReplay = await answerBotInlineQuery({
      bot: authenticated.bot,
      credential: authenticated.credential,
      inlineQueryId: submitted.inlineQuery.inline_query_id,
      results,
      nextOffset: 'page_2',
      cacheTimeSeconds: 30,
      isPersonal: true,
    });
    assert.equal(answerReplay.idempotentReplay, true);
    await expectCode(
      () => answerBotInlineQuery({
        bot: authenticated.bot,
        credential: authenticated.credential,
        inlineQueryId: submitted.inlineQuery.inline_query_id,
        results,
        nextOffset: 'changed',
        cacheTimeSeconds: 30,
        isPersonal: true,
      }),
      'BOT_INLINE_ANSWER_CONFLICT'
    );
    const fetched = await getBotInlineQuery({
      inlineQueryId: submitted.inlineQuery.inline_query_id,
      actorUserId: users[1]._id,
    });
    assert.equal(fetched.query, 'weather kolkata');
    assert.equal(fetched.results[0].message_text, 'Kolkata: clear, 30 C');

    const selected = await selectBotInlineResult({
      inlineQueryId: submitted.inlineQuery.inline_query_id,
      actorUserId: users[1]._id,
      resultId: 'current_weather',
      clientMessageId: `inline-${runId}-selection-1`,
    });
    assert.equal(selected.idempotentReplay, false);
    assert.equal(selected.message.sender.type, 'user');
    assert.equal(selected.message.via_bot.bot_id, created.botId);
    assert.equal(selected.message.inline_result_id, 'current_weather');
    assert.equal(selected.message.text, 'Kolkata: clear, 30 C');
    const storedSelection = await Message.findById(
      selected.message.message_id
    ).select('+botReplyMarkupEncrypted');
    assert.equal(String(storedSelection.sender), String(users[1]._id));
    assert.equal(String(storedSelection.receiver), String(users[2]._id));
    assert.equal(String(storedSelection.viaBot), String(botObjectId));
    assert.equal(storedSelection.viaBotAuthor.automated, true);
    assert.ok(storedSelection.botReplyMarkupEncrypted);
    const selectedReplay = await selectBotInlineResult({
      inlineQueryId: submitted.inlineQuery.inline_query_id,
      actorUserId: users[1]._id,
      resultId: 'current_weather',
      clientMessageId: `inline-${runId}-selection-1`,
    });
    assert.equal(selectedReplay.idempotentReplay, true);
    assert.equal(
      selectedReplay.message.message_id,
      selected.message.message_id
    );
    await expectCode(
      () => selectBotInlineResult({
        inlineQueryId: submitted.inlineQuery.inline_query_id,
        actorUserId: users[1]._id,
        resultId: 'forecast',
        clientMessageId: `inline-${runId}-selection-2`,
      }),
      'BOT_INLINE_SELECTION_CONFLICT'
    );

    const callback = await submitBotCallback({
      messageId: selected.message.message_id,
      actorUserId: users[2]._id,
      buttonId: refreshButton.button_id,
      clientInteractionId: `inline-${runId}-callback`,
    });
    const callbackUpdate = await BotUpdate.findOne({
      sourceEventId:
        `callback-query:${callback.callback.callback_query_id}`,
    }).select('+payloadEncrypted');
    const callbackPayload = JSON.parse(
      decrypt(callbackUpdate.payloadEncrypted)
    );
    assert.equal(callbackPayload.data, `refresh:${runId}`);
    assert.ok(callbackPayload.from.bot_scoped_user_id);
    const callbackAnswer = await answerBotCallback({
      bot: authenticated.bot,
      credential: authenticated.credential,
      callbackQueryId: callback.callback.callback_query_id,
      text: 'Refreshed',
    });
    assert.equal(callbackAnswer.callback.status, 'answered');

    const expiring = await submitBotInlineQuery({
      username: created.username,
      actorUserId: users[1]._id,
      contextConversationId: directConversationId,
      query: 'will expire',
      clientInteractionId: `inline-${runId}-expire`,
    });
    await BotInlineQuery.updateOne(
      { inlineQueryId: expiring.inlineQuery.inline_query_id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    await expectCode(
      () => answerBotInlineQuery({
        bot: authenticated.bot,
        credential: authenticated.credential,
        inlineQueryId: expiring.inlineQuery.inline_query_id,
        results: [],
      }),
      'BOT_INLINE_QUERY_EXPIRED'
    );
    await expectCode(
      () => answerBotInlineQuery({
        bot: authenticated.bot,
        credential: authenticated.credential,
        inlineQueryId: expiring.inlineQuery.inline_query_id,
        results: [],
        isPersonal: false,
      }),
      'BOT_INLINE_SHARED_CACHE_DISABLED'
    );

    await Group.create({
      _id: groupId,
      name: `Inline group ${runId}`,
      createdBy: users[1]._id,
      owner: users[1]._id,
      members: [users[1]._id, users[2]._id],
      admins: [users[1]._id],
      coAdmins: [],
    });
    await reconcileNormalizedGroupState({ groupId });
    const groupConversation = await Conversation.findOne({
      legacyGroup: groupId,
    });
    groupConversationId = groupConversation._id;
    const groupQuery = await submitBotInlineQuery({
      username: created.username,
      actorUserId: users[2]._id,
      contextConversationId: groupConversationId,
      query: 'group result',
      clientInteractionId: `inline-${runId}-group-query`,
    });
    await answerBotInlineQuery({
      bot: authenticated.bot,
      credential: authenticated.credential,
      inlineQueryId: groupQuery.inlineQuery.inline_query_id,
      results: [{
        id: 'group_share',
        title: 'Group share',
        message_text: 'Shared through inline mode',
      }],
    });
    const groupSelection = await selectBotInlineResult({
      inlineQueryId: groupQuery.inlineQuery.inline_query_id,
      actorUserId: users[2]._id,
      resultId: 'group_share',
      clientMessageId: `inline-${runId}-group-select`,
    });
    const storedGroupSelection = await Message.findById(
      groupSelection.message.message_id
    );
    assert.equal(String(storedGroupSelection.group), String(groupId));
    assert.equal(String(storedGroupSelection.sender), String(users[2]._id));
    assert.equal(String(storedGroupSelection.viaBot), String(botObjectId));
    const groupOutbox = await ChatOutboxEvent.findOne({
      aggregateId: storedGroupSelection._id,
    });
    assert.equal(
      groupOutbox.audienceType,
      'active_conversation_members'
    );

    console.log('encrypted bot-scoped inline query, personal bounded results, answer replay/conflict, direct/group authorized via-bot selection, immutable attribution, inline callback, expiry and no-content sync outbox integration smoke ok');
  } finally {
    const conversationIds = [
      directConversationId,
      groupConversationId,
    ].filter(Boolean);
    if (conversationIds.length) {
      await Promise.all([
        BotCallbackQuery.deleteMany({
          conversation: { $in: conversationIds },
        }),
        BotInlineQuery.deleteMany({
          contextConversation: { $in: conversationIds },
        }),
        BotUpdate.deleteMany({
          sourceConversation: { $in: conversationIds },
        }),
        GroupAdminAction.deleteMany({
          conversation: { $in: conversationIds },
        }),
        GroupServiceEvent.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ChatMessageSearchIndex.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ChatOutboxEvent.deleteMany({
          conversation: { $in: conversationIds },
        }),
        Message.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }),
      ]);
      await Conversation.deleteMany({
        _id: { $in: conversationIds },
      });
    }
    await Group.deleteOne({ _id: groupId });
    if (botObjectId) {
      await Promise.all([
        BotCallbackQuery.deleteMany({ bot: botObjectId }),
        BotInlineQuery.deleteMany({ bot: botObjectId }),
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotAuditEvent.deleteMany({ bot: botObjectId }),
        BotTokenCredential.deleteMany({ bot: botObjectId }),
        BotTeamMember.deleteMany({ bot: botObjectId }),
      ]);
      await BotAccount.deleteOne({ _id: botObjectId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-inline-mode-integration] Failed:', error);
  process.exitCode = 1;
});
