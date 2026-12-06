#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const User = require('../models/User');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-ownership-resolution');
const readArg = name => {
  const prefix = `--${name}=`;
  const arg = process.argv.find(value => value.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : '';
};
const groupId = readArg('group-id');
const selectedOwnerId = readArg('owner-id');
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const hasId = (values, id) => (
  Array.isArray(values) && values.some(value => idsEqual(value, id))
);
const requireObjectId = (value, label) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new Error(`A valid --${label}=<object-id> is required`);
  }
  return new mongoose.Types.ObjectId(value);
};

const loadResolutionPlan = async ({ session = null } = {}) => {
  const targetGroupId = requireObjectId(groupId, 'group-id');
  const targetOwnerId = requireObjectId(selectedOwnerId, 'owner-id');
  const group = await Group.findById(targetGroupId)
    .select('_id createdBy owner members admins coAdmins __v')
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!group) throw new Error('Group not found');

  const currentOwnerId = group.owner || group.createdBy;
  const currentOwnerIsMember = hasId(group.members, currentOwnerId);
  if (currentOwnerIsMember) {
    throw new Error(
      'This group already has a valid owner member; use the protected ownership-transfer API'
    );
  }
  if (!hasId(group.members, targetOwnerId)) {
    throw new Error('The selected owner must already be a current legacy group member');
  }
  if (!await User.exists({ _id: targetOwnerId }).session(session)) {
    throw new Error('The selected owner account does not exist');
  }

  return {
    group,
    targetGroupId,
    targetOwnerId,
    currentOwnerId,
  };
};

const applyResolution = () => runGroupMembershipTransaction(async session => {
  const {
    group,
    targetGroupId,
    targetOwnerId,
    currentOwnerId,
  } = await loadResolutionPlan({ session });

  const ownerUpdate = await Group.updateOne(
    { _id: targetGroupId, __v: group.__v },
    {
      $set: { owner: targetOwnerId },
      $addToSet: { admins: targetOwnerId },
      $inc: { __v: 1 },
    },
    { session, runValidators: true }
  );
  if (ownerUpdate.matchedCount !== 1) {
    throw new Error('Ownership resolution conflicted with another group update; rerun the dry run');
  }

  await Group.updateOne(
    { _id: targetGroupId },
    {
      $pull: {
        admins: currentOwnerId,
        coAdmins: { $in: [currentOwnerId, targetOwnerId] },
      },
    },
    { session }
  );

  const normalized = await reconcileNormalizedGroupState({
    groupId: targetGroupId,
    session,
    force: true,
  });
  const [conversation, ownerMembership] = await Promise.all([
    Conversation.findOne({ legacyGroup: targetGroupId })
      .select('_id owner')
      .session(session)
      .maxTimeMS(maxTimeMs),
    ConversationMember.findOne({
      conversation: normalized.conversation._id,
      user: targetOwnerId,
      status: 'active',
      role: 'owner',
    })
      .select('_id')
      .session(session)
      .maxTimeMS(maxTimeMs),
  ]);
  if (!idsEqual(conversation?.owner, targetOwnerId) || !ownerMembership) {
    throw new Error('Normalized ownership verification failed; the transaction was rolled back');
  }

  return {
    groupId: String(targetGroupId),
    previousOwnerId: String(currentOwnerId),
    selectedOwnerId: String(targetOwnerId),
    normalizedConversationId: String(conversation._id),
  };
});

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  requireObjectId(groupId, 'group-id');
  requireObjectId(selectedOwnerId, 'owner-id');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-ownership-resolution');
  }
  if (
    execute
    && (
      process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED === 'true'
      || process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED === 'true'
    )
  ) {
    throw new Error('Disable Phase 3 normalized groups and permissions before ownership repair');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  if (!execute) {
    const { group, currentOwnerId, targetOwnerId } = await loadResolutionPlan();
    console.log(JSON.stringify({
      mode: 'dry-run',
      groupId: String(group._id),
      previousOwnerId: String(currentOwnerId),
      selectedOwnerId: String(targetOwnerId),
      memberCount: group.members.length,
      eligible: true,
      changed: false,
    }));
    return;
  }

  console.log(JSON.stringify({
    mode: 'execute',
    ...(await applyResolution()),
    changed: true,
  }));
};

run()
  .catch(error => {
    console.error(`[group-ownership-resolution] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
