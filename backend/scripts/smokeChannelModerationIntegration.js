#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ACCESS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_MODERATION_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-moderation-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelModerationAction = require('../models/ChannelModerationAction');
const ChannelModerationAppeal = require('../models/ChannelModerationAppeal');
const ChannelModerationCase = require('../models/ChannelModerationCase');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const User = require('../models/User');
const { decrypt, encrypt, isCurrentEncryption } = require('../utils/encryption');
const {
  addChannelSubscriber,
  createChannel,
} = require('../services/channelFoundationService');
const {
  getChannelModerationEvidenceHoldUntil,
  listChannelModerationAppeals,
  listChannelModerationQueue,
  listOwnChannelAppeals,
  listOwnChannelCases,
  removeUserChannelModerationData,
  reviewChannelModerationAppeal,
  reviewChannelModerationCase,
  setChannelModerationLegalHold,
  submitChannelCopyrightClaim,
  submitChannelModerationAppeal,
  submitChannelReport,
  submitCopyrightCounterNotice,
  withdrawChannelCase,
} = require('../services/channelModerationService');
const {
  publishChannelTextPost,
} = require('../services/channelPostService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel moderation integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = [
    {
      _id: new mongoose.Types.ObjectId(),
      username: `qa_channel_moderation_${runId}_owner`,
      fullName: 'QA Moderation Owner',
      password: 'integration-only-not-a-login-secret',
      role: 'user',
      isActive: true,
      isVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      username: `qa_channel_moderation_${runId}_reporter`,
      fullName: 'QA Moderation Reporter',
      password: 'integration-only-not-a-login-secret',
      role: 'user',
      isActive: true,
      isVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      username: `qa_channel_moderation_${runId}_platform`,
      fullName: 'QA Platform Moderator',
      password: 'integration-only-not-a-login-secret',
      role: 'admin',
      isActive: true,
      isVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  let conversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const channel = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Moderation Channel ${runId}`,
    });
    conversationId = channel.conversationId;
    await addChannelSubscriber({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    const post = await publishChannelTextPost({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      content: 'Moderation evidence source',
      clientMessageId: `channel-moderation:${runId}:post`,
    });

    const report = await submitChannelReport({
      channelKey: channel.key,
      submitterUserId: users[1]._id,
      subjectType: 'post',
      postNumber: 1,
      category: 'harassment',
      details: 'Private reporter details',
    });
    assert.equal(report.status, 'open');
    assert.equal(report.details, 'Private reporter details');
    await expectCode(
      () => submitChannelReport({
        channelKey: channel.key,
        submitterUserId: users[1]._id,
        subjectType: 'post',
        postNumber: 1,
        category: 'harassment',
        details: 'Duplicate',
      }),
      'DUPLICATE_CASE'
    );
    assert.equal(
      (await listOwnChannelCases({ userId: users[1]._id })).cases.length,
      1
    );
    await expectCode(
      () => listChannelModerationQueue({
        platformAdminId: users[1]._id,
      }),
      'PLATFORM_ADMIN_REQUIRED'
    );
    const queue = await listChannelModerationQueue({
      platformAdminId: users[2]._id,
      status: 'open',
    });
    assert.equal(queue.cases.length, 1);
    assert.equal(String(queue.cases[0].submitterId), String(users[1]._id));
    for (const caseId of [report.id, new mongoose.Types.ObjectId()]) {
      await expectCode(() => reviewChannelModerationCase({
        platformAdminId: users[1]._id, caseId, status: 'reviewing', expectedVersion: 0,
      }), 'PLATFORM_ADMIN_REQUIRED');
    }

    const reviewing = await reviewChannelModerationCase({
      platformAdminId: users[2]._id,
      caseId: report.id,
      status: 'reviewing',
      reason: 'Initial safety review',
      expectedVersion: 0,
    });
    assert.equal(reviewing.moderationCase.status, 'reviewing');
    const held = await setChannelModerationLegalHold({
      platformAdminId: users[2]._id,
      targetType: 'case',
      targetId: report.id,
      enabled: true,
      reason: 'Preserve review evidence',
      expectedVersion: 1,
    });
    assert.equal(held.moderationCase.legalHold, true);
    await expectCode(
      () => withdrawChannelCase({
        caseId: report.id,
        userId: users[1]._id,
        expectedVersion: 2,
      }),
      'LEGAL_HOLD_ACTIVE'
    );
    const released = await setChannelModerationLegalHold({
      platformAdminId: users[2]._id,
      targetType: 'case',
      targetId: report.id,
      enabled: false,
      expectedVersion: 2,
    });
    assert.equal(released.moderationCase.legalHold, false);
    const enforced = await reviewChannelModerationCase({
      platformAdminId: users[2]._id,
      caseId: report.id,
      status: 'resolved',
      outcome: 'post_removed',
      reason: 'Content violates channel safety policy',
      expectedVersion: 3,
    });
    assert.ok(enforced.enforcementActionId);
    assert.equal((await Message.findById(post.post.id).lean()).deletedForEveryone, true);
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ message: post.post.id }),
      0
    );
    const moderationEvent = await ChatOutboxEvent.findOne({
      aggregateId: post.post.id,
      eventType: 'message.moderated',
    }).select('+payload').lean();
    assert.equal(moderationEvent.payload.moderated, true);
    assert.equal(
      Object.prototype.hasOwnProperty.call(moderationEvent.payload, 'actorUserId'),
      false
    );

    await expectCode(
      () => submitChannelModerationAppeal({
        channelKey: channel.key,
        ownerUserId: users[1]._id,
        enforcementActionId: enforced.enforcementActionId,
        grounds: 'Not the owner',
      }),
      'CHANNEL_OWNER_REQUIRED'
    );
    const appeal = await submitChannelModerationAppeal({
      channelKey: channel.key,
      ownerUserId: users[0]._id,
      enforcementActionId: enforced.enforcementActionId,
      grounds: 'The decision used the wrong context.',
    });
    await expectCode(
      () => submitChannelModerationAppeal({
        channelKey: channel.key,
        ownerUserId: users[0]._id,
        enforcementActionId: enforced.enforcementActionId,
        grounds: 'Duplicate appeal',
      }),
      'ACTIVE_APPEAL_EXISTS'
    );
    assert.equal(
      (await listOwnChannelAppeals({ userId: users[0]._id })).appeals.length,
      1
    );
    assert.equal(
      (await listChannelModerationAppeals({
        platformAdminId: users[2]._id,
      })).appeals.length,
      1
    );
    for (const appealId of [appeal.id, new mongoose.Types.ObjectId()]) {
      await expectCode(() => reviewChannelModerationAppeal({
        platformAdminId: users[0]._id, appealId, status: 'reversed', expectedVersion: 0,
      }), 'PLATFORM_ADMIN_REQUIRED');
    }
    const incompleteAppeal = await ChannelModerationAppeal.create({
      appealKey: crypto.randomUUID(), channel: channel.id, conversation: conversationId,
      moderationCase: report.id, enforcementAction: new mongoose.Types.ObjectId(),
      groundsEncrypted: encrypt('Synthetic incomplete appeal'), retentionReviewAt: new Date(),
    });
    const incompleteScope = { _id: incompleteAppeal._id, channel: channel.id };
    try {
      await expectCode(() => reviewChannelModerationAppeal({
        platformAdminId: users[2]._id, appealId: incompleteAppeal._id, status: 'reversed', expectedVersion: 0,
      }), 'APPEAL_EVIDENCE_MISSING');
      assert.equal((await ChannelModerationAppeal.findOne(incompleteScope).lean()).version, 0);
      assert.equal((await Message.findById(post.post.id).lean()).deletedForEveryone, true);
    } finally {
      await ChannelModerationAppeal.deleteOne(incompleteScope);
    }
    const reversed = await reviewChannelModerationAppeal({
      platformAdminId: users[2]._id,
      appealId: appeal.id,
      status: 'reversed',
      reason: 'Appeal evidence supports restoration',
      expectedVersion: 0,
    });
    assert.equal(reversed.status, 'reversed');
    const restoredPost = await Message.findById(post.post.id).lean();
    assert.equal(restoredPost.deletedForEveryone, false);
    assert.equal(decrypt(restoredPost.content), 'Moderation evidence source');
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ message: post.post.id }),
      1
    );

    const channelCase = await submitChannelReport({
      channelKey: channel.key,
      submitterUserId: users[1]._id,
      subjectType: 'channel',
      category: 'fraud',
      details: 'Channel-level enforcement test',
    });
    const restricted = await reviewChannelModerationCase({
      platformAdminId: users[2]._id,
      caseId: channelCase.id,
      status: 'resolved',
      outcome: 'channel_restricted',
      reason: 'Temporary platform restriction',
      expectedVersion: 0,
    });
    assert.equal((await Channel.findById(channel.id).lean()).status, 'archived');
    const restrictionAppeal = await submitChannelModerationAppeal({
      channelKey: channel.key,
      ownerUserId: users[0]._id,
      enforcementActionId: restricted.enforcementActionId,
      grounds: 'Restriction should be reversed',
    });
    await reviewChannelModerationAppeal({
      platformAdminId: users[2]._id,
      appealId: restrictionAppeal.id,
      status: 'reversed',
      reason: 'Channel restriction reversed',
      expectedVersion: 0,
    });
    assert.equal((await Channel.findById(channel.id).lean()).status, 'active');
    assert.equal((await Conversation.findById(conversationId).lean()).status, 'active');

    await expectCode(
      () => submitChannelCopyrightClaim({
        channelKey: channel.key,
        submitterUserId: users[1]._id,
        postNumber: 1,
        rightsType: 'copyright',
        details: 'Claim without declarations',
        contact: 'claimant@example.test',
        rightsStatement: 'I own the referenced work.',
      }),
      'COPYRIGHT_DECLARATION_REQUIRED'
    );
    const copyrightCase = await submitChannelCopyrightClaim({
      channelKey: channel.key,
      submitterUserId: users[1]._id,
      postNumber: 1,
      rightsType: 'copyright',
      details: 'The post reproduces my protected work.',
      contact: 'claimant@example.test',
      rightsStatement: 'I own the original protected work.',
      goodFaithConfirmed: true,
      accuracyConfirmed: true,
      authorityConfirmed: true,
    });
    const takedown = await reviewChannelModerationCase({
      platformAdminId: users[2]._id,
      caseId: copyrightCase.id,
      status: 'takedown_issued',
      outcome: 'post_removed',
      reason: 'Valid structured copyright notice',
      expectedVersion: 0,
    });
    assert.equal(takedown.moderationCase.legalHold, true);
    const countered = await submitCopyrightCounterNotice({
      channelKey: channel.key,
      caseId: copyrightCase.id,
      ownerUserId: users[0]._id,
      statement: 'I have authorization and request legal review.',
      expectedVersion: 1,
    });
    assert.equal(countered.status, 'countered');
    assert.ok(await getChannelModerationEvidenceHoldUntil({
      messageId: post.post.id,
    }));

    const withdrawable = await submitChannelReport({
      channelKey: channel.key,
      submitterUserId: users[0]._id,
      subjectType: 'channel',
      category: 'spam',
      details: 'Withdrawal path',
    });
    const withdrawn = await withdrawChannelCase({
      caseId: withdrawable.id,
      userId: users[0]._id,
      expectedVersion: 0,
    });
    assert.equal(withdrawn.status, 'withdrawn');

    const rawCopyright = await ChannelModerationCase.findById(copyrightCase.id)
      .select(
        '+submitter +detailsEncrypted +contactEncrypted +rightsStatementEncrypted '
        + '+counterNoticeEncrypted'
      )
      .lean();
    assert.ok(isCurrentEncryption(rawCopyright.detailsEncrypted));
    assert.ok(isCurrentEncryption(rawCopyright.contactEncrypted));
    assert.ok(isCurrentEncryption(rawCopyright.rightsStatementEncrypted));
    assert.ok(isCurrentEncryption(rawCopyright.counterNoticeEncrypted));
    const cleanup = await removeUserChannelModerationData({
      userId: users[1]._id,
    });
    assert.equal(cleanup.casesRedacted, 2);
    const redactedReport = await ChannelModerationCase.findById(report.id)
      .select('+submitter +detailsEncrypted')
      .lean();
    assert.equal(redactedReport.submitter == null, true);
    assert.equal(decrypt(redactedReport.detailsEncrypted), '[redacted account]');
    const preservedClaim = await ChannelModerationCase.findById(copyrightCase.id)
      .select('+submitter')
      .lean();
    assert.equal(String(preservedClaim.submitter), String(users[1]._id));

    assert.equal(
      await ChannelModerationAction.countDocuments({
        moderationCase: report.id,
      }),
      9
    );
    assert.equal(
      await MessageRevision.countDocuments({
        message: post.post.id,
        reason: { $in: ['moderation', 'system'] },
      }),
      3
    );

    console.log('channel confidential reports, platform enforcement, copyright takedown/counter-notice, appeals/restoration, legal holds, evidence retention, and account redaction integration smoke ok');
  } finally {
    if (conversationId) {
      const messageIds = await Message.find({
        conversation: conversationId,
      }).distinct('_id');
      await ChannelModerationAppeal.deleteMany({ conversation: conversationId });
      await ChannelModerationAction.deleteMany({ conversation: conversationId });
      await ChannelModerationCase.deleteMany({ conversation: conversationId });
      await ChannelPostMetric.deleteMany({ conversation: conversationId });
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ChatMessageSearchIndex.deleteMany({ conversation: conversationId });
      await ChatOutboxEvent.deleteMany({ conversation: conversationId });
      await MessageRevision.deleteMany({ message: { $in: messageIds } });
      await Message.deleteMany({ conversation: conversationId });
      await ChannelAdministrator.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-moderation-integration] Failed:', error);
  process.exitCode = 1;
});
