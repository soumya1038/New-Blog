#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_DISCOVERY_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED = 'true';
process.env.CHAT_PHASE3_FORUM_TOPICS_ENABLED = 'true';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_GROUP_POLICY_HMAC_SECRET =
  process.env.CHAT_GROUP_POLICY_HMAC_SECRET || 'phase3-topic-policy-integration-secret';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase3-topic-search-integration-secret';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicDraft = require('../models/ConversationTopicDraft');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentPolicyRule = require('../models/GroupContentPolicyRule');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const GroupPolicyIncident = require('../models/GroupPolicyIncident');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
const { isCurrentEncryption } = require('../utils/encryption');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const { createPolicyRule } = require('../services/groupAntiAbuseService');
const { tombstoneGroupMessageForEveryone } = require('../services/groupExperienceService');
const {
  createTopic,
  deleteTopicDraft,
  getTopic,
  getTopicDraft,
  listTopicMessages,
  listTopicPins,
  listTopics,
  markTopicRead,
  pinTopicMessage,
  putTopicDraft,
  putTopicPreference,
  searchTopicMessages,
  updateTopic,
} = require('../services/groupTopicService');
const { sendTopicTextCommand } = require('../services/orderedMessageCommandService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Topic integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const suffix = crypto.randomBytes(4).toString('hex');
  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const lateMemberId = new mongoose.Types.ObjectId();
  const userIds = [ownerId, memberId, lateMemberId];
  let conversationId = null;

  try {
    const now = new Date();
    const oldCreatedAt = new Date(Date.now() - (90 * 24 * 60 * 60 * 1000));
    await User.collection.insertMany([
      {
        _id: ownerId,
        username: `phase3topicowner${suffix}`,
        fullName: 'Phase Three Topic Owner',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        isVerified: true,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
      {
        _id: memberId,
        username: `phase3topicmember${suffix}`,
        fullName: 'Phase Three Topic Member',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        isVerified: true,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
      {
        _id: lateMemberId,
        username: `phase3topiclate${suffix}`,
        fullName: 'Phase Three Late Member',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        isVerified: true,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
    ]);

    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 topic integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberId],
        admins: [ownerId],
        historyVisibility: 'new_members',
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
    });

    await assert.rejects(
      () => createTopic({
        groupId,
        actorUserId: memberId,
        title: 'Member cannot create this',
      }),
      error => error.code === 'PERMISSION_DENIED'
    );

    const general = await createTopic({
      groupId,
      actorUserId: ownerId,
      title: 'General',
      iconColor: 'blue',
    });
    const support = await createTopic({
      groupId,
      actorUserId: ownerId,
      title: 'Support',
      iconColor: 'green',
    });
    const announcements = await createTopic({
      groupId,
      actorUserId: ownerId,
      title: 'Announcements',
      iconColor: 'purple',
      postingRole: 'admin',
    });
    const uuidPattern =
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
    assert.match(general.key, uuidPattern);
    assert.match(general.link, new RegExp(`/groups/${groupId}/topics/${general.key}$`));
    assert.notEqual(general.key, support.key);
    assert.equal(
      (await Conversation.findById(conversationId).select('forumTopicCount').lean())
        .forumTopicCount,
      3
    );
    const topicPageOne = await listTopics({
      groupId,
      userId: memberId,
      limit: 2,
    });
    assert.equal(topicPageOne.topics.length, 2);
    assert.equal(topicPageOne.pagination.hasMore, true);
    assert.ok(topicPageOne.pagination.nextCursor);
    const topicPageTwo = await listTopics({
      groupId,
      userId: memberId,
      limit: 2,
      cursor: topicPageOne.pagination.nextCursor,
    });
    assert.equal(topicPageTwo.topics.length, 1);
    assert.equal(topicPageTwo.pagination.hasMore, false);
    assert.equal(
      new Set([
        ...topicPageOne.topics,
        ...topicPageTwo.topics,
      ].map(topic => topic.key)).size,
      3
    );
    await assert.rejects(
      () => listTopics({
        groupId,
        userId: memberId,
        cursor: 'not-a-valid-cursor',
      }),
      error => error.code === 'INVALID_CURSOR'
    );

    const first = await sendTopicTextCommand({
      senderId: memberId,
      groupId,
      topicKey: general.key,
      content: `Older searchable topic message ${suffix}`,
      clientMessageId: `phase3-topic-first-${suffix}`,
      mentionedUserIds: [ownerId],
    });
    const second = await sendTopicTextCommand({
      senderId: memberId,
      groupId,
      topicKey: general.key,
      content: `Second historical topic message ${suffix}`,
      clientMessageId: `phase3-topic-second-${suffix}`,
      replyTo: first.message._id,
    });
    assert.equal(first.message.topicSequence, 1);
    assert.equal(second.message.topicSequence, 2);
    assert.ok(second.message.sequence > first.message.sequence);
    assert.equal(
      (await ConversationTopic.findById(general.id).lean()).messageCount,
      2
    );

    const replay = await sendTopicTextCommand({
      senderId: memberId,
      groupId,
      topicKey: general.key,
      content: `Older searchable topic message ${suffix}`,
      clientMessageId: `phase3-topic-first-${suffix}`,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(String(replay.message._id), String(first.message._id));

    const conversationBeforeCrossReply = (
      await Conversation.findById(conversationId).select('lastSequence').lean()
    ).lastSequence;
    await assert.rejects(
      () => sendTopicTextCommand({
        senderId: memberId,
        groupId,
        topicKey: support.key,
        content: 'Cross-topic reply must roll back',
        clientMessageId: `phase3-topic-cross-${suffix}`,
        replyTo: first.message._id,
      }),
      error => error.code === 'INVALID_REPLY_TARGET'
    );
    assert.equal(
      (await Conversation.findById(conversationId).select('lastSequence').lean())
        .lastSequence,
      conversationBeforeCrossReply
    );
    assert.equal(
      (await ConversationTopic.findById(support.id).lean()).lastSequence,
      0
    );
    assert.equal(
      await Message.exists({
        conversation: conversationId,
        clientMessageId: `phase3-topic-cross-${suffix}`,
      }),
      null
    );

    await assert.rejects(
      () => sendTopicTextCommand({
        senderId: memberId,
        groupId,
        topicKey: announcements.key,
        content: 'Members cannot post here',
        clientMessageId: `phase3-topic-admin-only-${suffix}`,
      }),
      error => error.code === 'TOPIC_POST_RESTRICTED'
    );
    const announcementMessage = await sendTopicTextCommand({
      senderId: ownerId,
      groupId,
      topicKey: announcements.key,
      content: `Admin announcement ${suffix}`,
      clientMessageId: `phase3-topic-owner-post-${suffix}`,
    });
    assert.equal(announcementMessage.message.topicSequence, 1);

    await assert.rejects(
      () => markTopicRead({
        groupId,
        userId: memberId,
        topicKey: general.key,
        sequence: 3,
      }),
      error => error.code === 'SEQUENCE_CONFLICT'
    );
    const readOne = await markTopicRead({
      groupId,
      userId: memberId,
      topicKey: general.key,
      sequence: 1,
    });
    assert.equal(readOne.readSequence, 1);
    const nonRegressed = await markTopicRead({
      groupId,
      userId: memberId,
      topicKey: general.key,
      sequence: 0,
    });
    assert.equal(nonRegressed.readSequence, 1);
    const readMarkerMetric = getChatOperationalSnapshot().records.find(record => record.operation === 'topic_read_advance');
    assert.equal(readMarkerMetric.outcomes.success, 2);
    assert.equal(readMarkerMetric.outcomes.client_error, 1);
    assert.doesNotMatch(JSON.stringify(readMarkerMetric), new RegExp(`${groupId}|${memberId}|${general.key}`));
    const memberTopics = await listTopics({ groupId, userId: memberId });
    const memberGeneral = memberTopics.topics.find(topic => topic.key === general.key);
    assert.equal(memberGeneral.messageCount, 2);
    assert.equal(memberGeneral.unreadCount, 1);

    const preference = await putTopicPreference({
      groupId,
      userId: memberId,
      topicKey: general.key,
      notificationLevel: 'mentions',
    });
    assert.equal(preference.version, 0);
    const muted = await putTopicPreference({
      groupId,
      userId: memberId,
      topicKey: general.key,
      notificationLevel: 'muted',
      mutedUntil: new Date(Date.now() + 60 * 60 * 1000),
      expectedVersion: 0,
    });
    assert.equal(muted.version, 1);
    await assert.rejects(
      () => putTopicPreference({
        groupId,
        userId: memberId,
        topicKey: general.key,
        notificationLevel: 'all',
        expectedVersion: 0,
      }),
      error => error.code === 'VERSION_CONFLICT'
    );

    const draft = await putTopicDraft({
      groupId,
      userId: memberId,
      topicKey: general.key,
      content: `Private draft ${suffix}`,
      replyTo: second.message._id,
    });
    assert.equal(draft.version, 1);
    const rawDraft = await ConversationTopicDraft.findById(draft.id)
      .select('+encryptedContent')
      .lean();
    assert.ok(isCurrentEncryption(rawDraft.encryptedContent));
    assert.notEqual(rawDraft.encryptedContent, `Private draft ${suffix}`);
    const retrievedDraft = await getTopicDraft({
      groupId,
      userId: memberId,
      topicKey: general.key,
    });
    assert.equal(retrievedDraft.content, `Private draft ${suffix}`);
    await assert.rejects(
      () => putTopicDraft({
        groupId,
        userId: memberId,
        topicKey: general.key,
        content: 'Stale draft update',
        expectedVersion: 0,
      }),
      error => error.code === 'VERSION_CONFLICT'
    );
    const updatedDraft = await putTopicDraft({
      groupId,
      userId: memberId,
      topicKey: general.key,
      content: `Updated private draft ${suffix}`,
      expectedVersion: 1,
    });
    assert.equal(updatedDraft.version, 2);
    assert.equal(
      (await deleteTopicDraft({
        groupId,
        userId: memberId,
        topicKey: general.key,
      })).deleted,
      true
    );

    const topicSearch = await searchTopicMessages({
      groupId,
      userId: memberId,
      topicKey: general.key,
      query: `Older searchable ${suffix}`,
    });
    assert.equal(topicSearch.length, 1);
    assert.equal(String(topicSearch[0].messageId), String(first.message._id));
    assert.match(topicSearch[0].link, new RegExp(general.key));

    await assert.rejects(
      () => pinTopicMessage({
        groupId,
        actorUserId: memberId,
        topicKey: general.key,
        messageId: first.message._id,
        expectedPinsVersion: 0,
      }),
      error => error.code === 'PERMISSION_DENIED'
    );
    const pinned = await pinTopicMessage({
      groupId,
      actorUserId: ownerId,
      topicKey: general.key,
      messageId: first.message._id,
      expectedPinsVersion: 0,
    });
    assert.equal(pinned.pinCount, 1);
    const visiblePins = await listTopicPins({
      groupId,
      userId: memberId,
      topicKey: general.key,
    });
    assert.equal(visiblePins.pins.length, 1);
    assert.equal(String(visiblePins.pins[0].message.id), String(first.message._id));

    await tombstoneGroupMessageForEveryone({
      messageId: first.message._id,
      senderId: memberId,
      groupId,
    });
    const afterDelete = await ConversationTopic.findById(general.id).lean();
    assert.equal(afterDelete.pinCount, 0);
    assert.equal(afterDelete.pinsVersion, 2);
    assert.equal(
      await ConversationTopicPin.exists({ message: first.message._id }),
      null
    );

    const closedSupport = await updateTopic({
      groupId,
      actorUserId: ownerId,
      topicKey: support.key,
      status: 'closed',
      expectedVersion: 0,
    });
    assert.equal(closedSupport.status, 'closed');
    await assert.rejects(
      () => sendTopicTextCommand({
        senderId: memberId,
        groupId,
        topicKey: support.key,
        content: 'Closed topic write',
        clientMessageId: `phase3-topic-closed-${suffix}`,
      }),
      error => error.code === 'TOPIC_CLOSED'
    );

    const hiddenAnnouncement = await updateTopic({
      groupId,
      actorUserId: ownerId,
      topicKey: announcements.key,
      status: 'hidden',
      expectedVersion: 0,
    });
    assert.equal(hiddenAnnouncement.status, 'hidden');
    await assert.rejects(
      () => getTopic({
        groupId,
        userId: memberId,
        topicKey: announcements.key,
      }),
      error => error.code === 'TOPIC_NOT_FOUND'
    );
    assert.equal(
      (await listTopics({ groupId, userId: memberId })).topics
        .some(topic => topic.key === announcements.key),
      false
    );
    assert.equal(
      (await listTopics({ groupId, userId: ownerId })).topics
        .some(topic => topic.key === announcements.key),
      true
    );

    await Group.updateOne(
      { _id: groupId },
      { $addToSet: { members: lateMemberId } }
    );
    await runGroupMembershipTransaction(async session => {
      await reconcileNormalizedGroupState({ groupId, session, force: true });
    });
    const lateMembership = await ConversationMember.findOne({
      conversation: conversationId,
      user: lateMemberId,
    }).lean();
    assert.ok(lateMembership.historyStartSequence > second.message.sequence);

    const recent = await sendTopicTextCommand({
      senderId: memberId,
      groupId,
      topicKey: general.key,
      content: `Visible after join ${suffix}`,
      clientMessageId: `phase3-topic-recent-${suffix}`,
    });
    assert.equal(recent.message.topicSequence, 3);
    const lateTopics = await listTopics({ groupId, userId: lateMemberId });
    const lateGeneral = lateTopics.topics.find(topic => topic.key === general.key);
    assert.equal(lateGeneral.messageCount, 1);
    assert.equal(lateGeneral.unreadCount, 1);
    const latePage = await listTopicMessages({
      groupId,
      userId: lateMemberId,
      topicKey: general.key,
    });
    assert.equal(latePage.messages.length, 1);
    assert.equal(String(latePage.messages[0].id), String(recent.message._id));
    const lateContinuation = await listTopicMessages({
      groupId,
      userId: lateMemberId,
      topicKey: general.key,
      beforeTopicSequence: recent.message.topicSequence,
    });
    assert.deepEqual(lateContinuation.messages, []);
    const historyMetrics = getChatOperationalSnapshot().records;
    for (const page of ['first', 'continuation']) {
      const record = historyMetrics.find(item => item.operation === `topic_history_${page}_page`);
      assert.equal(record.outcomes.success, 1);
      assert.equal(record.eligible_availability_percent, 100);
    }
    assert.ok(!JSON.stringify(historyMetrics).includes(String(groupId)));
    assert.equal(
      (await searchTopicMessages({
        groupId,
        userId: lateMemberId,
        topicKey: general.key,
        query: `Older searchable ${suffix}`,
      })).length,
      0
    );
    assert.equal(
      (await searchTopicMessages({
        groupId,
        userId: lateMemberId,
        topicKey: general.key,
        query: `Visible after join ${suffix}`,
      })).length,
      1
    );

    const policyRule = await createPolicyRule({
      groupId,
      actorUserId: ownerId,
      kind: 'keyword',
      value: `blocked-${suffix}`,
      action: 'block',
      expectedPolicyVersion: 0,
    });
    assert.equal(policyRule.policyVersion, 1);
    const topicBeforePolicyBlock = await ConversationTopic.findById(general.id).lean();
    const conversationBeforePolicyBlock = await Conversation.findById(conversationId)
      .select('lastSequence')
      .lean();
    await assert.rejects(
      () => sendTopicTextCommand({
        senderId: memberId,
        groupId,
        topicKey: general.key,
        content: `This contains blocked-${suffix}`,
        clientMessageId: `phase3-topic-policy-block-${suffix}`,
      }),
      error => error.code === 'CONTENT_POLICY_BLOCKED'
    );
    const topicAfterPolicyBlock = await ConversationTopic.findById(general.id).lean();
    const conversationAfterPolicyBlock = await Conversation.findById(conversationId)
      .select('lastSequence')
      .lean();
    assert.equal(topicAfterPolicyBlock.lastSequence, topicBeforePolicyBlock.lastSequence);
    assert.equal(
      conversationAfterPolicyBlock.lastSequence,
      conversationBeforePolicyBlock.lastSequence
    );
    assert.equal(
      await Message.exists({
        conversation: conversationId,
        clientMessageId: `phase3-topic-policy-block-${suffix}`,
      }),
      null
    );

    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        eventType: 'message.created',
        'payload.topicKey': general.key,
      }),
      3
    );
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({
        conversation: conversationId,
        topicKey: general.key,
      }),
      3
    );

    console.log('group topic integration smoke ok');
  } finally {
    if (conversationId) {
      const topicIds = await ConversationTopic.find({
        conversation: conversationId,
      }).distinct('_id');
      await Promise.all([
        ConversationAttention.deleteMany({ conversation: conversationId }),
        ConversationTopicPin.deleteMany({ conversation: conversationId }),
        ConversationTopicPreference.deleteMany({ conversation: conversationId }),
        ConversationTopicDraft.deleteMany({ conversation: conversationId }),
        GroupAdminAction.deleteMany({ conversation: conversationId }),
        GroupServiceEvent.deleteMany({ conversation: conversationId }),
        GroupContentPolicyRule.deleteMany({ conversation: conversationId }),
        GroupMemberSendState.deleteMany({ conversation: conversationId }),
        GroupPolicyIncident.deleteMany({ conversation: conversationId }),
        ConversationGroupPolicy.deleteMany({ conversation: conversationId }),
        ReadCursor.deleteMany({ conversation: conversationId }),
        ChatMessageSearchIndex.deleteMany({ conversation: conversationId }),
        ChatOutboxEvent.deleteMany({ conversation: conversationId }),
        Message.deleteMany({ conversation: conversationId }),
        ConversationMember.deleteMany({ conversation: conversationId }),
      ]);
      await ConversationTopic.deleteMany({ _id: { $in: topicIds } });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await Group.deleteOne({ _id: groupId });
    await User.deleteMany({ _id: { $in: userIds } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
