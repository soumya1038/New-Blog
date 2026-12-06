#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_DISCOVERY_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const Group = require('../models/Group');
const ReadCursor = require('../models/ReadCursor');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  assertGroupContentMayBeForwarded,
  getConversationContentPolicy,
  getDiscoverySettings,
  getGroupHistoryAccess,
  joinPublicGroup,
  resolvePublicGroup,
  searchPublicGroups,
  updateDiscoverySettings,
} = require('../services/groupDiscoveryService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const suffix = new mongoose.Types.ObjectId().toString().slice(-8);
  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const existingMemberId = new mongoose.Types.ObjectId();
  const newMemberId = new mongoose.Types.ObjectId();
  const firstUsername = `phase_${suffix}`;
  const secondUsername = `renamed_${suffix}`;
  const thirdUsername = `public_${suffix}`;
  let conversationId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: `Phase 3 discovery ${suffix}`,
        description: 'Synthetic public discovery integration record',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, existingMemberId],
        admins: [ownerId],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
      await Conversation.updateOne(
        { _id: conversationId },
        { $set: { lastSequence: 7 } },
        { session }
      );
    });

    const published = await updateDiscoverySettings({
      groupId,
      actorUserId: ownerId,
      visibility: 'public',
      username: firstUsername,
      historyVisibility: 'new_members',
      contentProtectionEnabled: true,
      expectedVersion: 0,
    });
    assert.equal(published.visibility, 'public');
    assert.equal(published.username, firstUsername);
    assert.equal(published.historyVisibility, 'new_members');
    assert.equal(published.contentProtectionEnabled, true);
    assert.equal(published.version, 1);

    const [publishedGroup, publishedConversation, activeIdentity] = await Promise.all([
      Group.findById(groupId).lean(),
      Conversation.findById(conversationId).lean(),
      ConversationPublicIdentity.findOne({
        conversation: conversationId,
        status: 'active',
      }).lean(),
    ]);
    assert.equal(publishedGroup.publicUsername, firstUsername);
    assert.equal(publishedConversation.publicUsername, firstUsername);
    assert.equal(activeIdentity.username, firstUsername);

    const settings = await getDiscoverySettings({
      groupId,
      actorUserId: ownerId,
    });
    assert.equal(settings.version, 1);
    await assert.rejects(
      () => updateDiscoverySettings({
        groupId,
        actorUserId: existingMemberId,
        visibility: 'private',
        expectedVersion: 1,
      }),
      error => Number(error.statusCode) === 403
    );

    const resolved = await resolvePublicGroup({ username: firstUsername });
    assert.equal(resolved.username, firstUsername);
    assert.equal(resolved.redirected, false);
    assert.equal(Object.prototype.hasOwnProperty.call(resolved, 'members'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(resolved, 'groupId'), false);
    const search = await searchPublicGroups({ query: suffix, limit: 10 });
    assert.ok(search.some(item => item.username === firstUsername));

    const joined = await joinPublicGroup({
      username: firstUsername,
      userId: newMemberId,
    });
    assert.equal(joined.outcome, 'joined');
    const newMembership = await ConversationMember.findOne({
      conversation: conversationId,
      user: newMemberId,
    }).lean();
    assert.equal(newMembership.status, 'active');
    assert.equal(newMembership.historyStartSequence, 8);
    const existingMembership = await ConversationMember.findOne({
      conversation: conversationId,
      user: existingMemberId,
    }).lean();
    assert.equal(existingMembership.historyStartSequence, 0);
    const access = await getGroupHistoryAccess({
      groupId,
      userId: newMemberId,
    });
    assert.equal(access.historyStartSequence, 8);
    assert.equal(access.contentProtectionEnabled, true);
    await assert.rejects(
      () => assertGroupContentMayBeForwarded({ groupId }),
      error => error.code === 'CONTENT_PROTECTED'
    );
    const contentPolicy = await getConversationContentPolicy({ conversationId });
    assert.equal(contentPolicy.contentProtectionEnabled, true);

    const renamed = await updateDiscoverySettings({
      groupId,
      actorUserId: ownerId,
      username: secondUsername,
      expectedVersion: 1,
    });
    assert.equal(renamed.username, secondUsername);
    assert.equal(renamed.version, 2);
    const redirect = await resolvePublicGroup({ username: firstUsername });
    assert.equal(redirect.redirected, true);
    assert.equal(redirect.username, secondUsername);
    assert.equal(redirect.canonicalPath, `/g/${secondUsername}`);

    await assert.rejects(
      () => updateDiscoverySettings({
        groupId,
        actorUserId: ownerId,
        visibility: 'private',
        expectedVersion: 1,
      }),
      error => error.code === 'VERSION_CONFLICT'
    );
    const stillPublic = await Conversation.findById(conversationId).lean();
    assert.equal(stillPublic.visibility, 'public');
    assert.equal(stillPublic.publicUsername, secondUsername);

    const privateSettings = await updateDiscoverySettings({
      groupId,
      actorUserId: ownerId,
      visibility: 'private',
      contentProtectionEnabled: false,
      expectedVersion: 2,
    });
    assert.equal(privateSettings.visibility, 'private');
    assert.equal(privateSettings.username, null);
    assert.equal(privateSettings.version, 3);
    await assert.rejects(
      () => resolvePublicGroup({ username: secondUsername }),
      error => error.code === 'PUBLIC_GROUP_NOT_FOUND'
    );

    const republished = await updateDiscoverySettings({
      groupId,
      actorUserId: ownerId,
      visibility: 'public',
      username: thirdUsername,
      historyVisibility: 'all',
      expectedVersion: 3,
    });
    assert.equal(republished.username, thirdUsername);
    assert.equal(republished.historyVisibility, 'all');
    assert.equal(republished.version, 4);
    const identityCounts = await ConversationPublicIdentity.aggregate([
      { $match: { conversation: conversationId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    assert.equal(identityCounts.find(item => item._id === 'active')?.count, 1);
    assert.equal(identityCounts.find(item => item._id === 'redirect')?.count, 2);

    console.log('group discovery integration smoke ok');
  } finally {
    await mongoose.connection.transaction(async session => {
      const conversationIds = conversationId ? [conversationId] : (
        await Conversation.find({ legacyGroup: groupId }).select('_id').session(session).lean()
      ).map(item => item._id);
      await Promise.all([
        ConversationPublicIdentity.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }).session(session),
        Conversation.deleteMany({ legacyGroup: groupId }).session(session),
        Group.deleteMany({ _id: groupId }).session(session),
      ]);
    }).catch(() => {});

    const leftovers = await Promise.all([
      Group.exists({ _id: groupId }),
      Conversation.exists({ legacyGroup: groupId }),
      ConversationPublicIdentity.exists({ conversation: conversationId }),
    ]);
    assert.deepEqual(leftovers, [null, null, null], 'discovery integration records must be removed');
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-discovery-integration] ${error.stack || error.message}`);
  process.exitCode = 1;
});
