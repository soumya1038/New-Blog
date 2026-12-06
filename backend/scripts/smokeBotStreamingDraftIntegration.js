#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED = 'true';
process.env.CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS = '30';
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
const BotDraftMutation = require('../models/BotDraftMutation');
const BotMessageDraft = require('../models/BotMessageDraft');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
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
  removeUserBotDirectChatData,
  startBotDirectChat,
  stopBotDirectChat,
} = require('../services/botDirectChatService');
const {
  cancelBotStreamingDraft,
  finalizeBotStreamingDraft,
  getBotStreamingDraft,
  updateBotStreamingDraft,
} = require('../services/botStreamingDraftService');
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
    throw new Error('Bot streaming-draft integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_draft_${runId}_${index}`,
    fullName: `QA Bot Draft ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let botObjectId = null;
  let conversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qd${runId}bot`,
      displayName: `Draft Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    const scopes = ['updates:read', 'messages:write'];
    await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: scopes,
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[0]._id,
      label: 'streaming draft lifecycle',
      scopes,
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write'],
    });
    const direct = await startBotDirectChat({
      username: created.username,
      userId: users[1]._id,
      clientMessageId: `draft-${runId}-start`,
    });
    conversationId = direct.chat.conversation_id;

    const first = await updateBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-update-1`,
      developerDraftKey: 'answer-stream',
      conversationId,
      text: 'Hel',
      expectedVersion: null,
    });
    assert.equal(first.idempotentReplay, false);
    assert.equal(first.draft.status, 'active');
    assert.equal(first.draft.version, 1);
    assert.equal(Object.hasOwn(first.draft, 'text'), false);
    const storedFirst = await BotMessageDraft.findOne({
      draftId: first.draft.draft_id,
    }).select('+textEncrypted +contentHash +audienceUser');
    assert.equal(String(storedFirst.textEncrypted).includes('Hel'), false);
    assert.equal(decrypt(storedFirst.textEncrypted), 'Hel');
    const firstOutbox = await ChatOutboxEvent.findOne({
      aggregateId: storedFirst._id,
      eventType: 'bot.message_draft_changed',
    }).select('+payload');
    assert.equal(
      JSON.stringify(firstOutbox.payload).includes('Hel'),
      false
    );
    const visible = await getBotStreamingDraft({
      draftId: first.draft.draft_id,
      userId: users[1]._id,
    });
    assert.equal(visible.text, 'Hel');
    await expectCode(
      () => getBotStreamingDraft({
        draftId: first.draft.draft_id,
        userId: users[2]._id,
      }),
      'BOT_DRAFT_NOT_FOUND'
    );
    const firstReplay = await updateBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-update-1`,
      developerDraftKey: 'answer-stream',
      conversationId,
      text: 'Hel',
      expectedVersion: null,
    });
    assert.equal(firstReplay.idempotentReplay, true);
    assert.equal(firstReplay.draft.version, 1);
    await expectCode(
      () => updateBotStreamingDraft({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `draft-${runId}-update-1`,
        developerDraftKey: 'answer-stream',
        conversationId,
        text: 'Changed',
        expectedVersion: null,
      }),
      'BOT_IDEMPOTENCY_CONFLICT'
    );

    const second = await updateBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-update-2`,
      developerDraftKey: 'answer-stream',
      conversationId,
      text: 'Hello',
      expectedVersion: 1,
    });
    assert.equal(second.draft.version, 2);
    assert.equal(
      (await getBotStreamingDraft({
        draftId: first.draft.draft_id,
        userId: users[1]._id,
      })).text,
      'Hello'
    );
    await expectCode(
      () => updateBotStreamingDraft({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `draft-${runId}-stale`,
        developerDraftKey: 'answer-stream',
        conversationId,
        text: 'Stale update',
        expectedVersion: 1,
      }),
      'BOT_DRAFT_VERSION_CONFLICT'
    );

    const finalized = await finalizeBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-finalize`,
      developerDraftKey: 'answer-stream',
      conversationId,
      expectedVersion: 2,
      text: 'Hello world',
    });
    assert.equal(finalized.idempotentReplay, false);
    assert.equal(finalized.draft.status, 'finalized');
    assert.equal(finalized.draft.version, 3);
    assert.equal(finalized.message.text, 'Hello world');
    assert.equal(finalized.message.sender.automated, true);
    const finalMessage = await Message.findById(
      finalized.message.message_id
    );
    assert.equal(finalMessage.sender, null);
    assert.equal(String(finalMessage.botSender), String(botObjectId));
    assert.equal(decrypt(finalMessage.content), 'Hello world');
    const finalizeReplay = await finalizeBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-finalize`,
      developerDraftKey: 'answer-stream',
      conversationId,
      expectedVersion: 2,
      text: 'Hello world',
    });
    assert.equal(finalizeReplay.idempotentReplay, true);
    assert.equal(
      finalizeReplay.message.message_id,
      finalized.message.message_id
    );
    const finalizedVisible = await getBotStreamingDraft({
      draftId: first.draft.draft_id,
      userId: users[1]._id,
    });
    assert.equal(finalizedVisible.status, 'finalized');
    assert.equal(Object.hasOwn(finalizedVisible, 'text'), false);

    const cancellable = await updateBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-cancel-create`,
      developerDraftKey: 'cancel-stream',
      conversationId,
      text: 'This will disappear',
    });
    const cancelled = await cancelBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-cancel`,
      developerDraftKey: 'cancel-stream',
      conversationId,
      expectedVersion: cancellable.draft.version,
    });
    assert.equal(cancelled.draft.status, 'cancelled');
    assert.equal(cancelled.draft.version, 2);
    const cancelReplay = await cancelBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-cancel`,
      developerDraftKey: 'cancel-stream',
      conversationId,
      expectedVersion: cancellable.draft.version,
    });
    assert.equal(cancelReplay.idempotentReplay, true);

    const expiring = await updateBotStreamingDraft({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `draft-${runId}-expire-create`,
      developerDraftKey: 'expire-stream',
      conversationId,
      text: 'Temporary partial answer',
    });
    await BotMessageDraft.updateOne(
      { draftId: expiring.draft.draft_id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    const expiredVisible = await getBotStreamingDraft({
      draftId: expiring.draft.draft_id,
      userId: users[1]._id,
    });
    assert.equal(expiredVisible.status, 'expired');
    assert.equal(Object.hasOwn(expiredVisible, 'text'), false);
    await expectCode(
      () => updateBotStreamingDraft({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `draft-${runId}-expire-update`,
        developerDraftKey: 'expire-stream',
        conversationId,
        text: 'Too late',
        expectedVersion: 1,
      }),
      'BOT_DRAFT_UNAVAILABLE'
    );

    await stopBotDirectChat({
      chatId: direct.chat.chat_id,
      userId: users[1]._id,
      expectedVersion: direct.chat.version,
    });
    await expectCode(
      () => updateBotStreamingDraft({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `draft-${runId}-stopped`,
        developerDraftKey: 'stopped-stream',
        conversationId,
        text: 'Must not appear',
      }),
      'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
    );
    const cleanup = await removeUserBotDirectChatData({
      userId: users[1]._id,
    });
    assert.equal(cleanup.removedChats, 1);
    assert.equal(
      await BotMessageDraft.countDocuments({
        conversation: conversationId,
      }),
      0
    );
    assert.equal(
      await BotDraftMutation.countDocuments({ bot: botObjectId }),
      0
    );

    console.log('encrypted private bot streaming draft create/update, exact mutation replay/conflict, optimistic stale refusal, authorized no-store fetch, content-free sync, finalize-to-message, cancel, expiry, stop cutoff and account cleanup integration smoke ok');
  } finally {
    if (conversationId) {
      const messages = await Message.find({
        conversation: conversationId,
      }).select('_id').lean();
      const messageIds = messages.map(message => message._id);
      const drafts = await BotMessageDraft.find({
        conversation: conversationId,
      }).select('_id').lean();
      await Promise.all([
        BotDraftMutation.deleteMany({
          draft: { $in: drafts.map(draft => draft._id) },
        }),
        BotMessageDraft.deleteMany({
          conversation: conversationId,
        }),
        BotApiIdempotencyRecord.deleteMany({
          resource: { $in: messageIds },
        }),
        BotUpdate.deleteMany({
          sourceConversation: conversationId,
        }),
        ChatMessageSearchIndex.deleteMany({
          conversation: conversationId,
        }),
        ChatOutboxEvent.deleteMany({
          conversation: conversationId,
        }),
        ReadCursor.deleteMany({
          conversation: conversationId,
        }),
        ConversationMember.deleteMany({
          conversation: conversationId,
        }),
      ]);
      await Message.deleteMany({ conversation: conversationId });
      await BotDirectChat.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    if (botObjectId) {
      await Promise.all([
        BotDraftMutation.deleteMany({ bot: botObjectId }),
        BotMessageDraft.deleteMany({ bot: botObjectId }),
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotApiIdempotencyRecord.deleteMany({ bot: botObjectId }),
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
  console.error('[bot-streaming-draft-integration] Failed:', error);
  process.exitCode = 1;
});
