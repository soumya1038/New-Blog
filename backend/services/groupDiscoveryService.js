const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const Group = require('../models/Group');
const {
  getNormalizedGroupActor,
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { assertGroupJoinAllowed } = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxGroupMembers = Math.max(2, Number(process.env.GROUP_MAX_MEMBERS) || 100);
const redirectLifetimeSeconds = Math.max(
  24 * 60 * 60,
  Math.min(
    90 * 24 * 60 * 60,
    Number(process.env.CHAT_GROUP_USERNAME_REDIRECT_SECONDS) || 30 * 24 * 60 * 60
  )
);
const reservedUsernames = new Set([
  'admin',
  'api',
  'help',
  'lekhon',
  'moderator',
  'official',
  'policies',
  'privacy',
  'root',
  'security',
  'staff',
  'support',
  'system',
  'terms',
  'telegram',
  'www',
]);
const skeletonMap = Object.freeze({
  0: 'o',
  1: 'i',
  3: 'e',
  5: 's',
  7: 't',
  l: 'i',
});

const featureEnabled = () => isChatPhase3FeatureEnabled('groupDiscovery');
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Public group discovery is not enabled', 'FEATURE_DISABLED');
  }
};
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const hasId = (values, id) => (
  Array.isArray(values) && values.some(value => idsEqual(value, id))
);
const escapeRegex = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, 'A non-negative expected discovery version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const usernameSkeleton = username => (
  String(username || '')
    .split('')
    .map(character => skeletonMap[character] || character)
    .join('')
    .replace(/_/g, '')
);
const normalizePublicUsername = (value, { allowReserved = false } = {}) => {
  const username = String(value || '').trim().toLowerCase();
  if (
    username.length < 5
    || username.length > 32
    || !/^[a-z][a-z0-9_]*[a-z0-9]$/.test(username)
    || username.includes('__')
  ) {
    throw clientError(
      400,
      'Username must be 5-32 ASCII letters, numbers or single underscores and start with a letter',
      'INVALID_PUBLIC_USERNAME'
    );
  }
  const skeleton = usernameSkeleton(username);
  if (!allowReserved && (reservedUsernames.has(username) || reservedUsernames.has(skeleton))) {
    throw clientError(409, 'That public username is reserved', 'USERNAME_RESERVED');
  }
  return { username, skeleton };
};
const normalizeVisibility = value => {
  const visibility = String(value || '').trim().toLowerCase();
  if (!['private', 'public'].includes(visibility)) {
    throw clientError(400, 'Visibility must be private or public', 'INVALID_VISIBILITY');
  }
  return visibility;
};
const normalizeHistoryVisibility = value => {
  const historyVisibility = String(value || '').trim().toLowerCase();
  if (!['all', 'new_members'].includes(historyVisibility)) {
    throw clientError(
      400,
      'History visibility must be all or new_members',
      'INVALID_HISTORY_VISIBILITY'
    );
  }
  return historyVisibility;
};
const requireOwner = async ({ groupId, userId, session = null } = {}) => {
  const actor = await getNormalizedGroupActor({
    groupId,
    userId,
    roles: ['owner'],
    session,
  });
  if (!actor) {
    throw clientError(409, 'Normalized group ownership is not ready', 'NORMALIZED_STATE_MISSING');
  }
  return actor;
};
const serializeSettings = conversation => ({
  visibility: conversation.visibility,
  username: conversation.publicUsername,
  historyVisibility: conversation.historyVisibility,
  contentProtectionEnabled: conversation.contentProtectionEnabled === true,
  version: conversation.discoveryVersion,
  updatedAt: conversation.discoveryUpdatedAt,
  updatedBy: conversation.discoveryUpdatedBy,
});

const updateDiscoverySettings = async ({
  groupId,
  actorUserId,
  visibility,
  username,
  historyVisibility,
  contentProtectionEnabled,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  try {
    return await runGroupMembershipTransaction(async session => {
      const actor = await requireOwner({ groupId, userId: actorUserId, session });
      const group = await Group.findById(groupId)
        .select(
          'owner visibility publicUsername historyVisibility contentProtectionEnabled discoveryVersion'
        )
        .session(session)
        .maxTimeMS(maxTimeMs);
      if (!group) throw clientError(404, 'Group not found', 'GROUP_NOT_FOUND');
      if (!idsEqual(group.owner || actor.conversation.owner, actorUserId)) {
        throw clientError(403, 'Only the group owner can change discovery', 'OWNER_REQUIRED');
      }
      if (
        Number(group.discoveryVersion || 0) !== version
        || Number(actor.conversation.discoveryVersion || 0) !== version
      ) {
        throw clientError(409, 'Discovery settings changed; refresh and retry', 'VERSION_CONFLICT');
      }

      const desiredVisibility = visibility === undefined
        ? actor.conversation.visibility
        : normalizeVisibility(visibility);
      const desiredHistory = historyVisibility === undefined
        ? actor.conversation.historyVisibility
        : normalizeHistoryVisibility(historyVisibility);
      const desiredProtection = contentProtectionEnabled === undefined
        ? actor.conversation.contentProtectionEnabled === true
        : contentProtectionEnabled === true;
      const requestedUsername = username === undefined
        ? actor.conversation.publicUsername
        : String(username || '').trim();
      const desiredIdentity = desiredVisibility === 'public'
        ? normalizePublicUsername(requestedUsername)
        : null;
      if (desiredVisibility === 'private' && username !== undefined && requestedUsername) {
        throw clientError(
          400,
          'A private group cannot publish a username',
          'PRIVATE_USERNAME_NOT_ALLOWED'
        );
      }

      const now = new Date();
      const currentIdentity = await ConversationPublicIdentity.findOne({
        conversation: actor.conversation._id,
        status: 'active',
      })
        .session(session)
        .maxTimeMS(maxTimeMs);
      if (
        actor.conversation.publicUsername
        && (
          !currentIdentity
          || currentIdentity.username !== actor.conversation.publicUsername
        )
      ) {
        throw clientError(
          409,
          'Public identity migration is required before this change',
          'PUBLIC_IDENTITY_DIVERGENCE'
        );
      }

      const identityChanged = (
        currentIdentity?.username || null
      ) !== (
        desiredIdentity?.username || null
      );
      if (currentIdentity && identityChanged) {
        const redirected = await ConversationPublicIdentity.updateOne(
          {
            _id: currentIdentity._id,
            status: 'active',
            version: currentIdentity.version,
          },
          {
            $set: {
              status: 'redirect',
              expiresAt: new Date(now.getTime() + (redirectLifetimeSeconds * 1000)),
            },
            $inc: { version: 1 },
          },
          { session, maxTimeMS: maxTimeMs }
        );
        if (redirected.modifiedCount !== 1) {
          throw clientError(409, 'Public username changed; refresh and retry', 'VERSION_CONFLICT');
        }
      }

      if (desiredIdentity && identityChanged) {
        await ConversationPublicIdentity.deleteMany({
          status: 'redirect',
          expiresAt: { $lte: now },
          $or: [
            { username: desiredIdentity.username },
            { skeleton: desiredIdentity.skeleton },
          ],
        }).session(session);
        await ConversationPublicIdentity.create([{
          conversation: actor.conversation._id,
          username: desiredIdentity.username,
          skeleton: desiredIdentity.skeleton,
          claimedBy: actorUserId,
        }], { session });
      }

      const projection = {
        visibility: desiredVisibility,
        publicUsername: desiredIdentity?.username || null,
        historyVisibility: desiredHistory,
        contentProtectionEnabled: desiredProtection,
        discoveryUpdatedAt: now,
        discoveryUpdatedBy: actorUserId,
      };
      const updatedConversation = await Conversation.findOneAndUpdate(
        {
          _id: actor.conversation._id,
          owner: actorUserId,
          discoveryVersion: version,
        },
        {
          $set: {
            ...projection,
            publicUsernameSkeleton: desiredIdentity?.skeleton || null,
          },
          $inc: { discoveryVersion: 1 },
        },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      const updatedGroup = await Group.findOneAndUpdate(
        {
          _id: groupId,
          owner: actorUserId,
          discoveryVersion: version,
        },
        {
          $set: projection,
          $inc: { discoveryVersion: 1 },
        },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!updatedConversation || !updatedGroup) {
        throw clientError(409, 'Discovery settings changed; refresh and retry', 'VERSION_CONFLICT');
      }
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'discovery_updated',
        actorUserId,
        data: {
          visibility: desiredVisibility,
          username: desiredIdentity?.username || '',
          historyVisibility: desiredHistory,
          contentProtectionEnabled: desiredProtection,
        },
        serviceEventType: 'discovery_updated',
        session,
      });
      return serializeSettings(updatedConversation);
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw clientError(
        409,
        'That username or a confusingly similar username is unavailable',
        'USERNAME_UNAVAILABLE'
      );
    }
    throw error;
  }
};

const getDiscoverySettings = async ({ groupId, actorUserId } = {}) => {
  requireFeature();
  const actor = await requireOwner({ groupId, userId: actorUserId });
  return serializeSettings(actor.conversation);
};

const loadPublicConversation = async ({ username, session = null } = {}) => {
  const normalized = normalizePublicUsername(username, { allowReserved: true });
  const now = new Date();
  const identity = await ConversationPublicIdentity.findOne({
    username: normalized.username,
    $or: [
      { status: 'active' },
      { status: 'redirect', expiresAt: { $gt: now } },
    ],
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!identity) throw clientError(404, 'Public group not found', 'PUBLIC_GROUP_NOT_FOUND');
  const conversation = await Conversation.findOne({
    _id: identity.conversation,
    type: 'group',
    status: 'active',
    visibility: 'public',
    publicUsername: { $type: 'string' },
  })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!conversation) throw clientError(404, 'Public group not found', 'PUBLIC_GROUP_NOT_FOUND');
  return {
    conversation,
    identity,
    redirected: identity.status === 'redirect',
  };
};

const publicGroupPayload = async ({ conversation, redirected = false } = {}) => {
  const memberCount = await ConversationMember.countDocuments({
    conversation: conversation._id,
    status: 'active',
  }).maxTimeMS(maxTimeMs);
  return {
    username: conversation.publicUsername,
    canonicalPath: `/g/${conversation.publicUsername}`,
    redirected,
    title: conversation.title,
    description: conversation.description,
    memberCount,
    historyVisibility: conversation.historyVisibility,
    contentProtectionEnabled: conversation.contentProtectionEnabled === true,
  };
};

const resolvePublicGroup = async ({ username } = {}) => {
  requireFeature();
  const result = await loadPublicConversation({ username });
  return publicGroupPayload(result);
};

const searchPublicGroups = async ({ query, limit } = {}) => {
  requireFeature();
  const search = String(query || '').trim().slice(0, 64);
  if (search.length < 2) return [];
  const parsedLimit = Number.parseInt(limit, 10);
  const safeLimit = Math.min(50, Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : 20);
  const pattern = new RegExp(escapeRegex(search), 'i');
  const conversations = await Conversation.find({
    type: 'group',
    status: 'active',
    visibility: 'public',
    publicUsername: { $type: 'string' },
    $or: [
      { publicUsername: pattern },
      { title: pattern },
    ],
  })
    .select(
      'title description publicUsername historyVisibility contentProtectionEnabled updatedAt'
    )
    .sort({ updatedAt: -1, _id: -1 })
    .limit(safeLimit)
    .lean()
    .maxTimeMS(maxTimeMs);
  if (!conversations.length) return [];
  const counts = await ConversationMember.aggregate([
    {
      $match: {
        conversation: { $in: conversations.map(item => item._id) },
        status: 'active',
      },
    },
    { $group: { _id: '$conversation', count: { $sum: 1 } } },
  ]).option({ maxTimeMS: maxTimeMs });
  const countByConversation = new Map(counts.map(item => [String(item._id), item.count]));
  return conversations.map(conversation => ({
    username: conversation.publicUsername,
    canonicalPath: `/g/${conversation.publicUsername}`,
    title: conversation.title,
    description: conversation.description,
    memberCount: countByConversation.get(String(conversation._id)) || 0,
    historyVisibility: conversation.historyVisibility,
    contentProtectionEnabled: conversation.contentProtectionEnabled === true,
  }));
};

const joinPublicGroup = async ({ username, userId } = {}) => {
  requireFeature();
  return runGroupMembershipTransaction(async session => {
    const { conversation } = await loadPublicConversation({ username, session });
    const group = await Group.findById(conversation.legacyGroup)
      .select('members visibility publicUsername')
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (
      !group
      || group.visibility !== 'public'
      || group.publicUsername !== conversation.publicUsername
    ) {
      throw clientError(409, 'Public group projection is not ready', 'PUBLIC_PROJECTION_DIVERGENCE');
    }
    if (hasId(group.members, userId)) {
      return { outcome: 'already_member', groupId: group._id };
    }
    if (group.members.length >= maxGroupMembers) {
      throw clientError(409, 'This group has reached its member limit', 'GROUP_FULL');
    }
    await assertGroupJoinAllowed({ groupId: group._id, userId, session });
    const updated = await Group.updateOne(
      {
        _id: group._id,
        visibility: 'public',
        publicUsername: conversation.publicUsername,
        members: { $ne: userId },
        $expr: { $lt: [{ $size: '$members' }, maxGroupMembers] },
      },
      { $addToSet: { members: userId } },
      { session, maxTimeMS: maxTimeMs }
    );
    if (updated.modifiedCount !== 1) {
      throw clientError(409, 'Public membership changed; refresh and retry', 'MEMBERSHIP_CONFLICT');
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
};

const getGroupHistoryAccess = async ({ groupId, userId } = {}) => {
  if (!isChatPhase3FeatureEnabled('normalizedGroups')) return null;
  const actor = await getNormalizedGroupActor({ groupId, userId });
  return {
    conversationId: actor.conversation._id,
    historyStartSequence: Math.max(
      0,
      Number(actor.membership.historyStartSequence) || 0
    ),
    contentProtectionEnabled: actor.conversation.contentProtectionEnabled === true,
  };
};

const assertGroupContentMayBeForwarded = async ({ groupId } = {}) => {
  if (!featureEnabled()) return;
  const conversation = await Conversation.findOne({
    legacyGroup: groupId,
    type: 'group',
    status: 'active',
  })
    .select('contentProtectionEnabled')
    .lean()
    .maxTimeMS(maxTimeMs);
  if (conversation?.contentProtectionEnabled) {
    throw clientError(
      403,
      'Forwarding is disabled for this protected group',
      'CONTENT_PROTECTED'
    );
  }
};

const getConversationContentPolicy = async ({ conversationId } = {}) => {
  if (!featureEnabled()) return { contentProtectionEnabled: false };
  const conversation = await Conversation.findById(conversationId)
    .select('type contentProtectionEnabled')
    .lean()
    .maxTimeMS(maxTimeMs);
  return {
    contentProtectionEnabled:
      conversation?.type === 'group' && conversation.contentProtectionEnabled === true,
  };
};

module.exports = {
  assertGroupContentMayBeForwarded,
  featureEnabled,
  getConversationContentPolicy,
  getDiscoverySettings,
  getGroupHistoryAccess,
  joinPublicGroup,
  normalizeExpectedVersion,
  normalizePublicUsername,
  resolvePublicGroup,
  searchPublicGroups,
  updateDiscoverySettings,
  usernameSkeleton,
};
