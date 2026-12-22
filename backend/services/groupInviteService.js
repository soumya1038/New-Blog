const crypto = require('crypto');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const Group = require('../models/Group');
const GroupJoinRequest = require('../models/GroupJoinRequest');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const {
  assertGroupJoinAllowed,
  requireGroupPermission,
} = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxGroupMembers = Math.max(2, Number(process.env.GROUP_MAX_MEMBERS) || 100);
const minInviteLifetimeSeconds = Math.max(
  300,
  Number(process.env.CHAT_GROUP_INVITE_MIN_LIFETIME_SECONDS) || 300
);
const maxInviteLifetimeSeconds = Math.max(
  minInviteLifetimeSeconds,
  Number(process.env.CHAT_GROUP_INVITE_MAX_LIFETIME_SECONDS) || 365 * 24 * 60 * 60
);
const maxInviteUses = Math.max(
  1,
  Number(process.env.CHAT_GROUP_INVITE_MAX_USES) || 1_000_000
);
const joinRequestLifetimeSeconds = Math.max(
  minInviteLifetimeSeconds,
  Math.min(
    maxInviteLifetimeSeconds,
    Number(process.env.CHAT_GROUP_JOIN_REQUEST_LIFETIME_SECONDS) || 30 * 24 * 60 * 60
  )
);
const inviteTokenPattern = /^lkh_[A-Za-z0-9_-]{43}$/;
const decisionReasonMaxLength = 500;

const featureEnabled = () => isChatPhase3FeatureEnabled('groupInvites');
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Group invite controls are not enabled', 'FEATURE_DISABLED');
  }
};
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const hasId = (values, id) => (
  Array.isArray(values) && values.some(value => idsEqual(value, id))
);
const normalizeText = (value, maxLength) => String(value || '').trim().slice(0, maxLength);
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeLimit = value => {
  const parsed = Number.parseInt(value, 10);
  return Math.min(100, Number.isInteger(parsed) && parsed > 0 ? parsed : 50);
};
const normalizeStatus = value => {
  const status = String(value || 'pending').trim().toLowerCase();
  if (!['pending', 'approved', 'declined', 'cancelled', 'expired'].includes(status)) {
    throw clientError(400, 'Invalid join-request status', 'INVALID_STATUS');
  }
  return status;
};
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const normalizeToken = value => {
  const token = String(value || '').trim();
  if (!inviteTokenPattern.test(token)) {
    throw clientError(404, 'Invalid or unavailable invite link', 'INVITE_UNAVAILABLE');
  }
  return token;
};
const createToken = () => `lkh_${crypto.randomBytes(32).toString('base64url')}`;
const inviteAvailabilityQuery = (now = new Date()) => ({
  status: 'active',
  $and: [
    { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
    {
      $or: [
        { maxUses: null },
        { $expr: { $lt: ['$useCount', '$maxUses'] } },
      ],
    },
  ],
});
const inviteIsAvailable = (invite, now = new Date()) => (
  invite?.status === 'active'
  && (!invite.expiresAt || new Date(invite.expiresAt) > now)
  && (!invite.maxUses || Number(invite.useCount) < Number(invite.maxUses))
);
const resolveExpiry = value => {
  if (value === null || value === undefined || value === '') return null;
  const seconds = Number(value);
  if (
    !Number.isInteger(seconds)
    || seconds < minInviteLifetimeSeconds
    || seconds > maxInviteLifetimeSeconds
  ) {
    throw clientError(
      400,
      `Invite lifetime must be ${minInviteLifetimeSeconds}-${maxInviteLifetimeSeconds} seconds`,
      'INVALID_INVITE_LIFETIME'
    );
  }
  return new Date(Date.now() + (seconds * 1000));
};
const resolveMaxUses = value => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxInviteUses) {
    throw clientError(400, `Invite use cap must be 1-${maxInviteUses}`, 'INVALID_INVITE_CAP');
  }
  return parsed;
};
const requestExpiryFor = (invite, now = new Date()) => {
  const requestExpiry = new Date(now.getTime() + (joinRequestLifetimeSeconds * 1000));
  return invite.expiresAt && new Date(invite.expiresAt) < requestExpiry
    ? new Date(invite.expiresAt)
    : requestExpiry;
};
const serializeInvite = (invite, extra = {}) => ({
  id: invite._id,
  fingerprint: invite.fingerprint,
  name: invite.name,
  createdBy: invite.createdBy,
  approvalRequired: invite.approvalRequired,
  expiresAt: invite.expiresAt,
  maxUses: invite.maxUses,
  useCount: invite.useCount,
  status: invite.status,
  revokedAt: invite.revokedAt,
  revokedBy: invite.revokedBy,
  lastUsedAt: invite.lastUsedAt,
  version: invite.version,
  createdAt: invite.createdAt,
  ...extra,
});
const serializeRequest = request => ({
  id: request._id,
  conversation: request.conversation,
  inviteLink: request.inviteLink,
  user: request.user,
  status: request.status,
  message: request.message,
  requestedAt: request.requestedAt,
  requestExpiresAt: request.requestExpiresAt,
  decidedAt: request.decidedAt,
  decidedBy: request.decidedBy,
  decisionReason: request.decisionReason,
  version: request.version,
});

const loadInviteByToken = async ({ token, session = null } = {}) => (
  ConversationInviteLink.findOne({ tokenHash: tokenHash(normalizeToken(token)) })
    .select('+tokenHash')
    .session(session)
    .maxTimeMS(maxTimeMs)
);

const loadGroupForConversation = async ({ conversation, session = null } = {}) => {
  if (!conversation || conversation.type !== 'group' || !conversation.legacyGroup) {
    throw clientError(404, 'Invalid or unavailable invite link', 'INVITE_UNAVAILABLE');
  }
  const group = await Group.findById(conversation.legacyGroup)
    .select('name description icon members admins coAdmins owner createdBy')
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!group) {
    throw clientError(404, 'Invalid or unavailable invite link', 'INVITE_UNAVAILABLE');
  }
  return group;
};

const createInviteLink = async ({
  groupId,
  actorUserId,
  name,
  approvalRequired = false,
  expiresInSeconds,
  maxUses,
} = {}) => {
  requireFeature();
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'manageInvites',
      session,
    });
    const token = createToken();
    const [invite] = await ConversationInviteLink.create([{
      conversation: actor.conversation._id,
      tokenHash: tokenHash(token),
      fingerprint: token.slice(-8),
      name: normalizeText(name, 80),
      createdBy: actorUserId,
      approvalRequired: approvalRequired === true,
      expiresAt: resolveExpiry(expiresInSeconds),
      maxUses: resolveMaxUses(maxUses),
    }], { session });
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'invite_created',
      actorUserId,
      data: {
        inviteFingerprint: invite.fingerprint,
        approvalRequired: invite.approvalRequired,
      },
      session,
    });
    return {
      invite: serializeInvite(invite),
      token,
    };
  });
};

const listInviteLinks = async ({ groupId, actorUserId, includeRevoked = false } = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId: actorUserId,
    permission: 'manageInvites',
  });
  const query = { conversation: actor.conversation._id };
  if (!includeRevoked) query.status = 'active';
  const invites = await ConversationInviteLink.find(query)
    .select('-tokenHash')
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .lean()
    .maxTimeMS(maxTimeMs);
  const pendingCounts = invites.length
    ? await GroupJoinRequest.aggregate([
      {
        $match: {
          inviteLink: { $in: invites.map(invite => invite._id) },
          status: 'pending',
          requestExpiresAt: { $gt: new Date() },
        },
      },
      { $group: { _id: '$inviteLink', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: maxTimeMs })
    : [];
  const pendingByInvite = new Map(
    pendingCounts.map(item => [String(item._id), item.count])
  );
  return invites.map(invite => serializeInvite(invite, {
    available: inviteIsAvailable(invite),
    pendingRequestCount: pendingByInvite.get(String(invite._id)) || 0,
  }));
};

const revokeInviteLink = async ({
  groupId,
  actorUserId,
  inviteLinkId,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'manageInvites',
      session,
    });
    const existing = await ConversationInviteLink.findOne({
      _id: inviteLinkId,
      conversation: actor.conversation._id,
    })
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (!existing) throw clientError(404, 'Invite link not found', 'INVITE_NOT_FOUND');
    if (existing.status === 'revoked') return existing;

    const now = new Date();
    const invite = await ConversationInviteLink.findOneAndUpdate(
      {
        _id: existing._id,
        conversation: actor.conversation._id,
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revokedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!invite) {
      throw clientError(409, 'Invite link changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await GroupJoinRequest.updateMany(
      { inviteLink: invite._id, status: 'pending' },
      {
        $set: {
          status: 'expired',
          decidedAt: now,
          decidedBy: actorUserId,
          decisionReason: 'Invite link revoked',
        },
        $inc: { version: 1 },
      },
      { session, maxTimeMS: maxTimeMs }
    );
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'invite_revoked',
      actorUserId,
      data: { inviteFingerprint: invite.fingerprint },
      serviceEventType: 'invite_revoked',
      serviceEventVisibility: 'admins',
      session,
    });
    return invite;
  });
};

const previewInviteLink = async ({ token, userId } = {}) => {
  requireFeature();
  const invite = await loadInviteByToken({ token });
  if (!invite || !inviteIsAvailable(invite)) {
    throw clientError(404, 'Invalid or unavailable invite link', 'INVITE_UNAVAILABLE');
  }
  const conversation = await Conversation.findOne({
    _id: invite.conversation,
    status: 'active',
    type: 'group',
  })
    .select('_id type legacyGroup title description')
    .lean()
    .maxTimeMS(maxTimeMs);
  const group = await loadGroupForConversation({ conversation });
  return {
    group: {
      id: group._id,
      name: group.name,
      description: group.description,
      icon: group.icon,
      memberCount: group.members.length,
      alreadyMember: hasId(group.members, userId),
    },
    invite: {
      fingerprint: invite.fingerprint,
      name: invite.name,
      approvalRequired: invite.approvalRequired,
      expiresAt: invite.expiresAt,
      maxUses: invite.maxUses,
      useCount: invite.useCount,
    },
  };
};

const consumeInviteUse = async ({ invite, session, now }) => {
  const consumed = await ConversationInviteLink.findOneAndUpdate(
    {
      _id: invite._id,
      ...inviteAvailabilityQuery(now),
    },
    {
      $inc: { useCount: 1, version: 1 },
      $set: { lastUsedAt: now },
    },
    { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
  );
  if (!consumed) {
    throw clientError(409, 'Invite link is expired, revoked, or exhausted', 'INVITE_UNAVAILABLE');
  }
  return consumed;
};

const joinViaInviteLink = async ({ token, userId, message } = {}) => {
  requireFeature();
  const normalizedToken = normalizeToken(token);
  try {
    return await runGroupMembershipTransaction(async session => {
      const now = new Date();
      const invite = await loadInviteByToken({ token: normalizedToken, session });
      if (!invite || !inviteIsAvailable(invite, now)) {
        throw clientError(404, 'Invalid or unavailable invite link', 'INVITE_UNAVAILABLE');
      }
      const conversation = await Conversation.findOne({
        _id: invite.conversation,
        status: 'active',
        type: 'group',
      })
        .session(session)
        .maxTimeMS(maxTimeMs);
      const group = await loadGroupForConversation({ conversation, session });
      if (hasId(group.members, userId)) {
        return { outcome: 'already_member', groupId: group._id };
      }
      if (group.members.length >= maxGroupMembers) {
        throw clientError(409, 'This group has reached its member limit', 'GROUP_FULL');
      }
      await assertGroupJoinAllowed({ groupId: group._id, userId, session });

      if (invite.approvalRequired) {
        await GroupJoinRequest.updateMany(
          {
            conversation: conversation._id,
            user: userId,
            status: 'pending',
            requestExpiresAt: { $lte: now },
          },
          {
            $set: { status: 'expired', decidedAt: now },
            $inc: { version: 1 },
          },
          { session, maxTimeMS: maxTimeMs }
        );
        const existing = await GroupJoinRequest.findOne({
          conversation: conversation._id,
          user: userId,
          status: 'pending',
        })
          .session(session)
          .maxTimeMS(maxTimeMs);
        if (existing) {
          return { outcome: 'pending', request: serializeRequest(existing), idempotent: true };
        }
        const [request] = await GroupJoinRequest.create([{
          conversation: conversation._id,
          inviteLink: invite._id,
          user: userId,
          message: normalizeText(message, 500),
          requestExpiresAt: requestExpiryFor(invite, now),
        }], { session });
        return { outcome: 'pending', request: serializeRequest(request), idempotent: false };
      }

      await consumeInviteUse({ invite, session, now });
      const updatedGroup = await Group.findOneAndUpdate(
        {
          _id: group._id,
          members: { $ne: userId },
          $expr: { $lt: [{ $size: '$members' }, maxGroupMembers] },
        },
        { $addToSet: { members: userId } },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!updatedGroup) {
        throw clientError(409, 'Group membership changed; refresh and retry', 'MEMBERSHIP_CONFLICT');
      }
      await reconcileNormalizedGroupState({ groupId: group._id, session });
      await recordGroupAction({
        conversationId: conversation._id,
        groupId: group._id,
        type: 'member_added',
        actorUserId: userId,
        targetUserId: userId,
        serviceEventType: 'member_joined',
        session,
      });
      return { outcome: 'joined', groupId: group._id };
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const invite = await loadInviteByToken({ token: normalizedToken });
    const existing = invite && await GroupJoinRequest.findOne({
      conversation: invite.conversation,
      user: userId,
      status: 'pending',
    }).maxTimeMS(maxTimeMs);
    if (!existing) throw error;
    return { outcome: 'pending', request: serializeRequest(existing), idempotent: true };
  }
};

const listJoinRequests = async ({
  groupId,
  actorUserId,
  status,
  limit,
} = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId: actorUserId,
    permission: 'addMembers',
  });
  const now = new Date();
  await GroupJoinRequest.updateMany(
    {
      conversation: actor.conversation._id,
      status: 'pending',
      requestExpiresAt: { $lte: now },
    },
    {
      $set: { status: 'expired', decidedAt: now },
      $inc: { version: 1 },
    },
    { maxTimeMS: maxTimeMs }
  );
  return GroupJoinRequest.find({
    conversation: actor.conversation._id,
    status: normalizeStatus(status),
  })
    .populate('user', 'username name fullName profileImage')
    .populate('inviteLink', 'fingerprint name createdBy')
    .sort({ requestedAt: 1, _id: 1 })
    .limit(normalizeLimit(limit))
    .lean()
    .maxTimeMS(maxTimeMs);
};

const decideJoinRequest = async ({
  groupId,
  actorUserId,
  requestId,
  decision,
  reason,
  expectedVersion,
} = {}) => {
  requireFeature();
  const normalizedDecision = String(decision || '').trim().toLowerCase();
  if (!['approved', 'declined'].includes(normalizedDecision)) {
    throw clientError(400, 'Decision must be approved or declined', 'INVALID_DECISION');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'addMembers',
      session,
    });
    const request = await GroupJoinRequest.findOne({
      _id: requestId,
      conversation: actor.conversation._id,
    })
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (!request) throw clientError(404, 'Join request not found', 'REQUEST_NOT_FOUND');
    if (request.status !== 'pending') {
      if (request.status === normalizedDecision) {
        return { request, idempotent: true };
      }
      throw clientError(409, 'Join request was already decided', 'REQUEST_ALREADY_DECIDED');
    }
    if (request.version !== version) {
      throw clientError(409, 'Join request changed; refresh and retry', 'VERSION_CONFLICT');
    }

    const now = new Date();
    if (request.requestExpiresAt <= now) {
      request.status = 'expired';
      request.decidedAt = now;
      request.version += 1;
      await request.save({ session });
      return { request, expired: true };
    }

    if (normalizedDecision === 'declined') {
      const declined = await GroupJoinRequest.findOneAndUpdate(
        { _id: request._id, status: 'pending', version },
        {
          $set: {
            status: 'declined',
            decidedAt: now,
            decidedBy: actorUserId,
            decisionReason: normalizeText(reason, decisionReasonMaxLength),
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!declined) {
        throw clientError(409, 'Join request changed; refresh and retry', 'VERSION_CONFLICT');
      }
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'join_request_declined',
        actorUserId,
        targetUserId: request.user,
        privateReason: reason,
        session,
      });
      return { request: declined, idempotent: false };
    }

    const group = await Group.findById(groupId)
      .select('members')
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (!group) throw clientError(404, 'Group not found', 'GROUP_NOT_FOUND');
    const alreadyMember = hasId(group.members, request.user);
    if (!alreadyMember) {
      if (group.members.length >= maxGroupMembers) {
        throw clientError(409, 'This group has reached its member limit', 'GROUP_FULL');
      }
      await assertGroupJoinAllowed({ groupId, userId: request.user, session });
      const invite = await ConversationInviteLink.findById(request.inviteLink)
        .session(session)
        .maxTimeMS(maxTimeMs);
      if (!invite || !inviteIsAvailable(invite, now)) {
        throw clientError(409, 'Invite link is expired, revoked, or exhausted', 'INVITE_UNAVAILABLE');
      }
      await consumeInviteUse({ invite, session, now });
      const memberUpdate = await Group.updateOne(
        {
          _id: groupId,
          members: { $ne: request.user },
          $expr: { $lt: [{ $size: '$members' }, maxGroupMembers] },
        },
        { $addToSet: { members: request.user } },
        { session, maxTimeMS: maxTimeMs }
      );
      if (memberUpdate.modifiedCount !== 1) {
        throw clientError(409, 'Group membership changed; refresh and retry', 'MEMBERSHIP_CONFLICT');
      }
      await reconcileNormalizedGroupState({ groupId, session });
    }

    const approved = await GroupJoinRequest.findOneAndUpdate(
      { _id: request._id, status: 'pending', version },
      {
        $set: {
          status: 'approved',
          decidedAt: now,
          decidedBy: actorUserId,
          decisionReason: normalizeText(reason, decisionReasonMaxLength),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!approved) {
      throw clientError(409, 'Join request changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'join_request_approved',
      actorUserId,
      targetUserId: request.user,
      privateReason: reason,
      serviceEventType: alreadyMember ? null : 'member_joined',
      session,
    });
    return { request: approved, idempotent: alreadyMember };
  });
};

const cancelJoinRequest = async ({ requestId, userId, expectedVersion } = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  const existing = await GroupJoinRequest.findOne({ _id: requestId, user: userId })
    .maxTimeMS(maxTimeMs);
  if (!existing) throw clientError(404, 'Join request not found', 'REQUEST_NOT_FOUND');
  if (existing.status === 'cancelled') return existing;
  if (existing.status !== 'pending') {
    throw clientError(409, 'Join request can no longer be cancelled', 'REQUEST_ALREADY_DECIDED');
  }
  const now = new Date();
  const status = existing.requestExpiresAt <= now ? 'expired' : 'cancelled';
  const request = await GroupJoinRequest.findOneAndUpdate(
    { _id: existing._id, user: userId, status: 'pending', version },
    {
      $set: { status, decidedAt: now },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', maxTimeMS: maxTimeMs }
  );
  if (!request) {
    throw clientError(409, 'Join request changed; refresh and retry', 'VERSION_CONFLICT');
  }
  return request;
};

module.exports = {
  cancelJoinRequest,
  createInviteLink,
  decideJoinRequest,
  featureEnabled,
  inviteIsAvailable,
  joinViaInviteLink,
  listInviteLinks,
  listJoinRequests,
  normalizeExpectedVersion,
  normalizeToken,
  previewInviteLink,
  revokeInviteLink,
  serializeInvite,
  serializeRequest,
};
