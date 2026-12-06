#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotCommandSet = require('../models/BotCommandSet');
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
  setBotCommands,
} = require('../services/botCommandService');
const {
  installBotInGroup,
  removeBotFromGroup,
  removeUserBotInstallationData,
} = require('../services/botInstallationService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const {
  sendGroupTextCommand,
} = require('../services/orderedMessageCommandService');
const { decrypt } = require('../utils/encryption');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const loadUpdate = query => BotUpdate.findOne(query)
  .select('+payloadEncrypted')
  .sort({ sequence: -1 });

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot interaction integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_interaction_${runId}_${index}`,
    fullName: `QA Bot Interaction ${index}`,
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
      name: `Bot interaction ${runId}`,
      createdBy: users[0]._id,
      owner: users[0]._id,
      members: [users[0]._id, users[1]._id, users[2]._id],
      admins: [users[0]._id],
      coAdmins: [users[1]._id],
    });
    await reconcileNormalizedGroupState({ groupId });
    const conversation = await Conversation.findOne({ legacyGroup: groupId });
    conversationId = conversation._id;

    const created = await createBot({
      ownerUserId: users[3]._id,
      username: `qi${runId}bot`,
      displayName: `Interaction Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    await updateBot({
      botId: created.botId,
      userId: users[3]._id,
      expectedVersion: 0,
      allowedScopes: [
        'updates:read',
        'commands:manage',
        'groups:read',
        'groups:write',
      ],
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[3]._id,
      label: 'command management',
      scopes: ['commands:manage', 'updates:read'],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['commands:manage'],
    });
    await setBotCommands({
      bot: authenticated.bot,
      credential: authenticated.credential,
      scope: { type: 'global' },
      commands: [{
        command: 'help',
        description: 'Show integration help',
      }],
    });

    await expectCode(
      () => installBotInGroup({
        groupId,
        actorUserId: users[2]._id,
        botId: created.botId,
      }),
      'PERMISSION_DENIED'
    );
    await expectCode(
      () => installBotInGroup({
        groupId,
        actorUserId: users[1]._id,
        botId: created.botId,
        privacyMode: 'disabled',
        permissions: { readAllMessages: true },
      }),
      'BOT_ELEVATED_PERMISSION_OWNER_REQUIRED'
    );
    const installation = await installBotInGroup({
      groupId,
      actorUserId: users[0]._id,
      botId: created.botId,
      privacyMode: 'inherit',
    });
    assert.equal(installation.effectivePrivacyMode, 'enabled');
    assert.equal(installation.permissions.readAllMessages, false);
    assert.equal(
      await GroupServiceEvent.countDocuments({
        conversation: conversationId,
        type: 'bot_installed',
      }),
      1
    );
    await BotUpdate.deleteMany({ bot: botObjectId });

    const ordinary = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: 'ordinary private-mode group message',
      clientMessageId: `bot-interaction-${runId}-ordinary`,
    });
    assert.equal(
      await BotUpdate.countDocuments({
        bot: botObjectId,
        sourceEventId: `message:${ordinary.message._id}:message.created`,
      }),
      0
    );

    const command = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: `/help@${created.username} account settings`,
      clientMessageId: `bot-interaction-${runId}-command`,
    });
    let update = await loadUpdate({
      bot: botObjectId,
      sourceEventId: `message:${command.message._id}:command.received`,
    });
    assert.ok(update);
    let payload = JSON.parse(decrypt(update.payloadEncrypted));
    assert.equal(payload.command, 'help');
    assert.equal(payload.arguments, 'account settings');
    assert.equal(payload.matched_by, 'targeted_command');
    const commandReplay = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: `/help@${created.username} account settings`,
      clientMessageId: `bot-interaction-${runId}-command`,
    });
    assert.equal(commandReplay.idempotentReplay, true);
    assert.equal(
      await BotUpdate.countDocuments({
        bot: botObjectId,
        sourceEventId: `message:${command.message._id}:command.received`,
      }),
      1
    );

    const mention = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: `hello @${created.username}, please check`,
      clientMessageId: `bot-interaction-${runId}-mention`,
    });
    update = await loadUpdate({
      bot: botObjectId,
      sourceEventId: `message:${mention.message._id}:message.created`,
    });
    payload = JSON.parse(decrypt(update.payloadEncrypted));
    assert.equal(payload.matched_by, 'mention');

    const expanded = await installBotInGroup({
      groupId,
      actorUserId: users[0]._id,
      botId: created.botId,
      privacyMode: 'disabled',
      permissions: {
        receiveCommands: true,
        receiveMentions: true,
        readAllMessages: true,
      },
      expectedVersion: installation.version,
    });
    assert.equal(expanded.effectivePrivacyMode, 'disabled');
    assert.equal(expanded.permissions.readAllMessages, true);
    const visible = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: 'ordinary message after explicit owner expansion',
      clientMessageId: `bot-interaction-${runId}-visible`,
    });
    update = await loadUpdate({
      bot: botObjectId,
      sourceEventId: `message:${visible.message._id}:message.created`,
    });
    payload = JSON.parse(decrypt(update.payloadEncrypted));
    assert.equal(payload.matched_by, 'privacy_disabled');

    const conversationCommands = await setBotCommands({
      bot: authenticated.bot,
      credential: authenticated.credential,
      scope: {
        type: 'conversation',
        conversationId,
      },
      commands: [{
        command: 'help',
        description: 'Conversation-specific help',
      }],
    });
    assert.equal(conversationCommands.scope.type, 'conversation');
    assert.equal(
      await BotAuditEvent.countDocuments({
        bot: botObjectId,
        action: 'commands_changed',
      }),
      2
    );

    const removed = await removeBotFromGroup({
      groupId,
      actorUserId: users[0]._id,
      installationId: installation.installationId,
      expectedVersion: expanded.version,
    });
    assert.equal(removed.status, 'removed');
    const afterRemoval = await sendGroupTextCommand({
      senderId: users[2]._id,
      groupId,
      content: `/help@${created.username} after removal`,
      clientMessageId: `bot-interaction-${runId}-removed`,
    });
    assert.equal(
      await BotUpdate.countDocuments({
        bot: botObjectId,
        sourceEventId: `message:${afterRemoval.message._id}:command.received`,
      }),
      0
    );
    await removeUserBotInstallationData({ userId: users[0]._id });
    const redacted = await BotInstallation.findOne({
      installationId: installation.installationId,
    }).select('+installedBy +updatedBy');
    assert.equal(redacted.installedBy, null);
    assert.equal(redacted.updatedBy, null);

    console.log('bot group manage permission, owner-only privacy expansion, separate installation, command scope, private-mode targeted command/mention, read-all projection, message idempotency, group/bot audit, removal and account redaction integration smoke ok');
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
        BotInstallation.deleteMany({ conversation: conversationId }),
        BotCommandSet.deleteMany({ conversation: conversationId }),
      ]);
      await Conversation.deleteOne({ _id: conversationId });
    }
    await Group.deleteOne({ _id: groupId });
    if (botObjectId) {
      await Promise.all([
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotCommandSet.deleteMany({ bot: botObjectId }),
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
  console.error('[bot-interaction-integration] Failed:', error);
  process.exitCode = 1;
});
