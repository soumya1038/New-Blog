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
const BotInstallation = require('../models/BotInstallation');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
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
  revokeBotToken,
  updateBot,
} = require('../services/botFoundationService');
const {
  sendBotTextMessage,
} = require('../services/botActionService');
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
    throw new Error('Bot action integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_action_${runId}_${index}`,
    fullName: `QA Bot Action ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const groupId = new mongoose.Types.ObjectId();
  let conversationId = null;
  let botObjectId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    await Group.create({
      _id: groupId,
      name: `Bot action ${runId}`,
      createdBy: users[0]._id,
      owner: users[0]._id,
      members: [users[0]._id, users[1]._id],
      admins: [users[0]._id],
      coAdmins: [],
    });
    await reconcileNormalizedGroupState({ groupId });
    const conversation = await Conversation.findOne({ legacyGroup: groupId });
    conversationId = conversation._id;

    const created = await createBot({
      ownerUserId: users[2]._id,
      username: `qa${runId}bot`,
      displayName: `Action Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    const scopedBot = await updateBot({
      botId: created.botId,
      userId: users[2]._id,
      expectedVersion: 0,
      allowedScopes: [
        'updates:read',
        'messages:write',
        'groups:read',
        'groups:write',
      ],
    });
    const installation = await installBotInGroup({
      groupId,
      actorUserId: users[0]._id,
      botId: created.botId,
      permissions: {
        sendMessages: true,
      },
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[2]._id,
      label: 'message sender',
      scopes: ['messages:write'],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write'],
    });
    await BotUpdate.deleteMany({ bot: botObjectId });

    const textCommand = {
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `send-${runId}-1`,
      conversationId,
      text: 'Automated integration response',
    };
    const first = await sendBotTextMessage(textCommand);
    assert.equal(first.idempotentReplay, false);
    assert.equal(first.message.sender.type, 'bot');
    assert.equal(first.message.sender.bot_id, created.botId);
    assert.equal(first.message.sender.automated, true);
    assert.equal(first.message.text, 'Automated integration response');

    const storedMessage = await Message.findById(first.message.message_id);
    assert.equal(storedMessage.sender, null);
    assert.equal(storedMessage.senderType, 'bot');
    assert.equal(String(storedMessage.botSender), String(botObjectId));
    assert.equal(storedMessage.botAuthor.botId, created.botId);
    assert.equal(storedMessage.botAuthor.automated, true);
    assert.equal(decrypt(storedMessage.content), 'Automated integration response');
    assert.ok(Number.isSafeInteger(storedMessage.sequence));

    const searchProjection = await ChatMessageSearchIndex.findOne({
      message: storedMessage._id,
    });
    assert.ok(searchProjection);
    assert.equal(searchProjection.sender, null);
    assert.equal(searchProjection.senderType, 'bot');
    assert.equal(String(searchProjection.botSender), String(botObjectId));
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateType: 'message',
        aggregateId: storedMessage._id,
        eventType: 'message.created',
      }),
      1
    );
    assert.equal(
      await BotApiIdempotencyRecord.countDocuments({
        bot: botObjectId,
        resource: storedMessage._id,
      }),
      1
    );
    assert.equal(await BotUpdate.countDocuments({ bot: botObjectId }), 0);

    const replay = await sendBotTextMessage(textCommand);
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.message.message_id, first.message.message_id);
    assert.equal(
      await Message.countDocuments({
        botSender: botObjectId,
        conversation: conversationId,
      }),
      1
    );
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `send-${runId}-1`,
        conversationId,
        text: 'A different payload',
      }),
      'BOT_IDEMPOTENCY_CONFLICT'
    );
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: '',
        conversationId,
        text: 'Missing key',
      }),
      'BOT_IDEMPOTENCY_KEY_INVALID'
    );

    const disabled = await installBotInGroup({
      groupId,
      actorUserId: users[0]._id,
      botId: created.botId,
      permissions: {
        sendMessages: false,
      },
      expectedVersion: installation.version,
    });
    await expectCode(() => sendBotTextMessage(textCommand), 'BOT_INSTALLATION_SEND_PERMISSION_REQUIRED');
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `send-${runId}-disabled`,
        conversationId,
        text: 'Permission must be rechecked',
      }),
      'BOT_INSTALLATION_SEND_PERMISSION_REQUIRED'
    );
    await installBotInGroup({
      groupId,
      actorUserId: users[0]._id,
      botId: created.botId,
      permissions: {
        sendMessages: true,
      },
      expectedVersion: disabled.version,
    });

    const topic = await ConversationTopic.create({
      conversation: conversationId, legacyGroup: groupId, key: crypto.randomUUID(), title: 'Retry fixture',
      createdBy: users[0]._id, updatedBy: users[0]._id,
    });
    const topicCommand = { ...textCommand, topicId: topic._id, idempotencyKey: `send-${runId}-topic` };
    const topicSend = await sendBotTextMessage(topicCommand);
    const topicReplay = await sendBotTextMessage(topicCommand);
    assert.equal(topicReplay.idempotentReplay, true);
    assert.equal(topicReplay.message.message_id, topicSend.message.message_id);
    const topicScope = { _id: topic._id, conversation: conversationId };
    await ConversationTopic.updateOne(topicScope, { $set: { status: 'closed' } });
    await expectCode(() => sendBotTextMessage(topicCommand), 'BOT_TOPIC_SEND_PERMISSION_REQUIRED');
    const afterRetry = await ConversationTopic.findOne(topicScope).select('lastSequence messageCount').lean();
    assert.equal(afterRetry.lastSequence, 1);
    assert.equal(afterRetry.messageCount, 1);
    assert.equal((await Conversation.findById(conversationId).select('lastSequence').lean()).lastSequence, topicSend.message.sequence);

    await Message.updateOne({ _id: storedMessage._id, conversation: conversationId }, { $set: { deletedForEveryone: true } });
    await expectCode(() => sendBotTextMessage(textCommand), 'BOT_IDEMPOTENCY_RESOURCE_MISSING');

    const revocable = await createBotToken({
      botId: created.botId,
      userId: users[2]._id,
      label: 'revocation check',
      scopes: ['messages:write'],
      ttlDays: 7,
    });
    const authenticatedBeforeRevoke = await authenticateBotToken({
      authorization: `Bearer ${revocable.token}`,
      requiredScopes: ['messages:write'],
    });
    await revokeBotToken({
      botId: created.botId,
      tokenId: revocable.tokenId,
      userId: users[2]._id,
      reason: 'Integration revocation check',
    });
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticatedBeforeRevoke.bot,
        credential: authenticatedBeforeRevoke.credential,
        idempotencyKey: `send-${runId}-revoked`,
        conversationId,
        text: 'Revoked credentials cannot race a send',
      }),
      'BOT_TOKEN_INVALID'
    );

    await updateBot({
      botId: created.botId,
      userId: users[2]._id,
      expectedVersion: scopedBot.version,
      allowedScopes: [
        'updates:read',
        'groups:read',
        'groups:write',
      ],
    });
    await expectCode(
      () => sendBotTextMessage({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `send-${runId}-scope-reduced`,
        conversationId,
        text: 'Scope reductions must take effect immediately',
      }),
      'BOT_ACTION_SCOPE_REQUIRED'
    );

    const receipt = await BotApiIdempotencyRecord.findOne({
      resource: storedMessage._id,
    }).select('+tokenCredential');
    assert.match(receipt.idempotencyKeyHash, /^[0-9a-f]{64}$/);
    assert.match(receipt.requestHash, /^[0-9a-f]{64}$/);
    assert.notEqual(
      receipt.requestHash,
      crypto.createHash('sha256').update(JSON.stringify({
        conversationId: String(conversationId),
        topicId: null,
        text: 'Automated integration response',
      })).digest('hex')
    );

    console.log('bot-originated encrypted text, immutable automated identity, HMAC idempotency replay/conflict, atomic message/search/outbox receipt, live token/install/scope recheck and no bot feedback-loop integration smoke ok');
  } finally {
    if (conversationId) {
      await Promise.all([
        GroupAdminAction.deleteMany({ conversation: conversationId }),
        GroupServiceEvent.deleteMany({ conversation: conversationId }),
        ChatMessageSearchIndex.deleteMany({ conversation: conversationId }),
        ChatOutboxEvent.deleteMany({ conversation: conversationId }),
        Message.deleteMany({ conversation: conversationId }),
        ReadCursor.deleteMany({ conversation: conversationId }),
        ConversationMember.deleteMany({ conversation: conversationId }),
        ConversationTopic.deleteMany({ conversation: conversationId }),
        BotInstallation.deleteMany({ conversation: conversationId }),
        ChatSequenceCounter.deleteMany({ conversation: conversationId }),
      ]);
      await Conversation.deleteOne({ _id: conversationId });
    }
    await Group.deleteOne({ _id: groupId });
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
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-action-integration] Failed:', error);
  process.exitCode = 1;
});
