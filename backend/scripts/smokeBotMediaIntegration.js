#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_MEDIA_ENABLED = 'true';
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
const BotInstallation = require('../models/BotInstallation');
const BotMediaGroup = require('../models/BotMediaGroup');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMediaAsset = require('../models/ChatMediaAsset');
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
  removeUserBotDirectChatData,
  startBotDirectChat,
  stopBotDirectChat,
} = require('../services/botDirectChatService');
const {
  installBotInGroup,
} = require('../services/botInstallationService');
const {
  registerBotMediaAsset,
  sendBotMediaGroup,
} = require('../services/botMediaService');
const {
  recordMediaDerivatives,
  recordMediaScanResult,
} = require('../services/chatMediaLifecycleService');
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
const register = ({
  authenticated,
  conversationId,
  kind,
  runId,
  suffix,
}) => registerBotMediaAsset({
  bot: authenticated.bot,
  credential: authenticated.credential,
  conversationId,
  kind,
  storageProvider: 'cloudinary',
  storageKey: `qa/bot-media/${runId}/${suffix}`,
  resourceType: kind === 'document' ? 'raw' : 'image',
  deliveryType: 'authenticated',
  format: kind === 'document' ? 'pdf' : 'png',
  mimeType: kind === 'document' ? 'application/pdf' : 'image/png',
  originalName: kind === 'document' ? `${suffix}.pdf` : `${suffix}.png`,
  byteSize: kind === 'document' ? 4096 : 8192,
  width: kind === 'document' ? null : 320,
  height: kind === 'document' ? null : 240,
  checksumSha256: crypto
    .createHash('sha256')
    .update(`${runId}:${suffix}`)
    .digest('hex'),
});
const makeReady = async ({ asset, kind }) => {
  const scanned = await recordMediaScanResult({
    assetId: asset.file_id,
    verdict: 'clean',
    engine: 'qa-no-network-fixture',
  });
  if (kind !== 'document') {
    assert.equal(scanned.status, 'processing');
    return recordMediaDerivatives({
      assetId: asset.file_id,
      preview: { format: 'webp', transformation: { width: 320 } },
    });
  }
  assert.equal(scanned.status, 'ready');
  return scanned;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot media integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_media_${runId}_${index}`,
    fullName: `QA Bot Media ${index}`,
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
  const assetIds = [];

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qm${runId}bot`,
      displayName: `Media Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    const scopes = [
      'updates:read',
      'messages:write',
      'media:write',
      'groups:read',
      'groups:write',
    ];
    await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: scopes,
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[0]._id,
      label: 'media lifecycle',
      scopes,
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write', 'media:write'],
    });
    const direct = await startBotDirectChat({
      username: created.username,
      userId: users[1]._id,
      clientMessageId: `media-${runId}-start`,
    });
    directConversationId = direct.chat.conversation_id;

    const image = await register({
      authenticated,
      conversationId: directConversationId,
      kind: 'image',
      runId,
      suffix: 'direct-image',
    });
    const document = await register({
      authenticated,
      conversationId: directConversationId,
      kind: 'document',
      runId,
      suffix: 'direct-document',
    });
    assetIds.push(image.file_id, document.file_id);
    assert.equal(image.status, 'processing');
    await expectCode(
      () => sendBotMediaGroup({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `media-${runId}-not-ready`,
        conversationId: directConversationId,
        assetIds: [image.file_id],
      }),
      'BOT_MEDIA_NOT_READY'
    );
    await makeReady({ asset: image, kind: 'image' });
    await makeReady({ asset: document, kind: 'document' });

    const directAlbum = {
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `media-${runId}-direct`,
      conversationId: directConversationId,
      assetIds: [image.file_id, document.file_id],
      caption: 'Encrypted bot album caption',
    };
    const sent = await sendBotMediaGroup(directAlbum);
    assert.equal(sent.idempotentReplay, false);
    assert.equal(sent.messages.length, 2);
    assert.ok(sent.media_group_id);
    assert.equal(sent.messages[0].caption, 'Encrypted bot album caption');
    assert.equal(sent.messages[1].caption, null);
    assert.equal(sent.messages[0].sender.automated, true);
    const sentReplay = await sendBotMediaGroup(directAlbum);
    assert.equal(sentReplay.idempotentReplay, true);
    assert.deepEqual(sentReplay.messages, sent.messages);
    await expectCode(
      () => sendBotMediaGroup({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `media-${runId}-direct`,
        conversationId: directConversationId,
        assetIds: [document.file_id, image.file_id],
        caption: 'Encrypted bot album caption',
      }),
      'BOT_IDEMPOTENCY_CONFLICT'
    );
    const storedMessages = await Message.find({
      _id: { $in: sent.messages.map(message => message.message_id) },
    }).sort({ sequence: 1 });
    assert.equal(
      storedMessages.every(message => (
        message.sender === null
        && String(message.botSender) === String(botObjectId)
        && message.botAuthor.automated === true
        && message.mediaGroupId === sent.media_group_id
      )),
      true
    );
    assert.equal(
      String(storedMessages[0].caption).includes('Encrypted bot album'),
      false
    );
    assert.equal(
      decrypt(storedMessages[0].caption),
      'Encrypted bot album caption'
    );
    const linkedAssets = await ChatMediaAsset.find({
      _id: { $in: [image.file_id, document.file_id] },
    });
    assert.equal(
      linkedAssets.every(asset => (
        String(asset.botOwner) === String(botObjectId)
        && asset.owner === null
        && asset.message
      )),
      true
    );
    const albumMessage = { _id: storedMessages[0]._id, conversation: directConversationId, botSender: botObjectId };
    const albumAsset = { _id: document.file_id, conversation: directConversationId, botOwner: botObjectId };
    await Message.updateOne(albumMessage, { $set: { deletedForEveryone: true } });
    await expectCode(() => sendBotMediaGroup(directAlbum), 'BOT_MEDIA_RESOURCE_MISSING');
    await Message.updateOne(albumMessage, { $set: { deletedForEveryone: false } });
    for (const status of ['quarantined', 'deleted']) {
      await ChatMediaAsset.updateOne(albumAsset, { $set: { status } });
      await expectCode(() => sendBotMediaGroup(directAlbum), 'BOT_MEDIA_RESOURCE_MISSING');
    }
    await ChatMediaAsset.updateOne(albumAsset, { $set: { status: 'ready' }, $unset: { message: '' } });
    await expectCode(() => sendBotMediaGroup(directAlbum), 'BOT_MEDIA_RESOURCE_MISSING');
    await ChatMediaAsset.updateOne(albumAsset, { $set: { message: storedMessages[1]._id } });
    assert.equal((await sendBotMediaGroup(directAlbum)).action_id, sent.action_id);
    assert.equal(await Message.countDocuments({ conversation: directConversationId, botSender: botObjectId }), 2);
    assert.equal(await BotMediaGroup.countDocuments({ conversation: directConversationId, bot: botObjectId }), 1);
    await expectCode(
      () => sendBotMediaGroup({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `media-${runId}-reuse`,
        conversationId: directConversationId,
        assetIds: [image.file_id],
      }),
      'BOT_MEDIA_NOT_READY'
    );

    await Group.create({
      _id: groupId,
      name: `Media group ${runId}`,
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
        sendMedia: true,
      },
    });
    const groupDocument = await register({
      authenticated,
      conversationId: groupConversationId,
      kind: 'document',
      runId,
      suffix: 'group-document',
    });
    assetIds.push(groupDocument.file_id);
    await makeReady({ asset: groupDocument, kind: 'document' });
    const groupAlbum = {
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `media-${runId}-group`,
      conversationId: groupConversationId,
      assetIds: [groupDocument.file_id],
      caption: 'Group bot document',
    };
    const groupSend = await sendBotMediaGroup(groupAlbum);
    assert.equal(groupSend.media_group_id, null);
    assert.deepEqual((await sendBotMediaGroup(groupAlbum)).messages, groupSend.messages);
    const groupMessage = await Message.findById(
      groupSend.messages[0].message_id
    );
    assert.equal(String(groupMessage.group), String(groupId));
    const groupOutbox = await ChatOutboxEvent.findOne({
      aggregateId: groupMessage._id,
      eventType: 'message.created',
    });
    assert.equal(
      groupOutbox.audienceType,
      'active_conversation_members'
    );
    await BotInstallation.updateOne(
      { bot: botObjectId, conversation: groupConversationId },
      { $set: { 'permissions.sendMedia': false } }
    );
    await expectCode(() => sendBotMediaGroup(groupAlbum), 'BOT_INSTALLATION_MEDIA_PERMISSION_REQUIRED');
    assert.equal((await Conversation.findById(groupConversationId).lean()).lastSequence, groupMessage.sequence);
    await expectCode(
      () => register({
        authenticated,
        conversationId: groupConversationId,
        kind: 'document',
        runId,
        suffix: 'permission-denied',
      }),
      'BOT_INSTALLATION_MEDIA_PERMISSION_REQUIRED'
    );

    const stopped = await stopBotDirectChat({
      chatId: direct.chat.chat_id,
      userId: users[1]._id,
      expectedVersion: direct.chat.version,
    });
    assert.equal(stopped.status, 'stopped');
    await expectCode(() => sendBotMediaGroup(directAlbum), 'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED');
    assert.equal(await Message.countDocuments({ conversation: directConversationId, botSender: botObjectId }), sent.messages.length);

    const cleanup = await removeUserBotDirectChatData({
      userId: users[1]._id,
    });
    assert.equal(cleanup.removedChats, 1);
    assert.equal(
      await BotMediaGroup.countDocuments({
        conversation: directConversationId,
      }),
      0
    );
    const unlinkedDirectAssets = await ChatMediaAsset.find({
      _id: { $in: [image.file_id, document.file_id] },
    });
    assert.equal(
      unlinkedDirectAssets.every(asset => !asset.message),
      true
    );

    console.log('bot-owned media registration, scanner/derivative readiness, direct/group permission, encrypted album caption, atomic asset linkage/sequences/search/outbox, HMAC replay/conflict, reuse refusal and direct cleanup integration smoke ok');
  } finally {
    const conversationIds = [
      directConversationId,
      groupConversationId,
    ].filter(Boolean);
    const messages = conversationIds.length
      ? await Message.find({
        conversation: { $in: conversationIds },
      }).select('_id').lean()
      : [];
    const messageIds = messages.map(message => message._id);
    if (conversationIds.length) {
      await Promise.all([
        BotMediaGroup.deleteMany({
          conversation: { $in: conversationIds },
        }),
        BotApiIdempotencyRecord.deleteMany({
          resource: { $in: messageIds },
        }),
        BotUpdate.deleteMany({
          sourceConversation: { $in: conversationIds },
        }),
        BotInstallation.deleteMany({
          conversation: { $in: conversationIds },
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
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }),
      ]);
      await Message.deleteMany({
        conversation: { $in: conversationIds },
      });
      await BotDirectChat.deleteMany({
        conversation: { $in: conversationIds },
      });
      await Conversation.deleteMany({
        _id: { $in: conversationIds },
      });
    }
    if (assetIds.length) {
      await ChatMediaAsset.deleteMany({
        _id: { $in: assetIds },
      });
    }
    await Group.deleteOne({ _id: groupId });
    if (botObjectId) {
      await Promise.all([
        BotMediaGroup.deleteMany({ bot: botObjectId }),
        BotInstallation.deleteMany({ bot: botObjectId }),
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
  console.error('[bot-media-integration] Failed:', error);
  process.exitCode = 1;
});
