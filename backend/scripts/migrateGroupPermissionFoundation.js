#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const {
  buildGroupMembershipPlan,
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-permission-foundation');
const batchSize = Math.max(
  10,
  Math.min(500, Number(process.env.CHAT_GROUP_MIGRATION_BATCH_SIZE) || 100)
);
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const permissionsMatch = (stored, expected) => GROUP_PERMISSION_KEYS.every(
  key => Boolean(stored?.[key]) === expected[key]
);

const migrateGroup = groupId => mongoose.connection.transaction(async session => {
  const group = await Group.findById(groupId)
    .select('createdBy owner members')
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!group) return null;

  const ownerId = group.owner || group.createdBy;
  if (!group.members.some(memberId => idsEqual(memberId, ownerId))) {
    throw new Error(`Group ${group._id} has no active legacy owner member`);
  }
  if (!group.owner) {
    group.owner = ownerId;
    await group.save({ session });
  }
  return reconcileNormalizedGroupState({ groupId: group._id, session, force: true });
});

const scan = async ({ migrate = false } = {}) => {
  const report = {
    scanned: 0,
    missingLegacyOwners: 0,
    ownerNotMember: 0,
    groupsMissingConversation: 0,
    conversationOwnerMismatches: 0,
    ownerRoleMismatches: 0,
    roleMismatches: 0,
    templateMismatches: 0,
    permissionMismatches: 0,
    activeBanLegacyMemberships: 0,
    expiredRestrictions: 0,
    migrated: 0,
  };
  let cursor = null;

  while (true) {
    const groups = await Group.find(cursor ? { _id: { $gt: cursor } } : {})
      .select('_id createdBy owner members admins coAdmins unreadCount')
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!groups.length) break;

    for (const group of groups) {
      report.scanned += 1;
      const ownerId = group.owner || group.createdBy;
      if (!group.owner) report.missingLegacyOwners += 1;
      if (!(group.members || []).some(memberId => idsEqual(memberId, ownerId))) {
        report.ownerNotMember += 1;
      }

      const conversation = await Conversation.findOne({ legacyGroup: group._id })
        .select('_id owner lastSequence')
        .lean()
        .maxTimeMS(maxTimeMs);
      if (!conversation) {
        report.groupsMissingConversation += 1;
      } else {
        if (!idsEqual(conversation.owner, ownerId)) {
          report.conversationOwnerMismatches += 1;
        }
        const memberships = await ConversationMember.find({
          conversation: conversation._id,
        })
          .select(
            'user role status permissionTemplate permissions restrictedActions restrictedUntil'
          )
          .lean()
          .maxTimeMS(maxTimeMs);
        const activeByUser = new Map(
          memberships
            .filter(member => member.status === 'active')
            .map(member => [String(member.user), member])
        );
        const activeOwners = memberships.filter(member => (
          member.status === 'active' && member.role === 'owner'
        ));
        if (
          activeOwners.length !== 1
          || !idsEqual(activeOwners[0]?.user, ownerId)
        ) {
          report.ownerRoleMismatches += 1;
        }

        const plan = buildGroupMembershipPlan({
          group,
          lastSequence: conversation.lastSequence,
        });
        plan.forEach(expected => {
          const stored = activeByUser.get(expected.userId);
          if (!stored) return;
          if (stored.role !== expected.role) report.roleMismatches += 1;
          if (stored.permissionTemplate !== expected.permissionTemplate) {
            report.templateMismatches += 1;
          }
          if (!permissionsMatch(stored.permissions, expected.permissions)) {
            report.permissionMismatches += 1;
          }
        });

        const legacyMembers = new Set((group.members || []).map(String));
        memberships.forEach(member => {
          if (member.status === 'banned' && legacyMembers.has(String(member.user))) {
            report.activeBanLegacyMemberships += 1;
          }
          if (
            member.status === 'active'
            && member.restrictedActions?.length
            && member.restrictedUntil
            && new Date(member.restrictedUntil) <= new Date()
          ) {
            report.expiredRestrictions += 1;
          }
        });
      }

      if (migrate) {
        await migrateGroup(group._id);
        report.migrated += 1;
      }
    }

    cursor = groups[groups.length - 1]._id;
  }

  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-permission-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED before migration execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && audit.ownerNotMember > 0) {
    throw new Error(
      'Execution blocked: one or more groups have no legacy owner member; resolve each with the explicit ownership-resolution workflow'
    );
  }

  const result = execute ? await scan({ migrate: true }) : audit;
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...result,
  }));
};

run()
  .catch(error => {
    console.error(`[group-permission-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
