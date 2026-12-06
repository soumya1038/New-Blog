#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_BOT_MAX_ACTIVE_TOKENS = '3';
process.env.CHAT_BOT_MAX_TEAM_MEMBERS = '5';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const User = require('../models/User');
const {
  assertUserOwnsNoBots,
  authenticateBotToken,
  createBot,
  createBotToken,
  getBot,
  listBotAuditEvents,
  listBotTeam,
  listBotTokens,
  putBotTeamMember,
  removeBotTeamMember,
  removeUserBotData,
  revokeBotToken,
  rotateBotToken,
  setBotVerification,
  updateBot,
} = require('../services/botFoundationService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot foundation integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_${runId}_${index}`,
    fullName: `QA Bot ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: index === 3 ? 'admin' : 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let botObjectId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qa${runId}bot`,
      displayName: `QA Bot ${runId}`,
      description: 'Phase 7 foundation integration',
      environment: 'test',
    });
    assert.match(created.botId, /^[0-9a-f-]{36}$/);
    assert.equal(created.privacyMode, 'enabled');
    assert.equal(created.teamRole, 'owner');
    assert.deepEqual(created.allowedScopes, ['updates:read']);
    assert.equal(await User.countDocuments({ username: created.username }), 0);
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;

    await expectCode(
      () => getBot({ botId: created.botId, userId: users[1]._id }),
      'BOT_PERMISSION_DENIED'
    );
    const administrator = await putBotTeamMember({
      botId: created.botId,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      role: 'administrator',
    });
    const developer = await putBotTeamMember({
      botId: created.botId,
      actorUserId: users[0]._id,
      targetUserId: users[2]._id,
      role: 'developer',
    });
    assert.equal((await listBotTeam({
      botId: created.botId,
      userId: users[2]._id,
    })).length, 3);
    const ownerMembership = await BotTeamMember.findOne({
      bot: botObjectId,
      role: 'owner',
    });
    await expectCode(
      () => removeBotTeamMember({
        botId: created.botId,
        actorUserId: users[0]._id,
        membershipId: ownerMembership.membershipId,
        expectedVersion: 0,
      }),
      'BOT_OWNER_ROLE_PROTECTED'
    );

    const updated = await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: ['updates:read', 'messages:write'],
      privacyMode: 'enabled',
    });
    assert.equal(updated.version, 1);
    await expectCode(
      () => updateBot({
        botId: created.botId,
        userId: users[0]._id,
        expectedVersion: 0,
        displayName: 'Stale',
      }),
      'BOT_VERSION_CONFLICT'
    );
    await expectCode(
      () => createBotToken({
        botId: created.botId,
        userId: users[2]._id,
        label: 'developer denied',
        scopes: ['updates:read'],
      }),
      'BOT_PERMISSION_DENIED'
    );

    const issued = await createBotToken({
      botId: created.botId,
      userId: users[1]._id,
      label: 'integration primary',
      scopes: ['updates:read', 'messages:write'],
      ttlDays: 7,
    });
    assert.match(issued.token, /^lkn_bot_v1_/);
    assert.equal(issued.token.includes(issued.tokenId), true);
    const rawCredential = await BotTokenCredential.collection.findOne({
      tokenId: issued.tokenId,
    });
    assert.equal(rawCredential.token, undefined);
    assert.equal(rawCredential.secret, undefined);
    assert.match(rawCredential.tokenHash, /^[a-f0-9]{64}$/);
    assert.notEqual(rawCredential.tokenHash, issued.token);
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write'],
    });
    assert.equal(authenticated.bot.botId, created.botId);
    await expectCode(
      () => authenticateBotToken({
        authorization: `Bearer ${issued.token}`,
        requiredScopes: ['groups:write'],
      }),
      'BOT_SCOPE_REQUIRED'
    );

    const rotated = await rotateBotToken({
      botId: created.botId,
      tokenId: issued.tokenId,
      userId: users[0]._id,
      reason: 'Leaked-token drill',
    });
    assert.notEqual(rotated.tokenId, issued.tokenId);
    await expectCode(
      () => authenticateBotToken({
        authorization: `Bearer ${issued.token}`,
      }),
      'BOT_TOKEN_INVALID'
    );
    await authenticateBotToken({
      authorization: `Bearer ${rotated.token}`,
      requiredScopes: ['updates:read'],
    });
    await revokeBotToken({
      botId: created.botId,
      tokenId: rotated.tokenId,
      userId: users[0]._id,
      reason: 'Leaked-token drill complete',
    });
    await expectCode(
      () => authenticateBotToken({
        authorization: `Bearer ${rotated.token}`,
      }),
      'BOT_TOKEN_INVALID'
    );
    const listedTokens = await listBotTokens({
      botId: created.botId,
      userId: users[1]._id,
    });
    assert.equal(listedTokens.some(row => 'token' in row), false);
    assert.equal(listedTokens.some(row => row.status === 'rotated'), true);
    assert.equal(listedTokens.some(row => row.status === 'revoked'), true);

    const verification = await setBotVerification({
      botId: created.botId,
      administratorUserId: users[3]._id,
      verificationStatus: 'verified',
      reason: 'Integration-only verification',
    });
    assert.equal(verification.verificationStatus, 'verified');
    const audit = await listBotAuditEvents({
      botId: created.botId,
      userId: users[2]._id,
    });
    assert.equal(audit.items.some(row => row.action === 'token_rotated'), true);
    assert.equal(
      audit.items.some(row => row.tokenPrefix?.includes(issued.token)),
      false
    );

    await expectCode(
      () => assertUserOwnsNoBots({ userId: users[0]._id }),
      'BOT_OWNERSHIP_TRANSFER_REQUIRED'
    );
    const removed = await removeUserBotData({ userId: users[2]._id });
    assert.equal(removed.removedMemberships, 1);
    const removedDeveloper = await BotTeamMember.findOne({
      membershipId: developer.membershipId,
    }).select('+addedBy +removedBy');
    assert.equal(removedDeveloper.status, 'removed');
    assert.equal(removedDeveloper.addedBy, null);
    const removalAudit = await BotAuditEvent.findOne({
      bot: botObjectId,
      action: 'team_account_removed',
      membershipId: developer.membershipId,
    }).select('+actorUser +targetUser');
    assert.equal(removalAudit.actorUser, null);
    assert.equal(removalAudit.targetUser, null);

    const removedAdmin = await removeBotTeamMember({
      botId: created.botId,
      actorUserId: users[0]._id,
      membershipId: administrator.membershipId,
      expectedVersion: administrator.version,
      reason: 'Integration cleanup',
    });
    assert.equal(removedAdmin.status, 'removed');

    console.log('bot separate identity, privacy default, owner/team authorization, scoped one-time keyed token, authentication, immediate rotate/revoke, audit trace, verification and account cleanup integration smoke ok');
  } finally {
    if (botObjectId) {
      await Promise.all([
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
  console.error('[bot-foundation-integration] Failed:', error);
  process.exitCode = 1;
});
