#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_GROUP_POLICY_HMAC_SECRET =
  process.env.CHAT_GROUP_POLICY_HMAC_SECRET || 'phase3-group-policy-integration-secret';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentPolicyRule = require('../models/GroupContentPolicyRule');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const GroupPolicyIncident = require('../models/GroupPolicyIncident');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  sendGroupTextCommand,
  sendGroupVoiceCommand,
} = require('../services/orderedMessageCommandService');
const {
  createPolicyRule,
  getAntiAbuseSettings,
  listPolicyIncidents,
  listPolicyRules,
  removePolicyRule,
  reviewPolicyIncident,
  updateAntiAbuseSettings,
  updatePolicyRule,
} = require('../services/groupAntiAbuseService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const suffix = crypto.randomBytes(4).toString('hex');
  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const guestId = new mongoose.Types.ObjectId();
  const userIds = [ownerId, memberId, guestId];
  let conversationId = null;

  try {
    const oldCreatedAt = new Date(Date.now() - (90 * 24 * 60 * 60 * 1000));
    const now = new Date();
    await User.collection.insertMany([
      {
        _id: ownerId,
        username: `phase3policyowner${suffix}`,
        fullName: 'Phase Three Policy Owner',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        isVerified: true,
        isGuest: false,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
      {
        _id: memberId,
        username: `phase3policymember${suffix}`,
        fullName: 'Phase Three Policy Member',
        password: 'integration-only-not-a-login-secret',
        role: 'user',
        isActive: true,
        isVerified: false,
        isGuest: false,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
      {
        _id: guestId,
        username: `phase3policyguest${suffix}`,
        fullName: 'Phase Three Policy Guest',
        password: 'integration-only-not-a-login-secret',
        role: 'guest',
        isActive: true,
        isVerified: false,
        isGuest: true,
        createdAt: oldCreatedAt,
        updatedAt: now,
      },
    ]);

    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 anti-abuse integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberId, guestId],
        admins: [ownerId],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
    });

    const initial = await getAntiAbuseSettings({ groupId, userId: ownerId });
    assert.equal(initial.version, 0);
    assert.equal(initial.floodMaxMessages, 0);
    await assert.rejects(
      () => getAntiAbuseSettings({ groupId, userId: memberId }),
      error => error.code === 'PERMISSION_DENIED'
    );

    const configured = await updateAntiAbuseSettings({
      groupId,
      actorUserId: ownerId,
      expectedVersion: 0,
      changes: {
        floodWindowSeconds: 60,
        floodMaxMessages: 2,
        newMemberRestrictionSeconds: 3600,
        newMembersCanSendLinks: false,
        newMembersCanSendMedia: false,
        linkMode: 'blocklist',
        reviewUnverifiedLinks: true,
      },
    });
    assert.equal(configured.version, 1);

    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'New member link https://review.example/path',
        clientMessageId: `phase3-policy-new-member-${suffix}`,
      }),
      error => error.code === 'NEW_MEMBER_LINK_RESTRICTED'
    );
    await assert.rejects(
      () => sendGroupVoiceCommand({
        senderId: memberId,
        groupId,
        clientMessageId: `phase3-policy-new-member-voice-${suffix}`,
        voiceDuration: 5,
        mimeType: 'audio/webm',
        cloudinaryPublicId: `synthetic/${suffix}`,
        cloudinaryResourceType: 'video',
        cloudinaryDeliveryType: 'authenticated',
        cloudinaryFormat: 'webm',
      }),
      error => error.code === 'NEW_MEMBER_MEDIA_RESTRICTED'
    );
    await ConversationMember.updateOne(
      { conversation: conversationId, user: memberId },
      { $set: { joinedAt: oldCreatedAt } }
    );

    const keywordRule = await createPolicyRule({
      groupId,
      actorUserId: ownerId,
      kind: 'keyword',
      value: 'Scam Offer',
      action: 'block',
      expectedPolicyVersion: 1,
    });
    assert.equal(keywordRule.policyVersion, 2);
    const reviewDomainRule = await createPolicyRule({
      groupId,
      actorUserId: ownerId,
      kind: 'domain',
      value: 'review.example',
      action: 'review',
      expectedPolicyVersion: 2,
    });
    assert.equal(reviewDomainRule.policyVersion, 3);
    const blockedDomainRule = await createPolicyRule({
      groupId,
      actorUserId: ownerId,
      kind: 'domain',
      value: 'evil.example',
      action: 'block',
      expectedPolicyVersion: 3,
    });
    assert.equal(blockedDomainRule.policyVersion, 4);

    const visibleRules = await listPolicyRules({ groupId, userId: ownerId });
    assert.equal(visibleRules.length, 3);
    assert.ok(visibleRules.some(rule => rule.value === 'scam offer'));
    const rawKeywordRule = await GroupContentPolicyRule.findById(keywordRule.rule.id)
      .select('+valueEncrypted +valueHash')
      .lean();
    assert.notEqual(rawKeywordRule.valueEncrypted, 'scam offer');
    assert.equal(rawKeywordRule.valueHash.length, 64);

    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'A SCAM offer is blocked',
        clientMessageId: `phase3-policy-keyword-${suffix}`,
      }),
      error => error.code === 'CONTENT_POLICY_BLOCKED'
    );
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'Do not visit https://evil.example/path',
        clientMessageId: `phase3-policy-domain-block-${suffix}`,
      }),
      error => error.code === 'LINK_POLICY_BLOCKED'
    );
    const quotaAfterBlockedMessages = await GroupMemberSendState.findOne({
      conversation: conversationId,
      user: memberId,
    }).lean();
    assert.equal(quotaAfterBlockedMessages.windowCount, 0);
    assert.equal(
      (await Conversation.findById(conversationId).select('lastSequence').lean()).lastSequence,
      0
    );

    const reviewedMessage = await sendGroupTextCommand({
      senderId: memberId,
      groupId,
      content: 'Please review https://review.example/path',
      clientMessageId: `phase3-policy-review-${suffix}`,
    });
    const normalMessage = await sendGroupTextCommand({
      senderId: memberId,
      groupId,
      content: 'A normal message',
      clientMessageId: `phase3-policy-normal-${suffix}`,
    });
    assert.equal(reviewedMessage.message.sequence, 1);
    assert.equal(normalMessage.message.sequence, 2);
    const idempotentReplay = await sendGroupTextCommand({
      senderId: memberId,
      groupId,
      content: 'A normal message',
      clientMessageId: `phase3-policy-normal-${suffix}`,
    });
    assert.equal(idempotentReplay.idempotentReplay, true);
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'Flood attempt',
        clientMessageId: `phase3-policy-flood-${suffix}`,
      }),
      error => error.code === 'FLOOD_CONTROL_ACTIVE' && error.retryAfterSeconds > 0
    );
    assert.equal(
      (await Conversation.findById(conversationId).select('lastSequence').lean()).lastSequence,
      2
    );

    const incidents = await listPolicyIncidents({
      groupId,
      reviewerUserId: ownerId,
      status: 'open',
    });
    assert.equal(incidents.length, 1);
    assert.ok(incidents[0].signals.includes('domain_review'));
    assert.ok(incidents[0].signals.includes('unverified_link'));
    assert.equal(String(incidents[0].message._id), String(reviewedMessage.message._id));
    await assert.rejects(
      () => listPolicyIncidents({
        groupId,
        reviewerUserId: memberId,
      }),
      error => error.code === 'PERMISSION_DENIED'
    );

    const reviewedIncident = await reviewPolicyIncident({
      groupId,
      reviewerUserId: ownerId,
      incidentId: incidents[0]._id,
      status: 'actioned',
      reason: 'Synthetic confidential policy resolution',
      expectedVersion: 0,
    });
    assert.equal(reviewedIncident.status, 'actioned');
    const rawIncident = await GroupPolicyIncident.findById(reviewedIncident._id)
      .select('+resolutionReasonEncrypted')
      .lean();
    assert.notEqual(
      rawIncident.resolutionReasonEncrypted,
      'Synthetic confidential policy resolution'
    );

    await GroupMemberSendState.updateOne(
      { conversation: conversationId, user: memberId },
      {
        $set: {
          lastMessageAt: null,
          windowStartedAt: null,
          windowCount: 0,
        },
      }
    );
    const slowMode = await updateAntiAbuseSettings({
      groupId,
      actorUserId: ownerId,
      expectedVersion: 4,
      changes: {
        slowModeSeconds: 10,
        floodMaxMessages: 0,
        newMemberRestrictionSeconds: 0,
      },
    });
    assert.equal(slowMode.version, 5);
    await sendGroupTextCommand({
      senderId: memberId,
      groupId,
      content: 'Slow mode first message',
      clientMessageId: `phase3-policy-slow-first-${suffix}`,
    });
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'Slow mode second message',
        clientMessageId: `phase3-policy-slow-second-${suffix}`,
      }),
      error => error.code === 'SLOW_MODE_ACTIVE' && error.retryAfterSeconds > 0
    );

    await GroupMemberSendState.updateOne(
      { conversation: conversationId, user: memberId },
      { $set: { lastMessageAt: null, windowStartedAt: null, windowCount: 0 } }
    );
    const verifiedOnly = await updateAntiAbuseSettings({
      groupId,
      actorUserId: ownerId,
      expectedVersion: 5,
      changes: {
        slowModeSeconds: 0,
        requireVerifiedToPost: true,
      },
    });
    assert.equal(verifiedOnly.version, 6);
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: memberId,
        groupId,
        content: 'Unverified account attempt',
        clientMessageId: `phase3-policy-unverified-${suffix}`,
      }),
      error => error.code === 'VERIFIED_ACCOUNT_REQUIRED'
    );

    const guestsBlocked = await updateAntiAbuseSettings({
      groupId,
      actorUserId: ownerId,
      expectedVersion: 6,
      changes: {
        requireVerifiedToPost: false,
        blockGuestPosting: true,
      },
    });
    assert.equal(guestsBlocked.version, 7);
    await assert.rejects(
      () => sendGroupTextCommand({
        senderId: guestId,
        groupId,
        content: 'Guest attempt',
        clientMessageId: `phase3-policy-guest-${suffix}`,
      }),
      error => error.code === 'GUEST_POSTING_BLOCKED'
    );
    const ownerBypass = await sendGroupTextCommand({
      senderId: ownerId,
      groupId,
      content: 'Owner may mention scam offer while admin bypass is enabled',
      clientMessageId: `phase3-policy-owner-bypass-${suffix}`,
    });
    assert.ok(ownerBypass.message._id);

    const updatedRule = await updatePolicyRule({
      groupId,
      actorUserId: ownerId,
      ruleId: reviewDomainRule.rule.id,
      action: 'block',
      status: 'active',
      expectedRuleVersion: 0,
      expectedPolicyVersion: 7,
    });
    assert.equal(updatedRule.policyVersion, 8);
    assert.equal(updatedRule.rule.version, 1);
    const removedRule = await removePolicyRule({
      groupId,
      actorUserId: ownerId,
      ruleId: blockedDomainRule.rule.id,
      expectedRuleVersion: 0,
      expectedPolicyVersion: 8,
    });
    assert.equal(removedRule.policyVersion, 9);
    assert.equal(removedRule.rule.status, 'disabled');
    await assert.rejects(
      () => updateAntiAbuseSettings({
        groupId,
        actorUserId: ownerId,
        expectedVersion: 0,
        changes: { slowModeSeconds: 0 },
      }),
      error => error.code === 'VERSION_CONFLICT'
    );

    console.log('group anti-abuse integration smoke ok');
  } finally {
    const conversationIds = conversationId ? [conversationId] : (
      await Conversation.find({ legacyGroup: groupId }).select('_id').lean()
    ).map(item => item._id);
    await mongoose.connection.transaction(async session => {
      await Promise.all([
        GroupPolicyIncident.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupContentPolicyRule.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        GroupMemberSendState.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ConversationGroupPolicy.deleteMany({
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
      ConversationGroupPolicy.exists({ conversation: conversationId }),
      GroupContentPolicyRule.exists({ conversation: conversationId }),
      GroupMemberSendState.exists({ conversation: conversationId }),
      GroupPolicyIncident.exists({ conversation: conversationId }),
      User.exists({ _id: { $in: userIds } }),
    ]);
    assert.deepEqual(
      leftovers,
      [null, null, null, null, null, null, null],
      'group anti-abuse integration records must be removed'
    );
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-anti-abuse-integration] ${error.stack || error.message}`);
  process.exitCode = 1;
});
