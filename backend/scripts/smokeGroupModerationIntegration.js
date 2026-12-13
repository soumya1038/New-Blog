#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationAdminTemplate = require('../models/ConversationAdminTemplate');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const ReadCursor = require('../models/ReadCursor');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  assertGroupJoinAllowed,
  assertMemberCanLeave,
  assertUserOwnsNoGroups,
  assignAdminTemplate,
  banMember,
  clearMemberRestriction,
  createCustomAdminTemplate,
  deleteCustomAdminTemplate,
  listPermissionTemplates,
  restrictMember,
  transferGroupOwnership,
  unbanMember,
} = require('../services/groupModerationService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const moderatedAdminId = new mongoose.Types.ObjectId();
  const nextOwnerId = new mongoose.Types.ObjectId();
  const customAdminId = new mongoose.Types.ObjectId();
  let conversationId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 moderation integration smoke',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, moderatedAdminId, nextOwnerId, customAdminId],
        admins: [ownerId],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
    });

    const promoted = await assignAdminTemplate({
      groupId,
      actorUserId: ownerId,
      targetUserId: moderatedAdminId,
      templateKey: 'moderator',
      expectedPermissionVersion: 0,
    });
    assert.equal(promoted.role, 'admin');
    assert.equal(promoted.permissionTemplate, 'moderator');
    assert.equal(promoted.permissions.banMembers, true);
    assert.equal(promoted.permissions.manageConversation, false);

    const customTemplate = await createCustomAdminTemplate({
      groupId,
      actorUserId: ownerId,
      key: 'night_moderator',
      name: 'Night moderator',
      description: 'Synthetic rollback-safe integration template',
      permissions: {
        sendMessages: true,
        sendMedia: true,
        restrictMembers: true,
        manageMessages: true,
      },
    });
    assert.equal(customTemplate.status, 'active');
    assert.equal(customTemplate.version, 1);

    const customAdmin = await assignAdminTemplate({
      groupId,
      actorUserId: ownerId,
      targetUserId: customAdminId,
      templateKey: 'night_moderator',
      expectedPermissionVersion: 0,
    });
    assert.equal(customAdmin.role, 'admin');
    assert.equal(customAdmin.permissionTemplate, 'custom');
    assert.equal(customAdmin.permissions.restrictMembers, true);
    assert.equal(customAdmin.permissions.banMembers, false);

    const templates = await listPermissionTemplates({ groupId, userId: ownerId });
    assert.ok(templates.builtIn.some(template => template.key === 'moderator'));
    assert.ok(templates.custom.some(template => template.key === 'night_moderator'));

    const restricted = await restrictMember({
      groupId,
      actorUserId: ownerId,
      targetUserId: moderatedAdminId,
      actions: ['sendMessages', 'sendMedia'],
      durationSeconds: 60,
      reason: 'Integration restriction',
      expectedModerationVersion: 0,
    });
    assert.equal(restricted.moderationVersion, 1);
    assert.deepEqual([...restricted.restrictedActions].sort(), ['sendMedia', 'sendMessages']);

    const cleared = await clearMemberRestriction({
      groupId,
      actorUserId: ownerId,
      targetUserId: moderatedAdminId,
      expectedModerationVersion: 1,
    });
    assert.equal(cleared.moderationVersion, 2);
    assert.deepEqual(cleared.restrictedActions, []);

    const banned = await banMember({
      groupId,
      actorUserId: ownerId,
      targetUserId: moderatedAdminId,
      durationSeconds: 60,
      reason: 'Integration ban',
      expectedModerationVersion: 2,
    });
    assert.equal(banned.status, 'banned');
    assert.equal(banned.moderationVersion, 3);
    assert.equal(
      await Group.exists({ _id: groupId, members: moderatedAdminId }),
      null
    );
    await assert.rejects(
      () => assertGroupJoinAllowed({ groupId, userId: moderatedAdminId }),
      error => error.code === 'GROUP_BANNED'
    );

    const unbanned = await unbanMember({
      groupId,
      actorUserId: ownerId,
      targetUserId: moderatedAdminId,
      expectedModerationVersion: 3,
    });
    assert.equal(unbanned.status, 'removed');
    assert.equal(unbanned.moderationVersion, 4);

    await runGroupMembershipTransaction(async session => {
      await assertGroupJoinAllowed({ groupId, userId: moderatedAdminId, session });
      await Group.updateOne(
        { _id: groupId },
        { $addToSet: { members: moderatedAdminId } },
        { session }
      );
      await reconcileNormalizedGroupState({ groupId, session });
    });
    const rejoined = await ConversationMember.findOne({
      conversation: conversationId,
      user: moderatedAdminId,
    }).lean();
    assert.equal(rejoined.status, 'active');
    assert.equal(rejoined.role, 'member');

    const ownership = await transferGroupOwnership({
      groupId,
      actorUserId: ownerId,
      targetUserId: nextOwnerId,
      expectedOwnerPermissionVersion: 0,
      expectedTargetPermissionVersion: 0,
    });
    assert.equal(String(ownership.owner.user), String(nextOwnerId));
    assert.equal(ownership.owner.role, 'owner');
    assert.equal(ownership.previousOwner.role, 'admin');
    const transferredGroup = await Group.findById(groupId).lean();
    assert.equal(String(transferredGroup.owner), String(nextOwnerId));
    const transferredConversation = await Conversation.findById(conversationId).lean();
    assert.equal(String(transferredConversation.owner), String(nextOwnerId));
    assertMemberCanLeave(ownership.previousOwner);
    assert.throws(
      () => assertMemberCanLeave(ownership.owner),
      error => error.code === 'OWNERSHIP_TRANSFER_REQUIRED'
    );
    await assertUserOwnsNoGroups({ userId: ownerId });
    await assert.rejects(
      () => assertUserOwnsNoGroups({ userId: nextOwnerId }),
      error => error.code === 'OWNED_GROUPS_REMAIN'
    );

    const deletedTemplate = await deleteCustomAdminTemplate({
      groupId,
      actorUserId: nextOwnerId,
      key: 'night_moderator',
      expectedVersion: 1,
    });
    assert.equal(deletedTemplate.status, 'deleted');
    assert.equal(deletedTemplate.version, 2);

    console.log('group moderation integration smoke ok');
  } finally {
    await mongoose.connection.transaction(async session => {
      const conversationIds = conversationId ? [conversationId] : (
        await Conversation.find({ legacyGroup: groupId }).select('_id').session(session).lean()
      ).map(item => item._id);
      await Promise.all([
        ConversationAdminTemplate.deleteMany({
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
    ]);
    assert.deepEqual(leftovers, [null, null], 'moderation integration records must be removed');
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch(error => {
  console.error(`[group-moderation-integration] ${error.message}`);
  process.exitCode = 1;
});
