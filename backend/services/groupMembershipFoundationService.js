const mongoose = require('mongoose');
const { majorityTransactionOptions } = require('../utils/chatTransaction');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const ReadCursor = require('../models/ReadCursor');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const { ensureGroupConversation } = require('./conversationFoundationService');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  normalizePermissionOverrides,
  resolveGroupPermissions,
  templateForRole,
} = require('../utils/groupPermissionTemplates');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const ACTIVE_STATUS = 'active';
const ROOT_TOPIC_KEY = '';

const normalizedGroupsEnabled = () => isChatPhase3FeatureEnabled('normalizedGroups');

const toIds = (values = []) => [
  ...new Set(
    (Array.isArray(values) ? values : [values])
      .map(value => String(value?._id || value || '').trim())
      .filter(mongoose.isValidObjectId)
  ),
];

const legacyRoleFor = (group, userId) => {
  const id = String(userId?._id || userId || '');
  const ownerId = group?.owner?._id || group?.owner || group?.createdBy?._id || group?.createdBy;
  if (id === String(ownerId || '')) return 'owner';
  if (toIds(group?.admins).includes(id) || toIds(group?.coAdmins).includes(id)) return 'admin';
  return 'member';
};

const permissionsForRole = role => resolveGroupPermissions({
  template: templateForRole(role),
});

const buildGroupMembershipPlan = ({ group, lastSequence = 0 }) => {
  const safeLastSequence = Math.max(0, Number(lastSequence) || 0);
  const unreadByUser = new Map(
    (group?.unreadCount || []).map(entry => [
      String(entry?.user?._id || entry?.user || ''),
      Math.min(safeLastSequence, Math.max(0, Number(entry?.count) || 0)),
    ])
  );

  return toIds(group?.members).map(userId => {
    const role = legacyRoleFor(group, userId);
    const permissionTemplate = templateForRole(role);
    return {
      userId,
      role,
      permissionTemplate,
      permissions: permissionsForRole(role),
      deliveredSequence: safeLastSequence,
      readSequence: safeLastSequence - (unreadByUser.get(userId) || 0),
    };
  });
};

const reconcileNormalizedGroupState = async ({
  groupId,
  session = null,
  force = false,
} = {}) => {
  if (!force && !normalizedGroupsEnabled()) return null;
  if (!mongoose.isValidObjectId(groupId)) {
    throw Object.assign(new Error('Invalid group'), { statusCode: 400 });
  }

  const group = await Group.findById(groupId)
    .select('members admins coAdmins createdBy owner unreadCount')
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!group) {
    throw Object.assign(new Error('Group not found'), { statusCode: 404 });
  }

  const conversation = await ensureGroupConversation({
    groupId: group._id,
    session,
    refreshFromLegacy: true,
    repairMemberships: false,
  });
  const plan = buildGroupMembershipPlan({
    group,
    lastSequence: conversation.lastSequence,
  });
  const now = new Date();
  if (
    (
      isChatPhase3FeatureEnabled('groupPermissions')
      || isChatPhase3FeatureEnabled('groupDiscovery')
      || isChatPhase3FeatureEnabled('groupAntiAbuse')
    )
    && plan.length
  ) {
    const existingMemberships = await ConversationMember.find({
      conversation: conversation._id,
      user: { $in: plan.map(member => member.userId) },
    })
      .select('user role status permissionTemplate permissions historyStartSequence joinedAt')
      .session(session)
      .lean()
      .maxTimeMS(maxTimeMs);
    const existingByUser = new Map(
      existingMemberships.map(member => [String(member.user), member])
    );
    plan.forEach(member => {
      const existing = existingByUser.get(member.userId);
      if (
        isChatPhase3FeatureEnabled('groupPermissions')
        && member.role === 'admin'
        && existing?.role === 'admin'
      ) {
        member.permissionTemplate = existing.permissionTemplate || 'community_admin';
        member.permissions = {
          ...permissionsForRole('admin'),
          ...normalizePermissionOverrides(existing.permissions),
        };
      }
      const preservesJoinTime = (
        isChatPhase3FeatureEnabled('groupDiscovery')
        || isChatPhase3FeatureEnabled('groupAntiAbuse')
      );
      const isContinuingMembership = existing?.status === ACTIVE_STATUS;
      if (isChatPhase3FeatureEnabled('groupDiscovery')) {
        member.historyStartSequence = isContinuingMembership
          ? Math.max(0, Number(existing.historyStartSequence) || 0)
          : (
            conversation.historyVisibility === 'new_members'
              ? Math.max(0, Number(conversation.lastSequence) || 0) + 1
              : 0
          );
      }
      if (preservesJoinTime) {
        member.joinedAt = isContinuingMembership && existing.joinedAt
          ? existing.joinedAt
          : now;
      }
    });
  }
  const activeMemberIds = plan.map(member => member.userId);

  await ConversationMember.updateMany(
    {
      conversation: conversation._id,
      status: ACTIVE_STATUS,
      user: { $nin: activeMemberIds },
    },
    {
      $set: {
        status: 'removed',
        leftAt: now,
      },
    },
    { session, maxTimeMS: maxTimeMs }
  );

  if (plan.length) {
    await ConversationMember.bulkWrite(
      plan.map(member => ({
        updateOne: {
          filter: {
            conversation: conversation._id,
            user: member.userId,
          },
          update: {
            $set: {
              status: ACTIVE_STATUS,
              role: member.role,
              permissionTemplate: member.permissionTemplate,
              permissions: member.permissions,
              leftAt: null,
              ...(member.historyStartSequence === undefined
                ? {}
                : { historyStartSequence: member.historyStartSequence }),
              ...(member.joinedAt === undefined ? {} : { joinedAt: member.joinedAt }),
            },
            $setOnInsert: {
              conversation: conversation._id,
              user: member.userId,
              ...(member.joinedAt === undefined ? { joinedAt: now } : {}),
            },
          },
          upsert: true,
        },
      })),
      { ordered: true, session, maxTimeMS: maxTimeMs }
    );

    await ReadCursor.bulkWrite(
      plan.map(member => ({
        updateOne: {
          filter: {
            conversation: conversation._id,
            user: member.userId,
            topicKey: ROOT_TOPIC_KEY,
          },
          update: {
            $max: {
              deliveredSequence: member.deliveredSequence,
              readSequence: member.readSequence,
            },
            $setOnInsert: {
              conversation: conversation._id,
              user: member.userId,
              topicKey: ROOT_TOPIC_KEY,
            },
          },
          upsert: true,
        },
      })),
      { ordered: true, session, maxTimeMS: maxTimeMs }
    );
  }

  if (isChatPhase3FeatureEnabled('groupAntiAbuse')) {
    await ConversationGroupPolicy.findOneAndUpdate(
      { conversation: conversation._id },
      {
        $setOnInsert: {
          conversation: conversation._id,
          legacyGroup: group._id,
          version: 0,
          slowModeSeconds: 0,
          floodWindowSeconds: 10,
          floodMaxMessages: 0,
          newMemberRestrictionSeconds: 0,
          newMembersCanSendLinks: true,
          newMembersCanSendMedia: true,
          linkMode: 'allow',
          minimumAccountAgeSeconds: 0,
          requireVerifiedToPost: false,
          blockGuestPosting: false,
          reviewUnverifiedLinks: false,
          adminBypass: true,
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
        session,
        maxTimeMS: maxTimeMs,
      }
    );
    if (plan.length) {
      await GroupMemberSendState.bulkWrite(
        plan.map(member => ({
          updateOne: {
            filter: {
              conversation: conversation._id,
              user: member.userId,
            },
            update: {
              $setOnInsert: {
                conversation: conversation._id,
                user: member.userId,
                lastMessageAt: null,
                windowStartedAt: null,
                windowCount: 0,
                version: 0,
              },
            },
            upsert: true,
          },
        })),
        { ordered: true, session, maxTimeMS: maxTimeMs }
      );
    }
  }

  return { conversation, memberCount: plan.length };
};

const archiveNormalizedGroupState = async ({
  groupId,
  session = null,
  force = false,
} = {}) => {
  if (!force && !normalizedGroupsEnabled()) return null;

  const conversation = await Conversation.findOneAndUpdate(
    { legacyGroup: groupId },
    {
      $set: {
        status: 'archived',
        deletedAt: new Date(),
      },
    },
    { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
  );
  if (!conversation) return null;

  await ConversationMember.updateMany(
    {
      conversation: conversation._id,
      status: ACTIVE_STATUS,
    },
    {
      $set: {
        status: 'removed',
        leftAt: new Date(),
      },
    },
    { session, maxTimeMS: maxTimeMs }
  );

  return conversation;
};

const getNormalizedGroupActor = async ({
  groupId,
  userId,
  roles = [],
  session = null,
} = {}) => {
  if (!normalizedGroupsEnabled()) return null;

  const conversation = await Conversation.findOne({
    legacyGroup: groupId,
    status: ACTIVE_STATUS,
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!conversation) {
    throw Object.assign(new Error('Normalized group state is not ready'), { statusCode: 409 });
  }

  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: userId,
    status: ACTIVE_STATUS,
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!membership) {
    throw Object.assign(new Error('Not a member of this group'), { statusCode: 403 });
  }

  const acceptedRoles = Array.isArray(roles) ? roles : [];
  if (acceptedRoles.length && !acceptedRoles.includes(membership.role)) {
    throw Object.assign(new Error('Insufficient group role'), { statusCode: 403 });
  }

  return { conversation, membership };
};

const getNormalizedGroupActivity = async ({ groupIds = [], userId } = {}) => {
  if (!normalizedGroupsEnabled()) return null;

  const safeGroupIds = toIds(groupIds);
  const activityByGroup = new Map();
  if (!safeGroupIds.length || !mongoose.isValidObjectId(userId)) return activityByGroup;

  const conversations = await Conversation.find({
    legacyGroup: { $in: safeGroupIds },
    status: ACTIVE_STATUS,
  })
    .select('_id legacyGroup lastSequence')
    .lean()
    .maxTimeMS(maxTimeMs);
  if (!conversations.length) return activityByGroup;

  const conversationIds = conversations.map(conversation => conversation._id);
  const memberships = await ConversationMember.find({
    conversation: { $in: conversationIds },
    user: userId,
    status: ACTIVE_STATUS,
  })
    .select('conversation historyStartSequence')
    .lean()
    .maxTimeMS(maxTimeMs);
  const historyByConversation = new Map(memberships.map(item => [String(item.conversation), Math.max(0, Number(item.historyStartSequence) || 0)]));

  const cursors = await ReadCursor.find({
    conversation: { $in: conversationIds },
    user: userId,
    topicKey: ROOT_TOPIC_KEY,
  })
    .select('conversation readSequence')
    .lean()
    .maxTimeMS(maxTimeMs);
  const cursorByConversation = new Map(
    cursors.map(cursor => [String(cursor.conversation), Math.max(0, Number(cursor.readSequence) || 0)])
  );

  conversations.forEach(conversation => {
    const conversationId = String(conversation._id);
    const historyStartSequence = historyByConversation.get(conversationId);
    if (historyStartSequence === undefined) return;
    const lastSequence = Math.max(0, Number(conversation.lastSequence) || 0);
    const readSequence = Math.min(lastSequence, Math.max(historyStartSequence - 1, cursorByConversation.get(conversationId) || 0));
    activityByGroup.set(String(conversation.legacyGroup), { conversationId: conversation._id, historyStartSequence, unreadCount: lastSequence - readSequence });
  });

  return activityByGroup;
};

const markNormalizedGroupRead = async ({ groupId, userId, session = null } = {}) => {
  const actor = await getNormalizedGroupActor({ groupId, userId, session });
  if (!actor) return null;

  return ReadCursor.findOneAndUpdate(
    {
      conversation: actor.conversation._id,
      user: userId,
      topicKey: ROOT_TOPIC_KEY,
    },
    {
      $setOnInsert: {
        conversation: actor.conversation._id,
        user: userId,
        topicKey: ROOT_TOPIC_KEY,
      },
      $max: {
        deliveredSequence: actor.conversation.lastSequence,
        readSequence: actor.conversation.lastSequence,
      },
    },
    {
      returnDocument: 'after',
      upsert: true,
      setDefaultsOnInsert: true,
      session,
      maxTimeMS: maxTimeMs,
    }
  );
};

const runGroupMembershipTransaction = async work => {
  if (typeof work !== 'function') {
    throw new TypeError('Group membership transaction work is required');
  }
  if (!normalizedGroupsEnabled()) return work(null);
  return mongoose.connection.transaction(session => work(session), majorityTransactionOptions());
};

const groupUserReferenceFilter = userId => ({
  $or: [
    { members: userId },
    { admins: userId },
    { coAdmins: userId },
    { 'unreadCount.user': userId },
  ],
});

const legacyGroupUserRemoval = userId => ({
  $pull: {
    members: userId,
    admins: userId,
    coAdmins: userId,
    unreadCount: { user: userId },
  },
});

const removeUserFromSingleGroup = async ({ groupId, userId, session }) => {
  let group = await Group.findOneAndUpdate(
    { _id: groupId, ...groupUserReferenceFilter(userId) },
    legacyGroupUserRemoval(userId),
    { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
  ).select('members admins coAdmins');
  if (!group) return 'missing';

  if (group.members.length === 0) {
    await Group.deleteOne(
      { _id: group._id, members: { $size: 0 } },
      { session, maxTimeMS: maxTimeMs }
    );
    await archiveNormalizedGroupState({ groupId: group._id, session });
    return 'archived';
  }

  if (group.admins.length === 0) {
    const promotedAdminId = (group.coAdmins || []).find(coAdminId => (
      group.members.some(memberId => String(memberId) === String(coAdminId))
    )) || group.members[0];
    group = await Group.findOneAndUpdate(
      {
        _id: group._id,
        admins: { $size: 0 },
        members: promotedAdminId,
      },
      {
        $addToSet: { admins: promotedAdminId },
        $pull: { coAdmins: promotedAdminId },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    ).select('members admins coAdmins');
  }

  await reconcileNormalizedGroupState({ groupId, session });
  return 'updated';
};

const removeUserFromGroups = async ({ userId } = {}) => {
  if (!mongoose.isValidObjectId(userId)) {
    throw Object.assign(new Error('Invalid user'), { statusCode: 400 });
  }

  const userReferenceFilter = groupUserReferenceFilter(userId);
  const legacyRemoval = {
    ...legacyGroupUserRemoval(userId),
  };
  if (!normalizedGroupsEnabled()) {
    return Group.updateMany(
      userReferenceFilter,
      legacyRemoval,
      { maxTimeMS: maxTimeMs }
    );
  }

  const batchSize = Math.max(
    10,
    Math.min(500, Number(process.env.ACCOUNT_CLEANUP_CHUNK_SIZE) || 100)
  );
  let lastGroupId = null;
  let updatedGroups = 0;
  let archivedGroups = 0;

  while (true) {
    const filter = {
      ...userReferenceFilter,
      ...(lastGroupId ? { _id: { $gt: lastGroupId } } : {}),
    };
    const groupIds = await Group.find(filter)
      .select('_id')
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!groupIds.length) break;

    for (const item of groupIds) {
      await runGroupMembershipTransaction(async session => {
        const outcome = await removeUserFromSingleGroup({
          groupId: item._id,
          userId,
          session,
        });
        if (outcome !== 'missing') updatedGroups += 1;
        if (outcome === 'archived') archivedGroups += 1;
      });
    }

    lastGroupId = groupIds[groupIds.length - 1]._id;
    if (groupIds.length < batchSize) break;
  }

  return { updatedGroups, archivedGroups };
};

module.exports = {
  archiveNormalizedGroupState,
  buildGroupMembershipPlan,
  getNormalizedGroupActor,
  getNormalizedGroupActivity,
  legacyRoleFor,
  markNormalizedGroupRead,
  normalizedGroupsEnabled,
  permissionsForRole,
  reconcileNormalizedGroupState,
  removeUserFromGroups,
  removeUserFromSingleGroup,
  runGroupMembershipTransaction,
  toIds,
};
