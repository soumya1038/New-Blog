#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_DISCOVERY_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationMember = require('../models/ConversationMember');
const ConversationPin = require('../models/ConversationPin');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const { encrypt } = require('../utils/encryption');
const {
  allocateConversationSequence,
} = require('../services/conversationFoundationService');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const { sendGroupTextCommand } = require('../services/orderedMessageCommandService');
const {
  acknowledgeAttention,
  getAttentionCounts,
  getGroupPresenceAudience,
  listGroupPins,
  listSharedMedia,
  pinGroupMessage,
  searchGroupMembers,
  tombstoneGroupMessageForEveryone,
  unpinGroupMessage,
} = require('../services/groupExperienceService');
const { listServiceEvents } = require('../services/groupAuditService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const suffix = crypto.randomBytes(4).toString('hex');
  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const replyTargetId = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const userIds = [ownerId, memberId, replyTargetId, outsiderId];
  let conversationId = null;

  try {
    const now = new Date();
    await User.collection.insertMany([
      {
        _id: ownerId,
        username: `phase3expowner${suffix}`,
        fullName: 'Phase Three Owner',
        name: 'Owner',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: memberId,
        username: `phase3expmember${suffix}`,
        fullName: 'Phase Three Member',
        name: 'Member',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: replyTargetId,
        username: `phase3expreply${suffix}`,
        fullName: 'Phase Three Reply Target',
        name: 'Reply Target',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: outsiderId,
        username: `phase3expoutside${suffix}`,
        fullName: 'Phase Three Outsider',
        name: 'Outsider',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 experience integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberId, replyTargetId],
        admins: [ownerId],
        contentProtectionEnabled: true,
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
      await Conversation.updateOne(
        { _id: conversationId },
        { $set: { contentProtectionEnabled: true } },
        { session }
      );
    });

    const original = await sendGroupTextCommand({
      senderId: replyTargetId,
      groupId,
      content: 'Original group message',
      clientMessageId: `phase3-exp-original-${suffix}`,
    });
    const reply = await sendGroupTextCommand({
      senderId: memberId,
      groupId,
      content: 'Reply mentioning the owner',
      clientMessageId: `phase3-exp-reply-${suffix}`,
      replyTo: original.message._id,
      mentionedUserIds: [ownerId, memberId],
    });
    assert.deepEqual(reply.message.mentionedUsers.map(String), [String(ownerId)]);

    const ownerAttention = await getAttentionCounts({ groupId, userId: ownerId });
    assert.equal(ownerAttention.mentions, 1);
    assert.equal(ownerAttention.replies, 0);
    const replyTargetAttention = await getAttentionCounts({
      groupId,
      userId: replyTargetId,
    });
    assert.equal(replyTargetAttention.mentions, 0);
    assert.equal(replyTargetAttention.replies, 1);

    const sequenceBeforeRejectedMention = (
      await Conversation.findById(conversationId).select('lastSequence').lean()
    ).lastSequence;
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'This must roll back',
        clientMessageId: `phase3-exp-invalid-${suffix}`,
        mentionedUserIds: [outsiderId],
      }),
      error => error.code === 'INVALID_MENTION_TARGET'
    );
    assert.equal(
      (await Conversation.findById(conversationId).select('lastSequence').lean()).lastSequence,
      sequenceBeforeRejectedMention
    );
    assert.equal(
      await Message.exists({
        conversation: conversationId,
        clientMessageId: `phase3-exp-invalid-${suffix}`,
      }),
      null
    );

    const acknowledged = await acknowledgeAttention({
      groupId,
      userId: ownerId,
      kind: 'mention',
      sequence: reply.message.sequence,
    });
    assert.equal(acknowledged.mentions, 0);

    const search = await searchGroupMembers({
      groupId,
      userId: memberId,
      query: `phase3expowner${suffix}`,
      limit: 10,
    });
    assert.equal(search.members.length, 1);
    assert.equal(String(search.members[0].user), String(ownerId));
    assert.equal(Object.hasOwn(search.members[0], 'email'), false);
    assert.equal(Object.hasOwn(search.members[0], 'phone'), false);

    let mediaMessageId = null;
    await runGroupMembershipTransaction(async session => {
      const sequence = await allocateConversationSequence({ conversationId, session });
      const [message] = await Message.create([{
        conversation: conversationId,
        group: groupId,
        sequence,
        sender: memberId,
        type: 'image',
        content: encrypt('Protected shared image'),
        caption: encrypt('Protected caption'),
        encrypted: true,
        fileName: 'phase3-image.jpg',
        fileSize: 1024,
        mimeType: 'image/jpeg',
        allowDownload: true,
        viewOnce: false,
      }], { session });
      mediaMessageId = message._id;
    });
    const sharedMedia = await listSharedMedia({
      groupId,
      userId: ownerId,
      kind: 'image',
      limit: 10,
    });
    assert.equal(sharedMedia.media.length, 1);
    assert.equal(String(sharedMedia.media[0].id), String(mediaMessageId));
    assert.equal(sharedMedia.media[0].allowDownload, false);
    assert.equal(sharedMedia.contentProtectionEnabled, true);

    const typingAudience = await getGroupPresenceAudience({
      groupId,
      userId: memberId,
      kind: 'typing',
    });
    assert.equal(typingAudience.memberIds.length, 3);
    const recordingAudience = await getGroupPresenceAudience({
      groupId,
      userId: memberId,
      kind: 'recording_voice',
    });
    assert.equal(recordingAudience.memberIds.length, 3);

    await assert.rejects(
      () => pinGroupMessage({
        groupId,
        actorUserId: memberId,
        messageId: reply.message._id,
        expectedPinsVersion: 0,
      }),
      error => error.code === 'PERMISSION_DENIED'
    );
    const pinned = await pinGroupMessage({
      groupId,
      actorUserId: ownerId,
      messageId: reply.message._id,
      expectedPinsVersion: 0,
    });
    assert.equal(pinned.outcome, 'pinned');
    assert.equal(pinned.pinsVersion, 1);
    assert.equal(pinned.pinCount, 1);
    const replayedPin = await pinGroupMessage({
      groupId,
      actorUserId: ownerId,
      messageId: reply.message._id,
      expectedPinsVersion: 0,
    });
    assert.equal(replayedPin.outcome, 'already_pinned');
    await assert.rejects(
      () => pinGroupMessage({
        groupId,
        actorUserId: ownerId,
        messageId: original.message._id,
        expectedPinsVersion: 0,
      }),
      error => error.code === 'VERSION_CONFLICT'
    );

    const visiblePins = await listGroupPins({
      groupId,
      userId: memberId,
    });
    assert.equal(visiblePins.pins.length, 1);
    assert.equal(String(visiblePins.pins[0].message.id), String(reply.message._id));
    assert.equal(visiblePins.pinsVersion, 1);

    const unpinned = await unpinGroupMessage({
      groupId,
      actorUserId: ownerId,
      messageId: reply.message._id,
      expectedPinsVersion: 1,
    });
    assert.equal(unpinned.outcome, 'unpinned');
    assert.equal(unpinned.pinsVersion, 2);
    assert.equal(unpinned.pinCount, 0);
    assert.equal((await listGroupPins({ groupId, userId: memberId })).pins.length, 0);

    const repinned = await pinGroupMessage({
      groupId,
      actorUserId: ownerId,
      messageId: original.message._id,
      expectedPinsVersion: 2,
    });
    assert.equal(repinned.pinsVersion, 3);
    const storageKey = `synthetic/retention-${original.message._id}`;
    await Message.updateOne({ _id: original.message._id }, { $set: {
      cloudinaryPublicId: storageKey,
      cleanupStartedAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    } });
    const tombstone = await tombstoneGroupMessageForEveryone({
      messageId: original.message._id,
      senderId: replyTargetId,
      groupId,
    });
    assert.equal(tombstone.cloudinaryPublicId, undefined);
    const storedTombstone = await Message.findById(original.message._id).select('cloudinaryPublicId deletedForEveryone').lean();
    assert.equal(storedTombstone.deletedForEveryone, true);
    assert.equal(storedTombstone.cloudinaryPublicId, storageKey);
    const pinStateAfterDelete = await Conversation.findById(conversationId)
      .select('groupPinsVersion groupPinsCount')
      .lean();
    assert.equal(pinStateAfterDelete.groupPinsVersion, 4);
    assert.equal(pinStateAfterDelete.groupPinsCount, 0);
    assert.equal(
      await ConversationPin.exists({
        conversation: conversationId,
        message: original.message._id,
        scope: 'conversation',
      }),
      null
    );

    const events = await listServiceEvents({ groupId, userId: memberId });
    assert.ok(events.some(event => event.type === 'message_pinned'));
    assert.ok(events.some(event => event.type === 'message_unpinned'));

    console.log('group experience integration smoke ok');
  } finally {
    const conversationIds = conversationId ? [conversationId] : (
      await Conversation.find({ legacyGroup: groupId }).select('_id').lean()
    ).map(item => item._id);
    await mongoose.connection.transaction(async session => {
      await Promise.all([
        ConversationAttention.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ConversationPin.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupServiceEvent.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupAdminAction.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ChatOutboxEvent.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ChatMessageSearchIndex.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        Message.deleteMany({ group: groupId }).session(session),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        Conversation.deleteMany({ legacyGroup: groupId }).session(session),
        Group.deleteMany({ _id: groupId }).session(session),
        User.deleteMany({ _id: { $in: userIds } }).session(session),
      ]);
    }).catch(() => {});

    const leftovers = await Promise.all([
      Group.exists({ _id: groupId }),
      Conversation.exists({ legacyGroup: groupId }),
      ConversationAttention.exists({ conversation: conversationId }),
      ConversationPin.exists({ conversation: conversationId }),
      Message.exists({ group: groupId }),
      User.exists({ _id: { $in: userIds } }),
    ]);
    assert.deepEqual(
      leftovers,
      [null, null, null, null, null, null],
      'group experience integration records must be removed'
    );
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-experience-integration] ${error.stack || error.message}`);
  process.exitCode = 1;
});
