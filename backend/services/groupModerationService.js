const mongoose = require('mongoose');
const ConversationAdminTemplate = require('../models/ConversationAdminTemplate');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const {
  getNormalizedGroupActor,
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  GROUP_PERMISSION_KEYS,
  GROUP_PERMISSION_TEMPLATES,
  normalizePermissionOverrides,
  resolveGroupPermissions,
} = require('../utils/groupPermissionTemplates');
const { recordGroupAction } = require('./groupActionRecorder');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const minModerationSeconds = Math.max(
  60,
  Number(process.env.CHAT_GROUP_MIN_MODERATION_SECONDS) || 60
);
const maxModerationSeconds = Math.max(
  minModerationSeconds,
  Number(process.env.CHAT_GROUP_MAX_MODERATION_SECONDS) || 365 * 24 * 60 * 60
);
const reasonMaxLength = 500;
const adminTemplateKeys = Object.freeze([
  'moderator',
  'content_admin',
  'call_admin',
  'community_admin',
]);

const featureEnabled = () => isChatPhase3FeatureEnabled('groupPermissions');

const featureError = () => Object.assign(
  new Error('Group permission controls are not enabled'),
  { statusCode: 404 }
);

const requireFeature = () => {
  if (!featureEnabled()) throw featureError();
};

const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);

const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);

const normalizeReason = value => String(value || '').trim().slice(0, reasonMaxLength);

const normalizeExpectedVersion = (value, label = 'moderation') => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, `A non-negative expected ${label} version is required`, 'INVALID_VERSION');
  }
  return parsed;
};

const resolveUntil = ({ durationSeconds, allowPermanent = true } = {}) => {
  if (durationSeconds === null && allowPermanent) return null;
  const seconds = Number(durationSeconds);
  if (
    !Number.isInteger(seconds)
    || seconds < minModerationSeconds
    || seconds > maxModerationSeconds
  ) {
    throw clientError(
      400,
      `Duration must be an integer from ${minModerationSeconds} to ${maxModerationSeconds} seconds`,
      'INVALID_DURATION'
    );
  }
  return new Date(Date.now() + (seconds * 1000));
};

const normalizeRestrictedActions = value => {
  const actions = [...new Set((Array.isArray(value) ? value : []).map(String))];
  if (!actions.length || actions.some(action => !GROUP_PERMISSION_KEYS.includes(action))) {
    throw clientError(400, 'At least one known restricted action is required', 'INVALID_RESTRICTION');
  }
  return actions;
};

const isRestrictionActive = (membership, now = new Date()) => (
  Array.isArray(membership?.restrictedActions)
  && membership.restrictedActions.length > 0
  && (!membership.restrictedUntil || new Date(membership.restrictedUntil) > now)
);

const isBanActive = (membership, now = new Date()) => (
  membership?.status === 'banned'
  && (!membership.banUntil || new Date(membership.banUntil) > now)
);

const assertMembershipPermission = ({
  membership,
  permission,
  now = new Date(),
} = {}) => {
  if (!featureEnabled()) return membership;
  if (!membership || membership.status !== 'active') {
    throw clientError(403, 'Not an active member of this group', 'NOT_ACTIVE_MEMBER');
  }
  if (!GROUP_PERMISSION_KEYS.includes(permission)) {
    throw clientError(500, 'Unknown server permission', 'UNKNOWN_PERMISSION');
  }
  if (isRestrictionActive(membership, now) && membership.restrictedActions.includes(permission)) {
    throw clientError(403, 'This group action is temporarily restricted', 'MEMBER_RESTRICTED');
  }
  if (membership.permissions?.[permission] !== true) {
    throw clientError(403, 'You do not have permission for this group action', 'PERMISSION_DENIED');
  }
  return membership;
};

const requireGroupPermission = async ({
  groupId,
  userId,
  permission,
  session = null,
} = {}) => {
  const actor = await getNormalizedGroupActor({ groupId, userId, session });
  if (!featureEnabled()) return actor;
  assertMembershipPermission({ membership: actor?.membership, permission });
  return actor;
};

const getTargetMembership = async ({ conversationId, targetUserId, session }) => {
  const target = await ConversationMember.findOne({
    conversation: conversationId,
    user: targetUserId,
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!target) throw clientError(404, 'Group member not found', 'MEMBER_NOT_FOUND');
  return target;
};

const assertCanModerateTarget = ({ actor, target, allowBanned = false }) => {
  if (idsEqual(actor.user, target.user)) {
    throw clientError(400, 'You cannot moderate your own membership', 'SELF_MODERATION');
  }
  if (target.role === 'owner') {
    throw clientError(409, 'Transfer ownership before moderating the owner', 'OWNER_PROTECTED');
  }
  if (!allowBanned && target.status !== 'active') {
    throw clientError(409, 'The target is not an active group member', 'TARGET_NOT_ACTIVE');
  }
  if (target.role === 'admin' && actor.role !== 'owner') {
    throw clientError(403, 'Only the owner can moderate an administrator', 'ADMIN_PROTECTED');
  }
};

const loadAdminGrant = async ({ conversationId, templateKey, session }) => {
  if (adminTemplateKeys.includes(templateKey)) {
    return {
      permissionTemplate: templateKey,
      permissions: resolveGroupPermissions({ template: templateKey }),
    };
  }

  const customTemplate = await ConversationAdminTemplate.findOne({
    conversation: conversationId,
    key: templateKey,
    status: 'active',
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!customTemplate) {
    throw clientError(400, 'Unknown administrator template', 'INVALID_ADMIN_TEMPLATE');
  }
  return {
    permissionTemplate: 'custom',
    permissions: normalizePermissionOverrides(customTemplate.permissions?.toObject?.()
      || customTemplate.permissions),
  };
};

const assignAdminTemplate = async ({
  groupId,
  actorUserId,
  targetUserId,
  templateKey,
  expectedPermissionVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedPermissionVersion, 'permission');

  return runGroupMembershipTransaction(async session => {
    const actor = await getNormalizedGroupActor({
      groupId,
      userId: actorUserId,
      roles: ['owner'],
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({ actor: actor.membership, target });

    const grant = await loadAdminGrant({
      conversationId: actor.conversation._id,
      templateKey: String(templateKey || '').trim().toLowerCase(),
      session,
    });
    const now = new Date();
    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'active',
        role: { $ne: 'owner' },
        permissionVersion: expectedVersion,
      },
      {
        $set: {
          role: 'admin',
          permissionTemplate: grant.permissionTemplate,
          permissions: grant.permissions,
          roleUpdatedAt: now,
          roleUpdatedBy: actorUserId,
        },
        $inc: { permissionVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Administrator permissions changed; refresh and retry', 'VERSION_CONFLICT');
    }

    const legacy = await Group.updateOne(
      {
        _id: groupId,
        members: targetUserId,
        $or: [{ owner: actorUserId }, { owner: null, createdBy: actorUserId }],
      },
      { $addToSet: { coAdmins: targetUserId } },
      { session, maxTimeMS: maxTimeMs }
    );
    if (legacy.matchedCount !== 1) {
      throw clientError(409, 'Legacy group ownership changed; refresh and retry', 'OWNER_CONFLICT');
    }

    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'admin_promoted',
      actorUserId,
      targetUserId,
      data: { templateKey: updated.permissionTemplate },
      serviceEventType: 'admin_promoted',
      session,
    });
    return updated;
  });
};

const demoteAdmin = async ({
  groupId,
  actorUserId,
  targetUserId,
  expectedPermissionVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedPermissionVersion, 'permission');

  return runGroupMembershipTransaction(async session => {
    const actor = await getNormalizedGroupActor({
      groupId,
      userId: actorUserId,
      roles: ['owner'],
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({ actor: actor.membership, target });
    if (target.role !== 'admin') {
      throw clientError(409, 'The target is not an administrator', 'TARGET_NOT_ADMIN');
    }

    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'active',
        role: 'admin',
        permissionVersion: expectedVersion,
      },
      {
        $set: {
          role: 'member',
          permissionTemplate: 'member',
          permissions: resolveGroupPermissions({ template: 'member' }),
          roleUpdatedAt: new Date(),
          roleUpdatedBy: actorUserId,
        },
        $inc: { permissionVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Administrator permissions changed; refresh and retry', 'VERSION_CONFLICT');
    }

    const legacy = await Group.updateOne(
      {
        _id: groupId,
        $or: [{ owner: actorUserId }, { owner: null, createdBy: actorUserId }],
      },
      {
        $pull: {
          admins: targetUserId,
          coAdmins: targetUserId,
        },
      },
      { session, maxTimeMS: maxTimeMs }
    );
    if (legacy.matchedCount !== 1) {
      throw clientError(409, 'Legacy administrator state changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'admin_demoted',
      actorUserId,
      targetUserId,
      serviceEventType: 'admin_demoted',
      session,
    });
    return updated;
  });
};

const restrictMember = async ({
  groupId,
  actorUserId,
  targetUserId,
  actions,
  durationSeconds,
  reason,
  expectedModerationVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedModerationVersion);
  const restrictedActions = normalizeRestrictedActions(actions);
  const restrictedUntil = resolveUntil({ durationSeconds, allowPermanent: true });

  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'restrictMembers',
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({ actor: actor.membership, target });

    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'active',
        moderationVersion: expectedVersion,
      },
      {
        $set: {
          restrictedActions,
          restrictedAt: new Date(),
          restrictedUntil,
          restrictedBy: actorUserId,
          restrictionReason: normalizeReason(reason),
        },
        $inc: { moderationVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Member moderation state changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'member_restricted',
      actorUserId,
      targetUserId,
      data: { restrictedActions, until: restrictedUntil },
      privateReason: reason,
      serviceEventType: 'member_restricted',
      serviceEventVisibility: 'admins',
      session,
    });
    return updated;
  });
};

const clearMemberRestriction = async ({
  groupId,
  actorUserId,
  targetUserId,
  expectedModerationVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedModerationVersion);

  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'restrictMembers',
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({ actor: actor.membership, target });
    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'active',
        moderationVersion: expectedVersion,
      },
      {
        $set: {
          restrictedActions: [],
          restrictedAt: null,
          restrictedUntil: null,
          restrictedBy: null,
          restrictionReason: '',
        },
        $inc: { moderationVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Member moderation state changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'restriction_cleared',
      actorUserId,
      targetUserId,
      serviceEventType: 'restriction_cleared',
      serviceEventVisibility: 'admins',
      session,
    });
    return updated;
  });
};

const banMember = async ({
  groupId,
  actorUserId,
  targetUserId,
  durationSeconds,
  reason,
  expectedModerationVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedModerationVersion);
  const banUntil = resolveUntil({ durationSeconds, allowPermanent: true });

  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'banMembers',
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({ actor: actor.membership, target });

    const legacy = await Group.updateOne(
      {
        _id: groupId,
        members: targetUserId,
      },
      {
        $pull: {
          members: targetUserId,
          admins: targetUserId,
          coAdmins: targetUserId,
          unreadCount: { user: targetUserId },
        },
      },
      { session, maxTimeMS: maxTimeMs }
    );
    if (legacy.modifiedCount !== 1) {
      throw clientError(409, 'Legacy membership changed; refresh and retry', 'MEMBERSHIP_CONFLICT');
    }

    await reconcileNormalizedGroupState({ groupId, session });
    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        moderationVersion: expectedVersion,
        status: 'removed',
      },
      {
        $set: {
          status: 'banned',
          role: 'member',
          permissionTemplate: 'member',
          permissions: resolveGroupPermissions({ template: 'member' }),
          leftAt: new Date(),
          bannedAt: new Date(),
          banUntil,
          bannedBy: actorUserId,
          banReason: normalizeReason(reason),
          restrictedActions: [],
          restrictedAt: null,
          restrictedUntil: null,
          restrictedBy: null,
          restrictionReason: '',
        },
        $inc: {
          moderationVersion: 1,
          permissionVersion: target.role === 'admin' ? 1 : 0,
        },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Member moderation state changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'member_banned',
      actorUserId,
      targetUserId,
      data: { until: banUntil },
      privateReason: reason,
      serviceEventType: 'member_banned',
      serviceEventVisibility: 'admins',
      session,
    });
    return updated;
  });
};

const unbanMember = async ({
  groupId,
  actorUserId,
  targetUserId,
  expectedModerationVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedModerationVersion);

  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'banMembers',
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    assertCanModerateTarget({
      actor: actor.membership,
      target,
      allowBanned: true,
    });
    if (target.status !== 'banned') {
      throw clientError(409, 'The target is not banned', 'TARGET_NOT_BANNED');
    }

    const updated = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'banned',
        moderationVersion: expectedVersion,
      },
      {
        $set: {
          status: 'removed',
          bannedAt: null,
          banUntil: null,
          bannedBy: null,
          banReason: '',
        },
        $inc: { moderationVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Member moderation state changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'member_unbanned',
      actorUserId,
      targetUserId,
      serviceEventType: 'member_unbanned',
      serviceEventVisibility: 'admins',
      session,
    });
    return updated;
  });
};

const assertGroupJoinAllowed = async ({ groupId, userId, session = null } = {}) => {
  if (!featureEnabled()) return null;

  const conversation = await mongoose.model('Conversation').findOne({
    legacyGroup: groupId,
  }).session(session).maxTimeMS(maxTimeMs);
  if (!conversation) {
    throw clientError(409, 'Normalized group state is not ready', 'NORMALIZED_STATE_MISSING');
  }
  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: userId,
  }).session(session).maxTimeMS(maxTimeMs);
  if (!membership || membership.status !== 'banned') return membership;
  if (isBanActive(membership)) {
    throw clientError(403, 'You are banned from this group', 'GROUP_BANNED');
  }

  await ConversationMember.updateOne(
    {
      _id: membership._id,
      status: 'banned',
      banUntil: { $lte: new Date() },
    },
    {
      $set: {
        status: 'removed',
        bannedAt: null,
        banUntil: null,
        bannedBy: null,
        banReason: '',
      },
      $inc: { moderationVersion: 1 },
    },
    { session, maxTimeMS: maxTimeMs }
  );
  return membership;
};

const assertMemberCanLeave = membership => {
  if (!featureEnabled()) return;
  if (membership?.role === 'owner') {
    throw clientError(
      409,
      'Transfer group ownership before leaving',
      'OWNERSHIP_TRANSFER_REQUIRED'
    );
  }
};

const assertCanRemoveMember = async ({
  groupId,
  actorUserId,
  targetUserId,
  session = null,
} = {}) => {
  if (!featureEnabled()) return null;
  const actor = await requireGroupPermission({
    groupId,
    userId: actorUserId,
    permission: 'removeMembers',
    session,
  });
  const target = await getTargetMembership({
    conversationId: actor.conversation._id,
    targetUserId,
    session,
  });
  assertCanModerateTarget({ actor: actor.membership, target });
  return { actor, target };
};

const transferGroupOwnership = async ({
  groupId,
  actorUserId,
  targetUserId,
  expectedOwnerPermissionVersion,
  expectedTargetPermissionVersion,
} = {}) => {
  requireFeature();
  const ownerVersion = normalizeExpectedVersion(
    expectedOwnerPermissionVersion,
    'owner permission'
  );
  const targetVersion = normalizeExpectedVersion(
    expectedTargetPermissionVersion,
    'target permission'
  );
  if (idsEqual(actorUserId, targetUserId)) {
    throw clientError(400, 'The target is already the owner', 'OWNER_UNCHANGED');
  }

  return runGroupMembershipTransaction(async session => {
    const actor = await getNormalizedGroupActor({
      groupId,
      userId: actorUserId,
      roles: ['owner'],
      session,
    });
    const target = await getTargetMembership({
      conversationId: actor.conversation._id,
      targetUserId,
      session,
    });
    if (target.status !== 'active') {
      throw clientError(409, 'Ownership can transfer only to an active member', 'TARGET_NOT_ACTIVE');
    }
    if (isRestrictionActive(target)) {
      throw clientError(
        409,
        'Clear the target member restrictions before transferring ownership',
        'TARGET_RESTRICTED'
      );
    }

    const legacy = await Group.findOneAndUpdate(
      {
        _id: groupId,
        members: targetUserId,
        $or: [{ owner: actorUserId }, { owner: null, createdBy: actorUserId }],
      },
      {
        $set: { owner: targetUserId },
        $addToSet: { admins: { $each: [actorUserId, targetUserId] } },
        $pull: { coAdmins: targetUserId },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!legacy) {
      throw clientError(409, 'Legacy ownership changed; refresh and retry', 'OWNER_CONFLICT');
    }

    const conversationUpdate = await mongoose.model('Conversation').updateOne(
      {
        _id: actor.conversation._id,
        owner: actorUserId,
      },
      { $set: { owner: targetUserId } },
      { session, maxTimeMS: maxTimeMs }
    );
    if (conversationUpdate.modifiedCount !== 1) {
      throw clientError(409, 'Normalized ownership changed; refresh and retry', 'OWNER_CONFLICT');
    }

    const previousOwner = await ConversationMember.findOneAndUpdate(
      {
        _id: actor.membership._id,
        role: 'owner',
        permissionVersion: ownerVersion,
      },
      {
        $set: {
          role: 'admin',
          permissionTemplate: 'community_admin',
          permissions: resolveGroupPermissions({ template: 'community_admin' }),
          roleUpdatedAt: new Date(),
          roleUpdatedBy: actorUserId,
        },
        $inc: { permissionVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    const nextOwner = await ConversationMember.findOneAndUpdate(
      {
        _id: target._id,
        status: 'active',
        role: { $ne: 'owner' },
        permissionVersion: targetVersion,
      },
      {
        $set: {
          role: 'owner',
          permissionTemplate: 'owner',
          permissions: resolveGroupPermissions({ template: 'owner' }),
          roleUpdatedAt: new Date(),
          roleUpdatedBy: actorUserId,
        },
        $inc: { permissionVersion: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!previousOwner || !nextOwner) {
      throw clientError(409, 'Membership roles changed; refresh and retry', 'VERSION_CONFLICT');
    }

    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'ownership_transferred',
      actorUserId,
      targetUserId,
      serviceEventType: 'ownership_transferred',
      session,
    });
    return { group: legacy, previousOwner, owner: nextOwner };
  });
};

const listPermissionTemplates = async ({ groupId, userId } = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId,
    permission: 'manageMembers',
  });
  const custom = await ConversationAdminTemplate.find({
    conversation: actor.conversation._id,
    status: 'active',
  })
    .select('key name description permissions version updatedAt')
    .sort({ updatedAt: -1, _id: -1 })
    .lean()
    .maxTimeMS(maxTimeMs);

  return {
    builtIn: adminTemplateKeys.map(key => ({
      key,
      permissions: { ...GROUP_PERMISSION_TEMPLATES[key] },
    })),
    custom,
  };
};

const createCustomAdminTemplate = async ({
  groupId,
  actorUserId,
  key,
  name,
  description,
  permissions,
} = {}) => {
  requireFeature();
  return runGroupMembershipTransaction(async session => {
    const actor = await getNormalizedGroupActor({
      groupId,
      userId: actorUserId,
      roles: ['owner'],
      session,
    });
    const normalizedKey = String(key || '').trim().toLowerCase();
    if (adminTemplateKeys.includes(normalizedKey) || ['member', 'owner', 'custom'].includes(normalizedKey)) {
      throw clientError(409, 'That template key is reserved', 'RESERVED_TEMPLATE');
    }

    const template = await ConversationAdminTemplate.findOneAndUpdate(
      {
        conversation: actor.conversation._id,
        key: normalizedKey,
      },
      {
        $setOnInsert: {
          conversation: actor.conversation._id,
          key: normalizedKey,
          createdBy: actorUserId,
        },
        $set: {
          name: String(name || '').trim(),
          description: String(description || '').trim(),
          permissions: normalizePermissionOverrides(permissions),
          updatedBy: actorUserId,
          status: 'active',
          deletedAt: null,
        },
        $inc: { version: 1 },
      },
      {
        returnDocument: 'after',
        upsert: true,
        session,
        setDefaultsOnInsert: true,
        runValidators: true,
        maxTimeMS: maxTimeMs,
      }
    );
    return template;
  });
};

const deleteCustomAdminTemplate = async ({
  groupId,
  actorUserId,
  key,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion, 'template');

  return runGroupMembershipTransaction(async session => {
    const actor = await getNormalizedGroupActor({
      groupId,
      userId: actorUserId,
      roles: ['owner'],
      session,
    });
    const normalizedKey = String(key || '').trim().toLowerCase();
    if (adminTemplateKeys.includes(normalizedKey) || ['member', 'owner', 'custom'].includes(normalizedKey)) {
      throw clientError(400, 'Built-in templates cannot be deleted', 'BUILT_IN_TEMPLATE');
    }

    const template = await ConversationAdminTemplate.findOneAndUpdate(
      {
        conversation: actor.conversation._id,
        key: normalizedKey,
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'deleted',
          deletedAt: new Date(),
          updatedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!template) {
      throw clientError(409, 'Template changed or was already deleted', 'VERSION_CONFLICT');
    }
    return template;
  });
};

const assertUserOwnsNoGroups = async ({ userId } = {}) => {
  if (!featureEnabled()) return;
  const ownedGroup = await Group.exists({
    members: userId,
    $or: [
      { owner: userId },
      { owner: null, createdBy: userId },
    ],
  }).maxTimeMS(maxTimeMs);
  if (ownedGroup) {
    throw clientError(
      409,
      'Transfer ownership of every group before deleting this account',
      'OWNED_GROUPS_REMAIN'
    );
  }
};

module.exports = {
  assertCanRemoveMember,
  assertGroupJoinAllowed,
  assertMemberCanLeave,
  assertMembershipPermission,
  assertUserOwnsNoGroups,
  assignAdminTemplate,
  banMember,
  clearMemberRestriction,
  createCustomAdminTemplate,
  deleteCustomAdminTemplate,
  demoteAdmin,
  featureEnabled,
  isBanActive,
  isRestrictionActive,
  listPermissionTemplates,
  normalizeExpectedVersion,
  normalizeRestrictedActions,
  requireGroupPermission,
  resolveUntil,
  restrictMember,
  transferGroupOwnership,
  unbanMember,
};
