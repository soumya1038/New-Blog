#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Group = require('../models/Group');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ReadCursor = require('../models/ReadCursor');
const {
  buildGroupMembershipPlan,
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-membership-foundation');
const batchSize = Math.max(10, Math.min(500, Number(process.env.CHAT_GROUP_MIGRATION_BATCH_SIZE) || 100));
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const ids = values => [...new Set((values || []).map(String).filter(mongoose.isValidObjectId))];
const permissionFields = GROUP_PERMISSION_KEYS;

const migrateGroup = async group => mongoose.connection.transaction(session => (
  reconcileNormalizedGroupState({ groupId: group._id, session, force: true })
));

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) throw new Error('Execution requires --confirm-group-membership-foundation');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  let cursor = null;
  let scanned = 0;
  let groupsMissingConversation = 0;
  let missingActiveMemberships = 0;
  let staleActiveMemberships = 0;
  let roleMismatches = 0;
  let templateMismatches = 0;
  let permissionMismatches = 0;
  let missingReadCursors = 0;
  let laggingReadCursors = 0;
  let migrated = 0;
  while (true) {
    const groups = await Group.find(cursor ? { _id: { $gt: cursor } } : {}).select('_id members admins coAdmins createdBy owner unreadCount').sort({ _id: 1 }).limit(batchSize).lean().maxTimeMS(maxTimeMs);
    if (!groups.length) break;
    for (const group of groups) {
      scanned += 1;
      const memberIds = ids(group.members);
      const conversation = await Conversation.findOne({ legacyGroup: group._id }).select('_id lastSequence').lean().maxTimeMS(maxTimeMs);
      if (!conversation) groupsMissingConversation += 1;
      else {
        const plan = buildGroupMembershipPlan({ group, lastSequence: conversation.lastSequence });
        const memberships = await ConversationMember.find({
          conversation: conversation._id,
          status: 'active',
        }).select('user role permissionTemplate permissions').lean().maxTimeMS(maxTimeMs);
        const activeByUser = new Map(memberships.map(item => [String(item.user), item]));
        missingActiveMemberships += memberIds.filter(id => !activeByUser.has(id)).length;
        staleActiveMemberships += [...activeByUser.keys()].filter(id => !memberIds.includes(id)).length;
        plan.forEach(member => {
          const active = activeByUser.get(member.userId);
          if (!active) return;
          if (active.role !== member.role) roleMismatches += 1;
          if (active.permissionTemplate !== member.permissionTemplate) templateMismatches += 1;
          if (permissionFields.some(field => Boolean(active.permissions?.[field]) !== member.permissions[field])) {
            permissionMismatches += 1;
          }
        });

        const readCursors = await ReadCursor.find({
          conversation: conversation._id,
          user: { $in: memberIds },
          topicKey: '',
        }).select('user deliveredSequence readSequence').lean().maxTimeMS(maxTimeMs);
        const readCursorByUser = new Map(readCursors.map(item => [String(item.user), item]));
        missingReadCursors += memberIds.filter(id => !readCursorByUser.has(id)).length;
        plan.forEach(member => {
          const readCursor = readCursorByUser.get(member.userId);
          if (!readCursor) return;
          if (
            Number(readCursor.deliveredSequence) < member.deliveredSequence
            || Number(readCursor.readSequence) < member.readSequence
          ) {
            laggingReadCursors += 1;
          }
        });
      }
      if (execute) { await migrateGroup(group); migrated += 1; }
    }
    cursor = groups[groups.length - 1]._id;
  }
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    scanned,
    groupsMissingConversation,
    missingActiveMemberships,
    staleActiveMemberships,
    roleMismatches,
    templateMismatches,
    permissionMismatches,
    missingReadCursors,
    laggingReadCursors,
    migrated,
  }));
  await mongoose.disconnect();
};

run().catch(async error => { console.error(`[group-membership-migration] ${error.message}`); await mongoose.disconnect().catch(() => {}); process.exit(1); });
