#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_GOVERNANCE_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-governance-pepper-at-least-thirty-two-characters';
process.env.CHAT_BOT_QUOTA_REQUIRE_DISTRIBUTED = 'false';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotReport = require('../models/BotReport');
const BotSandboxGrant = require('../models/BotSandboxGrant');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const User = require('../models/User');
const {
  authenticateBotToken,
  createBot,
  createBotToken,
  updateBot,
} = require('../services/botFoundationService');
const {
  assertBotTargetAllowed,
  listBotReportsForReview,
  putBotSandboxGrant,
  reportBot,
  reviewBotRelease,
  reviewBotReport,
  revokeBotSandboxGrant,
  submitBotReview,
} = require('../services/botGovernanceService');
const {
  consumeBotQuota,
} = require('../services/botQuotaService');
const {
  isCurrentEncryption,
} = require('../utils/encryption');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot governance integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_gov_${runId}_${index}`,
    fullName: `QA Bot Governance ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: index === 3 ? 'admin' : 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const conversationId = new mongoose.Types.ObjectId();
  const messageId = new mongoose.Types.ObjectId();
  const botObjectIds = [];

  try {
    await User.collection.insertMany(users, { ordered: true });
    await Conversation.collection.insertOne({
      _id: conversationId,
      type: 'group',
      status: 'active',
      title: 'Bot governance integration group',
      visibility: 'private',
      createdBy: users[0]._id,
      owner: users[0]._id,
      lastSequence: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await ConversationMember.collection.insertMany([
      {
        conversation: conversationId,
        user: users[0]._id,
        role: 'owner',
        status: 'active',
        joinedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        conversation: conversationId,
        user: users[2]._id,
        role: 'member',
        status: 'active',
        joinedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const createdTest = await createBot({
      ownerUserId: users[0]._id,
      username: `qag${runId}bot`,
      displayName: 'QA Governance Test Bot',
      environment: 'test',
    });
    const testBot = await BotAccount.findOne({
      botId: createdTest.botId,
    });
    botObjectIds.push(testBot._id);

    await assertBotTargetAllowed({
      bot: testBot,
      userId: users[0]._id,
      conversationType: 'bot',
    });
    await expectCode(
      () => assertBotTargetAllowed({
        bot: testBot,
        userId: users[1]._id,
        conversationType: 'bot',
      }),
      'BOT_SANDBOX_TARGET_REQUIRED'
    );
    const userGrant = await putBotSandboxGrant({
      botId: testBot.botId,
      actorUserId: users[0]._id,
      targetType: 'user',
      targetId: users[1]._id,
      durationSeconds: 600,
    });
    await assertBotTargetAllowed({
      bot: testBot,
      userId: users[1]._id,
      conversationType: 'bot',
    });
    await expectCode(
      () => assertBotTargetAllowed({
        bot: testBot,
        conversationId,
        conversationType: 'group',
      }),
      'BOT_SANDBOX_TARGET_REQUIRED'
    );
    await putBotSandboxGrant({
      botId: testBot.botId,
      actorUserId: users[0]._id,
      targetType: 'conversation',
      targetId: conversationId,
      durationSeconds: 600,
    });
    await assertBotTargetAllowed({
      bot: testBot,
      conversationId,
      conversationType: 'group',
    });
    const revoked = await revokeBotSandboxGrant({
      botId: testBot.botId,
      grantId: userGrant.grant_id,
      actorUserId: users[0]._id,
      expectedVersion: userGrant.version,
    });
    assert.equal(revoked.status, 'revoked');
    await expectCode(
      () => assertBotTargetAllowed({
        bot: testBot,
        userId: users[1]._id,
        conversationType: 'bot',
      }),
      'BOT_SANDBOX_TARGET_REQUIRED'
    );

    const quotaBot = {
      _id: new mongoose.Types.ObjectId(),
      quotas: {
        requestsPerMinute: 1,
        updatesPerMinute: 1,
        messagesPerMinute: 1,
      },
    };
    const consumed = await consumeBotQuota({
      bot: quotaBot,
      method: 'send_message',
      quotaType: 'messages',
    });
    assert.equal(consumed.remaining, 0);
    assert.equal(consumed.distributed, false);
    await expectCode(
      () => consumeBotQuota({
        bot: quotaBot,
        method: 'send_message',
        quotaType: 'messages',
      }),
      'BOT_RATE_LIMITED'
    );
    process.env.CHAT_BOT_QUOTA_REQUIRE_DISTRIBUTED = 'true';
    await expectCode(
      () => consumeBotQuota({
        bot: {
          ...quotaBot,
          _id: new mongoose.Types.ObjectId(),
        },
        method: 'get_me',
      }),
      'BOT_QUOTA_UNAVAILABLE'
    );
    process.env.CHAT_BOT_QUOTA_REQUIRE_DISTRIBUTED = 'false';

    const createdProduction = await createBot({
      ownerUserId: users[0]._id,
      username: `qap${runId}bot`,
      displayName: 'QA Governance Production Bot',
      environment: 'production',
    });
    const productionBot = await BotAccount.findOne({
      botId: createdProduction.botId,
    });
    botObjectIds.push(productionBot._id);
    const token = await createBotToken({
      botId: productionBot.botId,
      userId: users[0]._id,
      label: 'governance integration',
      scopes: ['updates:read'],
    });
    await expectCode(
      () => authenticateBotToken({
        authorization: `Bearer ${token.token}`,
      }),
      'BOT_REVIEW_REQUIRED'
    );
    const pending = await submitBotReview({
      botId: productionBot.botId,
      userId: users[0]._id,
      expectedVersion: 0,
    });
    assert.equal(pending.review_status, 'pending');
    const approved = await reviewBotRelease({
      botId: productionBot.botId,
      administratorUserId: users[3]._id,
      reviewStatus: 'approved',
      expectedVersion: pending.version,
    });
    assert.equal(approved.review_status, 'approved');
    await authenticateBotToken({
      authorization: `Bearer ${token.token}`,
      requiredScopes: ['updates:read'],
    });
    const reset = await updateBot({
      botId: productionBot.botId,
      userId: users[0]._id,
      expectedVersion: approved.version,
      description: 'Review-sensitive change',
    });
    assert.equal(reset.reviewStatus, 'not_submitted');
    await expectCode(
      () => authenticateBotToken({
        authorization: `Bearer ${token.token}`,
      }),
      'BOT_REVIEW_REQUIRED'
    );

    await Message.collection.insertOne({
      _id: messageId,
      sender: null,
      senderType: 'bot',
      botSender: testBot._id,
      botAuthor: {
        botId: testBot.botId,
        username: testBot.username,
        displayName: testBot.displayName,
        verificationStatus: testBot.verificationStatus,
        automated: true,
      },
      conversation: conversationId,
      sequence: 1,
      type: 'text',
      content: 'integration evidence only',
      encrypted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const firstReport = await reportBot({
      botId: testBot.botId,
      reporterUserId: users[2]._id,
      category: 'spam',
      details: 'Repeated unsolicited automation in this message.',
      conversationId,
      messageId,
    });
    assert.equal(firstReport.status, 'open');
    const replay = await reportBot({
      botId: testBot.botId,
      reporterUserId: users[2]._id,
      category: 'spam',
      details: 'Changed retry text is not stored twice.',
      conversationId,
      messageId,
    });
    assert.equal(replay.idempotent_replay, true);
    assert.equal(
      await BotAccount.countDocuments({
        _id: testBot._id,
        status: 'active',
      }),
      1
    );
    const secondReport = await reportBot({
      botId: testBot.botId,
      reporterUserId: users[2]._id,
      category: 'other',
      details: 'Separate review case for a restore drill.',
      conversationId,
      messageId,
    });
    const rawReport = await BotReport.findOne({
      reportId: firstReport.report_id,
    }).select('+detailsEncrypted +dedupeKey');
    assert.equal(isCurrentEncryption(rawReport.detailsEncrypted), true);
    assert.match(rawReport.dedupeKey, /^[a-f0-9]{64}$/);
    const queue = await listBotReportsForReview({
      status: 'open',
      limit: 10,
    });
    assert.equal(
      queue.items.some(item => item.report_id === firstReport.report_id),
      true
    );
    const actioned = await reviewBotReport({
      reportId: firstReport.report_id,
      administratorUserId: users[3]._id,
      status: 'actioned',
      resolution: 'Confirmed policy violation in integration drill.',
      expectedVersion: 0,
      botAction: 'suspend',
    });
    assert.equal(actioned.status, 'actioned');
    const actionReplay = await reviewBotReport({
      reportId: firstReport.report_id,
      administratorUserId: users[3]._id,
      status: 'actioned',
      resolution: 'Confirmed policy violation in integration drill.',
      expectedVersion: 0,
      botAction: 'suspend',
    });
    assert.equal(actionReplay.idempotent_replay, true);
    assert.equal(
      (await BotAccount.findById(testBot._id)).status,
      'suspended'
    );
    const suspendedBot = await BotAccount.findById(testBot._id);
    assert.equal(suspendedBot.suspensionSource, 'policy');
    await expectCode(
      () => updateBot({
        botId: testBot.botId,
        userId: users[0]._id,
        expectedVersion: suspendedBot.version,
        status: 'active',
      }),
      'BOT_POLICY_SUSPENSION_LOCKED'
    );
    await expectCode(
      () => reviewBotReport({
        reportId: firstReport.report_id,
        administratorUserId: users[3]._id,
        status: 'dismissed',
        resolution: 'Terminal state cannot be replaced.',
        expectedVersion: actioned.version,
      }),
      'BOT_REPORT_ALREADY_FINAL'
    );
    await reviewBotReport({
      reportId: secondReport.report_id,
      administratorUserId: users[3]._id,
      status: 'actioned',
      resolution: 'Restoration approved in a separately auditable case.',
      expectedVersion: 0,
      botAction: 'restore',
    });
    assert.equal(
      (await BotAccount.findById(testBot._id)).status,
      'active'
    );
    assert.equal(
      (await BotAccount.findById(testBot._id)).suspensionSource,
      'none'
    );

    const auditActions = await BotAuditEvent.distinct('action', {
      bot: { $in: botObjectIds },
    });
    for (const action of [
      'sandbox_grant_created',
      'sandbox_grant_revoked',
      'review_submitted',
      'review_approved',
      'review_reset',
      'report_bot_suspended',
      'report_bot_restored',
    ]) {
      assert.equal(auditActions.includes(action), true, action);
    }

    console.log('bot distributed aggregate/method quota and fail-closed probe, explicit user/group sandbox, production review/reset enforcement, encrypted report dedupe/manual suspension/restore/final-state and audit integration smoke ok');
  } finally {
    process.env.CHAT_BOT_QUOTA_REQUIRE_DISTRIBUTED = 'false';
    if (botObjectIds.length) {
      await Promise.all([
        BotReport.deleteMany({ bot: { $in: botObjectIds } }),
        BotSandboxGrant.deleteMany({ bot: { $in: botObjectIds } }),
        BotAuditEvent.deleteMany({ bot: { $in: botObjectIds } }),
        BotTokenCredential.deleteMany({ bot: { $in: botObjectIds } }),
        BotTeamMember.deleteMany({ bot: { $in: botObjectIds } }),
      ]);
      await BotAccount.deleteMany({ _id: { $in: botObjectIds } });
    }
    await Promise.all([
      Message.deleteMany({ _id: messageId }),
      ConversationMember.deleteMany({ conversation: conversationId }),
      Conversation.deleteMany({ _id: conversationId }),
      User.deleteMany({ _id: { $in: users.map(user => user._id) } }),
    ]);
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-governance-integration] Failed:', error);
  process.exitCode = 1;
});
