#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_CALLBACKS_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_SEARCH_HMAC_SECRET =
  'qa-chat-search-secret-at-least-thirty-two-characters';
process.env.CHAT_BOT_CALLBACK_EXPIRY_SECONDS = '600';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotCallbackQuery = require('../models/BotCallbackQuery');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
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
  sendBotTextMessage,
} = require('../services/botActionService');
const {
  answerBotCallback,
  getBotCallback,
  submitBotCallback,
} = require('../services/botCallbackService');
const {
  removeUserBotDirectChatData,
  startBotDirectChat,
} = require('../services/botDirectChatService');
const {
  installBotInGroup,
} = require('../services/botInstallationService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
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
    throw new Error('Bot callback integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_callback_${runId}_${index}`,
    fullName: `QA Bot Callback ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let botObjectId = null;
  let conversationId = null;
  const groupId = new mongoose.Types.ObjectId();
  let groupConversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qc${runId}bot`,
      displayName: `Callback Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: [
        'updates:read',
        'messages:write',
        'callbacks:answer',
        'groups:read',
        'groups:write',
      ],
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[0]._id,
      label: 'callback lifecycle',
      scopes: [
        'updates:read',
        'messages:write',
        'callbacks:answer',
      ],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write', 'callbacks:answer'],
    });
    const started = await startBotDirectChat({
      username: created.username,
      userId: users[1]._id,
      clientMessageId: `callback-${runId}-start`,
    });
    conversationId = started.chat.conversation_id;

    const sent = await sendBotTextMessage({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `callback-${runId}-markup`,
      conversationId,
      text: 'Choose an action',
      replyMarkup: {
        inline_keyboard: [
          [
            {
              text: 'Approve',
              callback_data: `approve:${runId}`,
            },
            {
              text: 'Reject',
              callback_data: `reject:${runId}`,
            },
          ],
          [
            {
              text: 'Documentation',
              url: 'https://example.com/bot/help',
            },
          ],
        ],
      },
    });
    assert.equal(sent.message.reply_markup.type, 'inline_keyboard');
    const approveButton = sent.message.reply_markup.rows[0][0];
    const rejectButton = sent.message.reply_markup.rows[0][1];
    const urlButton = sent.message.reply_markup.rows[1][0];
    assert.match(
      approveButton.button_id,
      /^[0-9a-f-]{36}$/
    );
    assert.equal(Object.hasOwn(approveButton, 'callback_data'), false);
    assert.equal(urlButton.url, 'https://example.com/bot/help');
    const rawMessage = await Message.collection.findOne({
      _id: new mongoose.Types.ObjectId(sent.message.message_id),
    });
    assert.equal(
      String(rawMessage.botReplyMarkupEncrypted).includes(`approve:${runId}`),
      false
    );

    const submitted = await submitBotCallback({
      messageId: sent.message.message_id,
      actorUserId: users[1]._id,
      buttonId: approveButton.button_id,
      clientInteractionId: `callback-${runId}-click-1`,
    });
    assert.equal(submitted.idempotentReplay, false);
    assert.equal(submitted.callback.status, 'pending');
    const callbackRow = await BotCallbackQuery.findOne({
      callbackQueryId: submitted.callback.callback_query_id,
    }).select('+callbackDataEncrypted +actorUser');
    assert.equal(
      decrypt(callbackRow.callbackDataEncrypted),
      `approve:${runId}`
    );
    const update = await BotUpdate.findOne({
      sourceEventId: `callback-query:${callbackRow.callbackQueryId}`,
    }).select('+payloadEncrypted');
    const payload = JSON.parse(decrypt(update.payloadEncrypted));
    assert.equal(payload.data, `approve:${runId}`);
    assert.equal(payload.from.chat_scoped_id, started.chat.chat_id);
    assert.equal(
      JSON.stringify(payload).includes(String(users[1]._id)),
      false
    );

    const replay = await submitBotCallback({
      messageId: sent.message.message_id,
      actorUserId: users[1]._id,
      buttonId: approveButton.button_id,
      clientInteractionId: `callback-${runId}-click-1`,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(
      replay.callback.callback_query_id,
      submitted.callback.callback_query_id
    );
    await expectCode(
      () => submitBotCallback({
        messageId: sent.message.message_id,
        actorUserId: users[1]._id,
        buttonId: rejectButton.button_id,
        clientInteractionId: `callback-${runId}-click-1`,
      }),
      'BOT_CALLBACK_IDEMPOTENCY_CONFLICT'
    );
    await expectCode(
      () => submitBotCallback({
        messageId: sent.message.message_id,
        actorUserId: users[2]._id,
        buttonId: approveButton.button_id,
        clientInteractionId: `callback-${runId}-unauthorized`,
      }),
      'BOT_CALLBACK_NOT_AUTHORIZED'
    );
    await expectCode(
      () => submitBotCallback({
        messageId: sent.message.message_id,
        actorUserId: users[1]._id,
        buttonId: urlButton.button_id,
        clientInteractionId: `callback-${runId}-url`,
      }),
      'BOT_CALLBACK_BUTTON_NOT_FOUND'
    );

    const answered = await answerBotCallback({
      bot: authenticated.bot,
      credential: authenticated.credential,
      callbackQueryId: submitted.callback.callback_query_id,
      text: 'Approved',
      showAlert: true,
    });
    assert.equal(answered.idempotentReplay, false);
    assert.equal(answered.callback.status, 'answered');
    const answerRow = await BotCallbackQuery.findOne({
      callbackQueryId: submitted.callback.callback_query_id,
    }).select('+answerTextEncrypted');
    assert.equal(decrypt(answerRow.answerTextEncrypted), 'Approved');
    const answerOutbox = await ChatOutboxEvent.findOne({
      eventType: 'bot.callback_answered',
      aggregateId: sent.message.message_id,
    }).select('+payload');
    assert.ok(answerOutbox);
    assert.equal(
      JSON.stringify(answerOutbox.payload).includes('Approved'),
      false
    );
    assert.deepEqual(
      answerOutbox.payload.audienceUserIds,
      [String(users[1]._id)]
    );
    const fetched = await getBotCallback({
      callbackQueryId: submitted.callback.callback_query_id,
      actorUserId: users[1]._id,
    });
    assert.equal(fetched.answer_text, 'Approved');
    assert.equal(fetched.show_alert, true);
    const answerReplay = await answerBotCallback({
      bot: authenticated.bot,
      credential: authenticated.credential,
      callbackQueryId: submitted.callback.callback_query_id,
      text: 'Approved',
      showAlert: true,
    });
    assert.equal(answerReplay.idempotentReplay, true);
    await expectCode(
      () => answerBotCallback({
        bot: authenticated.bot,
        credential: authenticated.credential,
        callbackQueryId: submitted.callback.callback_query_id,
        text: 'Changed',
        showAlert: true,
      }),
      'BOT_CALLBACK_ANSWER_CONFLICT'
    );

    const expiring = await submitBotCallback({
      messageId: sent.message.message_id,
      actorUserId: users[1]._id,
      buttonId: rejectButton.button_id,
      clientInteractionId: `callback-${runId}-click-expired`,
    });
    await BotCallbackQuery.updateOne(
      { callbackQueryId: expiring.callback.callback_query_id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    await expectCode(
      () => answerBotCallback({
        bot: authenticated.bot,
        credential: authenticated.credential,
        callbackQueryId: expiring.callback.callback_query_id,
        text: 'Too late',
      }),
      'BOT_CALLBACK_EXPIRED'
    );
    const expired = await getBotCallback({
      callbackQueryId: expiring.callback.callback_query_id,
      actorUserId: users[1]._id,
    });
    assert.equal(expired.status, 'expired');

    const replyKeyboard = await sendBotTextMessage({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `callback-${runId}-reply-keyboard`,
      conversationId,
      text: 'Choose a text reply',
      replyMarkup: {
        keyboard: [[{ text: 'Help' }, { text: 'Cancel' }]],
        resize_keyboard: true,
        one_time_keyboard: true,
        input_field_placeholder: 'Choose one',
      },
    });
    assert.equal(replyKeyboard.message.reply_markup.type, 'reply_keyboard');
    assert.equal(
      replyKeyboard.message.reply_markup.rows[0][0].action,
      'text'
    );
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `callback-${runId}-bad-url`,
        conversationId,
        text: 'Unsafe URL',
        replyMarkup: {
          inline_keyboard: [[{
            text: 'Unsafe',
            url: 'http://127.0.0.1/internal',
          }]],
        },
      }),
      'BOT_REPLY_MARKUP_INVALID'
    );

    const cleanup = await removeUserBotDirectChatData({
      userId: users[1]._id,
    });
    assert.equal(cleanup.removedChats, 1);
    assert.equal(
      await BotCallbackQuery.countDocuments({
        conversation: conversationId,
      }),
      0
    );

    await Group.create({
      _id: groupId,
      name: `Callback group ${runId}`,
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
    await installBotInGroup({
      groupId,
      actorUserId: users[1]._id,
      botId: created.botId,
      permissions: {
        sendMessages: true,
      },
    });
    const groupMessage = await sendBotTextMessage({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `callback-${runId}-group-markup`,
      conversationId: groupConversationId,
      text: 'Group callback',
      replyMarkup: {
        inline_keyboard: [[{
          text: 'Acknowledge',
          callback_data: `group-ack:${runId}`,
        }]],
      },
    });
    const groupButton = groupMessage.message.reply_markup.rows[0][0];
    const groupCallback = await submitBotCallback({
      messageId: groupMessage.message.message_id,
      actorUserId: users[2]._id,
      buttonId: groupButton.button_id,
      clientInteractionId: `callback-${runId}-group-click`,
    });
    const groupUpdate = await BotUpdate.findOne({
      sourceEventId:
        `callback-query:${groupCallback.callback.callback_query_id}`,
    }).select('+payloadEncrypted');
    const groupPayload = JSON.parse(decrypt(groupUpdate.payloadEncrypted));
    assert.equal(groupPayload.conversation_type, 'group');
    assert.equal(groupPayload.from.user_id, String(users[2]._id));
    await expectCode(
      () => submitBotCallback({
        messageId: groupMessage.message.message_id,
        actorUserId: users[0]._id,
        buttonId: groupButton.button_id,
        clientInteractionId: `callback-${runId}-group-outsider`,
      }),
      'BOT_CALLBACK_NOT_AUTHORIZED'
    );
    const groupAnswer = await answerBotCallback({
      bot: authenticated.bot,
      credential: authenticated.credential,
      callbackQueryId: groupCallback.callback.callback_query_id,
      text: 'Group acknowledged',
    });
    assert.equal(groupAnswer.callback.status, 'answered');

    console.log('encrypted bounded inline/reply keyboard, opaque client buttons, direct/group actor authorization, idempotent callback update, encrypted bot answer, no-content sync outbox, expiry/conflict and direct-chat cleanup integration smoke ok');
  } finally {
    if (groupConversationId) {
      await Promise.all([
        BotCallbackQuery.deleteMany({
          conversation: groupConversationId,
        }),
        BotInstallation.deleteMany({
          conversation: groupConversationId,
        }),
        BotUpdate.deleteMany({
          sourceConversation: groupConversationId,
        }),
        GroupAdminAction.deleteMany({
          conversation: groupConversationId,
        }),
        GroupServiceEvent.deleteMany({
          conversation: groupConversationId,
        }),
        ChatMessageSearchIndex.deleteMany({
          conversation: groupConversationId,
        }),
        ChatOutboxEvent.deleteMany({
          conversation: groupConversationId,
        }),
        Message.deleteMany({
          conversation: groupConversationId,
        }),
        ReadCursor.deleteMany({
          conversation: groupConversationId,
        }),
        ConversationMember.deleteMany({
          conversation: groupConversationId,
        }),
      ]);
      await Conversation.deleteOne({ _id: groupConversationId });
    }
    await Group.deleteOne({ _id: groupId });
    if (conversationId) {
      await Promise.all([
        BotCallbackQuery.deleteMany({ conversation: conversationId }),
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
        BotCallbackQuery.deleteMany({ bot: botObjectId }),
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
  console.error('[bot-callback-integration] Failed:', error);
  process.exitCode = 1;
});
