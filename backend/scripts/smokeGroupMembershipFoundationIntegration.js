#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const ReadCursor = require('../models/ReadCursor');
const { ensureGroupConversation } = require('../services/conversationFoundationService');
const {
  archiveNormalizedGroupState,
  getNormalizedGroupActor,
  markNormalizedGroupRead,
  reconcileNormalizedGroupState,
  removeUserFromSingleGroup,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');

const rollbackMarker = new Error('ROLLBACK_PHASE3_GROUP_FOUNDATION_SMOKE');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') throw new Error('Synthetic group membership smoke is disabled in production');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, monitorCommands: true });
  const client = mongoose.connection.getClient();

  const groupId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const fixtureMembers = [ownerId, adminId, memberId, ...Array.from({ length: 97 }, () => new mongoose.Types.ObjectId())];
  let conversationId;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 3 rollback smoke',
        createdBy: ownerId,
        owner: ownerId,
        members: fixtureMembers,
        admins: [ownerId],
        coAdmins: [adminId],
        unreadCount: [
          { user: ownerId, count: 0 },
          { user: adminId, count: 3 },
          { user: memberId, count: 99 },
        ],
      });
      await group.save({ session });
      const membershipUpdateSizes = [];
      const observe = ({ commandName, command }) => {
        if (commandName === 'update' && command.update === ConversationMember.collection.name) {
          membershipUpdateSizes.push(command.updates.length);
        }
      };
      client.on('commandStarted', observe);
      try {
        const seeded = await ensureGroupConversation({ groupId, session, refreshFromLegacy: false });
        conversationId = seeded._id;
      } finally {
        client.off('commandStarted', observe);
      }
      assert.deepEqual(membershipUpdateSizes, [fixtureMembers.length], 'Membership initialization must use one database batch');
      const seededMembers = await ConversationMember.find({ conversation: conversationId }).session(session).lean();
      assert.equal(seededMembers.length, fixtureMembers.length);
      const seededRoles = new Map(seededMembers.map(member => [String(member.user), member.role]));
      const expectedRoles = new Map(fixtureMembers.map(id => [String(id), id === ownerId ? 'owner' : id === adminId ? 'admin' : 'member']));
      assert.deepEqual(seededRoles, expectedRoles);
      assert.ok(seededMembers.every(member => member.status === 'active' && member.leftAt === null && member.historyStartSequence === 0));

      const memberScope = { conversation: conversationId, user: memberId };
      const originalJoinTime = seededMembers.find(member => String(member.user) === String(memberId)).joinedAt;
      assert.ok(originalJoinTime instanceof Date);
      await ConversationMember.updateOne(memberScope, { $set: { notificationLevel: 'muted' } }, { session });
      await ensureGroupConversation({ groupId, session });
      const refreshedMember = await ConversationMember.findOne(memberScope).session(session).lean();
      assert.equal(refreshedMember.notificationLevel, 'muted');
      assert.deepEqual(refreshedMember.joinedAt, originalJoinTime);

      await reconcileNormalizedGroupState({ groupId, session });

      const conversation = await Conversation.findOne({ legacyGroup: groupId })
        .session(session);
      assert.ok(conversation, 'normalized conversation should be created');

      let memberships = await ConversationMember.find({
        conversation: conversation._id,
      }).session(session).lean();
      const membershipByUser = new Map(
        memberships.map(membership => [String(membership.user), membership])
      );
      assert.equal(membershipByUser.get(String(ownerId)).role, 'owner');
      assert.equal(membershipByUser.get(String(adminId)).role, 'admin');
      assert.equal(membershipByUser.get(String(adminId)).permissions.manageMembers, true);
      assert.equal(membershipByUser.get(String(memberId)).role, 'member');
      assert.equal(membershipByUser.get(String(memberId)).permissions.manageMembers, false);

      conversation.lastSequence = 10;
      await conversation.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });

      let cursors = await ReadCursor.find({
        conversation: conversation._id,
        topicKey: '',
      }).session(session).lean();
      let cursorByUser = new Map(cursors.map(cursor => [String(cursor.user), cursor]));
      assert.equal(cursorByUser.get(String(ownerId)).readSequence, 10);
      assert.equal(cursorByUser.get(String(adminId)).readSequence, 7);
      assert.equal(cursorByUser.get(String(memberId)).readSequence, 0);
      assert.equal(cursorByUser.get(String(memberId)).deliveredSequence, 10);

      await removeUserFromSingleGroup({ groupId, userId: memberId, session });

      const removed = await ConversationMember.findOne({
        conversation: conversation._id,
        user: memberId,
      }).session(session).lean();
      assert.equal(removed.status, 'removed');
      assert.ok(removed.leftAt);

      const groupAfterRemoval = await Group.findById(groupId).session(session);
      groupAfterRemoval.members.addToSet(memberId);
      await groupAfterRemoval.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });
      const reactivated = await ConversationMember.findOne({
        conversation: conversation._id,
        user: memberId,
      }).session(session).lean();
      assert.equal(reactivated.status, 'active');
      assert.equal(reactivated.leftAt, null);

      const actor = await getNormalizedGroupActor({
        groupId,
        userId: adminId,
        roles: ['owner', 'admin'],
        session,
      });
      assert.equal(actor.membership.role, 'admin');
      await markNormalizedGroupRead({ groupId, userId: adminId, session });
      const adminCursor = await ReadCursor.findOne({
        conversation: conversation._id,
        user: adminId,
        topicKey: '',
      }).session(session).lean();
      assert.equal(adminCursor.readSequence, 10);
      assert.equal(adminCursor.deliveredSequence, 10);

      await archiveNormalizedGroupState({ groupId, session });
      const archived = await Conversation.findById(conversation._id).session(session).lean();
      assert.equal(archived.status, 'archived');
      const activeCount = await ConversationMember.countDocuments({
        conversation: conversation._id,
        status: 'active',
      }).session(session);
      assert.equal(activeCount, 0);

      throw rollbackMarker;
    });
    throw new Error('Rollback marker was not raised');
  } catch (error) {
    if (error !== rollbackMarker && error.message !== rollbackMarker.message) throw error;
  }

  const persistedGroup = await Group.exists({ _id: groupId });
  const persistedConversation = await Conversation.exists({ legacyGroup: groupId });
  assert.equal(persistedGroup, null, 'rollback smoke group must not persist');
  assert.equal(persistedConversation, null, 'rollback smoke conversation must not persist');
  assert.equal(await ConversationMember.exists({ conversation: conversationId }), null, 'bulk membership writes must not outlive rollback');

  console.log(`group membership foundation integration smoke ok (${fixtureMembers.length} synthetic memberships in one database update, rolled back)`);
};

run()
  .catch(error => {
    console.error(`[group-membership-foundation-smoke] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
