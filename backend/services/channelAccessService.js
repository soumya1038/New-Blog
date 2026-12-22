const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelJoinRequest = require('../models/ChannelJoinRequest');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const User = require('../models/User');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');
const {
  assertChannelPermission,
  getChannelContext,
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const accessError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelAccess')) {
    throw accessError(404, 'Channel access is not enabled', 'FEATURE_DISABLED');
  }
};
const maxSubscribers = () => Math.max(
  2,
  Math.min(50000000, Number(process.env.CHAT_CHANNEL_MAX_SUBSCRIBERS) || 10000000)
);
const minInviteLifetimeSeconds = () => Math.max(
  300,
  Number(process.env.CHAT_CHANNEL_INVITE_MIN_LIFETIME_SECONDS) || 300
);
const maxInviteLifetimeSeconds = () => Math.max(
  minInviteLifetimeSeconds(),
  Number(process.env.CHAT_CHANNEL_INVITE_MAX_LIFETIME_SECONDS)
    || 365 * 24 * 60 * 60
);
const maxInviteUses = () => Math.max(
  1,
  Number(process.env.CHAT_CHANNEL_INVITE_MAX_USES) || 1000000
);
const joinRequestLifetimeSeconds = () => Math.max(
  minInviteLifetimeSeconds(),
  Math.min(
    maxInviteLifetimeSeconds(),
    Number(process.env.CHAT_CHANNEL_JOIN_REQUEST_LIFETIME_SECONDS)
      || 30 * 24 * 60 * 60
  )
);
const redirectLifetimeSeconds = () => Math.max(
  24 * 60 * 60,
  Math.min(
    90 * 24 * 60 * 60,
    Number(process.env.CHAT_CHANNEL_USERNAME_REDIRECT_SECONDS)
      || 30 * 24 * 60 * 60
  )
);
const blankConversationPermissions = () => Object.fromEntries(
  GROUP_PERMISSION_KEYS.map(key => [key, false])
);
const reservedUsernames = new Set([
  'admin',
  'api',
  'channel',
  'channels',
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
  'telegram',
  'terms',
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
const inviteTokenPattern = /^lkc_[A-Za-z0-9_-]{43}$/;

const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const escapeRegex = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const createToken = () => `lkc_${crypto.randomBytes(32).toString('base64url')}`;
const normalizeToken = value => {
  const token = String(value || '').trim();
  if (!inviteTokenPattern.test(token)) {
    throw accessError(404, 'Invalid or unavailable channel invite', 'INVITE_UNAVAILABLE');
  }
  return token;
};
const normalizeExpectedVersion = (value, label = 'version') => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw accessError(400, `A non-negative ${label} is required`, 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeLimit = (value, fallback = 30, maximum = 100) => {
  const parsed = Number(value);
  return Math.min(
    maximum,
    Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
  );
};
const encodeCursor = id => Buffer.from(
  JSON.stringify({ id: String(id) }),
  'utf8'
).toString('base64url');
const decodeCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(String(value), 'base64url').toString('utf8')
    );
    if (!mongoose.isValidObjectId(parsed?.id)) throw new Error('invalid cursor');
    return new mongoose.Types.ObjectId(parsed.id);
  } catch {
    throw accessError(400, 'Invalid channel cursor', 'INVALID_CURSOR');
  }
};
const usernameSkeleton = username => String(username || '')
  .split('')
  .map(character => skeletonMap[character] || character)
  .join('')
  .replace(/_/g, '');
const normalizePublicUsername = value => {
  const username = String(value || '').trim().toLowerCase();
  if (
    username.length < 5
    || username.length > 32
    || !/^[a-z][a-z0-9_]*[a-z0-9]$/.test(username)
    || username.includes('__')
  ) {
    throw accessError(
      400,
      'Username must be 5-32 ASCII letters, numbers or single underscores and start with a letter',
      'INVALID_PUBLIC_USERNAME'
    );
  }
  const skeleton = usernameSkeleton(username);
  if (reservedUsernames.has(username) || reservedUsernames.has(skeleton)) {
    throw accessError(409, 'That public username is reserved', 'USERNAME_RESERVED');
  }
  return { username, skeleton };
};
const normalizeVisibility = value => {
  const visibility = String(value || '').trim().toLowerCase();
  if (!['private', 'public'].includes(visibility)) {
    throw accessError(400, 'Visibility must be private or public', 'INVALID_VISIBILITY');
  }
  return visibility;
};
const normalizeAccessMode = value => {
  const mode = String(value || '').trim().toLowerCase();
  if (!['invite', 'request', 'open'].includes(mode)) {
    throw accessError(400, 'Access mode must be invite, request or open', 'INVALID_ACCESS_MODE');
  }
  return mode;
};
const resolveExpiry = value => {
  if (value === null || value === undefined || value === '') return null;
  const seconds = Number(value);
  if (
    !Number.isSafeInteger(seconds)
    || seconds < minInviteLifetimeSeconds()
    || seconds > maxInviteLifetimeSeconds()
  ) {
    throw accessError(400, 'Invalid channel invite lifetime', 'INVALID_INVITE_LIFETIME');
  }
  return new Date(Date.now() + seconds * 1000);
};
const resolveMaxUses = value => {
  if (value === null || value === undefined || value === '') return null;
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 1 || count > maxInviteUses()) {
    throw accessError(400, 'Invalid channel invite use cap', 'INVALID_INVITE_CAP');
  }
  return count;
};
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
const requestExpiryFor = (invite = null, now = new Date()) => {
  const normalExpiry = new Date(
    now.getTime() + joinRequestLifetimeSeconds() * 1000
  );
  return invite?.expiresAt && new Date(invite.expiresAt) < normalExpiry
    ? new Date(invite.expiresAt)
    : normalExpiry;
};
const serializeInvite = (invite, extra = {}) => ({
  id: invite._id,
  fingerprint: invite.fingerprint,
  name: invite.name,
  approvalRequired: Boolean(invite.approvalRequired),
  expiresAt: invite.expiresAt,
  maxUses: invite.maxUses,
  useCount: invite.useCount,
  status: invite.status,
  revokedAt: invite.revokedAt,
  version: invite.version,
  createdAt: invite.createdAt,
  ...extra,
});
const serializeRequest = (request, { includePrivate = false } = {}) => ({
  id: request._id,
  channelId: request.channel,
  conversationId: request.conversation,
  inviteLinkId: request.inviteLink,
  source: request.source,
  userId: request.user,
  status: request.status,
  ...(includePrivate
    ? {
      message: request.encryptedMessage
        ? decrypt(request.encryptedMessage)
        : '',
      decisionReason: request.encryptedDecisionReason
        ? decrypt(request.encryptedDecisionReason)
        : '',
    }
    : {}),
  requestedAt: request.requestedAt,
  requestExpiresAt: request.requestExpiresAt,
  decidedAt: request.decidedAt,
  decidedBy: request.decidedBy,
  version: request.version,
});
const serializePublicChannel = ({ channel, conversation, redirectedFrom = null }) => ({
  key: channel.key,
  title: conversation.title,
  description: conversation.description,
  username: conversation.publicUsername,
  subscriberCount: channel.subscriberCount,
  accessMode: channel.accessMode,
  contentProtectionEnabled: conversation.contentProtectionEnabled === true,
  ...(redirectedFrom ? { redirectedFrom } : {}),
});

const activateSubscription = async ({
  channel,
  conversation,
  userId,
  session,
}) => {
  const user = await User.findOne({
    _id: userId,
    isActive: { $ne: false },
  }).select('_id').session(session).lean();
  if (!user) throw accessError(404, 'Account not found', 'USER_NOT_FOUND');
  const existing = await ConversationMember.findOne({
    conversation: conversation._id,
    user: userId,
  }).session(session);
  if (existing?.status === 'active') {
    return { membership: existing, joined: false };
  }
  if (existing?.status === 'banned') {
    throw accessError(403, 'This account cannot join the channel', 'CHANNEL_JOIN_DENIED');
  }
  const incremented = await Channel.updateOne(
    {
      _id: channel._id,
      status: 'active',
      subscriberCount: { $lt: maxSubscribers() },
    },
    { $inc: { subscriberCount: 1 } },
    { session }
  );
  if (incremented.modifiedCount !== 1) {
    throw accessError(409, 'Channel subscriber limit reached', 'CHANNEL_SUBSCRIBER_LIMIT');
  }
  const membership = await ConversationMember.findOneAndUpdate(
    { conversation: conversation._id, user: userId },
    {
      $setOnInsert: {
        conversation: conversation._id,
        user: userId,
      },
      $set: {
        role: 'subscriber',
        status: 'active',
        permissions: blankConversationPermissions(),
        permissionTemplate: 'custom',
        joinedAt: new Date(),
        historyStartSequence: conversation.historyVisibility === 'new_members'
          ? Number(conversation.lastSequence || 0) + 1
          : 0,
        leftAt: null,
        restrictedUntil: null,
        restrictedActions: [],
        restrictionReason: '',
        bannedAt: null,
        banUntil: null,
        bannedBy: null,
        banReason: '',
      },
    },
    {
      returnDocument: 'after',
      upsert: true,
      session,
      setDefaultsOnInsert: true,
      runValidators: true,
    }
  );
  await incrementChannelAnalytics({
    channelId: channel._id,
    conversationId: conversation._id,
    at: membership.joinedAt,
    increments: { subscriberJoins: 1 },
    session,
  });
  return { membership, joined: true };
};

const resolvePublicChannelRecord = async ({
  username,
  session = null,
}) => {
  const normalized = normalizePublicUsername(username);
  const now = new Date();
  const identity = await ConversationPublicIdentity.findOne({
    username: normalized.username,
    $or: [
      { status: 'active' },
      { status: 'redirect', expiresAt: { $gt: now } },
    ],
  }).session(session).lean();
  if (!identity) {
    throw accessError(404, 'Public channel not found', 'PUBLIC_CHANNEL_NOT_FOUND');
  }
  const conversation = await Conversation.findOne({
    _id: identity.conversation,
    type: 'channel',
    status: 'active',
    visibility: 'public',
  }).session(session);
  if (!conversation) {
    throw accessError(404, 'Public channel not found', 'PUBLIC_CHANNEL_NOT_FOUND');
  }
  const channel = await Channel.findOne({
    conversation: conversation._id,
    status: 'active',
  }).session(session);
  if (!channel) {
    throw accessError(404, 'Public channel not found', 'PUBLIC_CHANNEL_NOT_FOUND');
  }
  return {
    identity,
    conversation,
    channel,
    redirectedFrom: identity.status === 'redirect' ? identity.username : null,
  };
};

const updateChannelAccess = async ({
  channelKey,
  actorUserId,
  visibility,
  accessMode,
  username,
  contentProtectionEnabled,
  expectedChannelVersion,
  expectedDiscoveryVersion,
}) => {
  requireFeature();
  const safeKey = normalizeChannelKey(channelKey);
  const channelVersion = normalizeExpectedVersion(
    expectedChannelVersion,
    'expected channel version'
  );
  const discoveryVersion = normalizeExpectedVersion(
    expectedDiscoveryVersion,
    'expected discovery version'
  );
  try {
    return await runChannelTransaction(async session => {
      const context = await getChannelContext({
        channelKey: safeKey,
        userId: actorUserId,
        session,
      });
      if (
        context.administrator?.role !== 'owner'
        || !idsEqual(context.channel.owner, context.userId)
      ) {
        throw accessError(
          403,
          'Only the channel owner can change public access',
          'CHANNEL_OWNER_REQUIRED'
        );
      }
      if (
        context.channel.version !== channelVersion
        || context.conversation.discoveryVersion !== discoveryVersion
      ) {
        throw accessError(
          409,
          'Channel access changed; refresh and retry',
          'CHANNEL_ACCESS_VERSION_CONFLICT'
        );
      }
      const desiredVisibility = visibility === undefined
        ? context.conversation.visibility
        : normalizeVisibility(visibility);
      const desiredMode = accessMode === undefined
        ? context.channel.accessMode
        : normalizeAccessMode(accessMode);
      const desiredProtection = contentProtectionEnabled === undefined
        ? context.conversation.contentProtectionEnabled === true
        : contentProtectionEnabled;
      if (typeof desiredProtection !== 'boolean') {
        throw accessError(
          400,
          'contentProtectionEnabled must be boolean',
          'INVALID_CHANNEL_ACCESS'
        );
      }
      if (desiredVisibility === 'private' && desiredMode === 'open') {
        throw accessError(
          400,
          'Private channels cannot use open access',
          'INVALID_CHANNEL_ACCESS'
        );
      }
      if (desiredVisibility === 'public' && desiredMode === 'invite') {
        throw accessError(
          400,
          'Public channels must use request or open access',
          'INVALID_CHANNEL_ACCESS'
        );
      }
      const requestedUsername = username === undefined
        ? context.conversation.publicUsername
        : String(username || '').trim();
      const desiredIdentity = desiredVisibility === 'public'
        ? normalizePublicUsername(requestedUsername)
        : null;
      if (
        desiredVisibility === 'private'
        && username !== undefined
        && requestedUsername
      ) {
        throw accessError(
          400,
          'A private channel cannot publish a username',
          'PRIVATE_USERNAME_NOT_ALLOWED'
        );
      }
      const currentIdentity = await ConversationPublicIdentity.findOne({
        conversation: context.conversation._id,
        status: 'active',
      }).session(session);
      if (
        context.conversation.publicUsername
        && (
          !currentIdentity
          || currentIdentity.username !== context.conversation.publicUsername
        )
      ) {
        throw accessError(
          409,
          'Public identity migration is required',
          'PUBLIC_IDENTITY_DIVERGENCE'
        );
      }
      const identityChanged = (
        currentIdentity?.username || null
      ) !== (
        desiredIdentity?.username || null
      );
      const now = new Date();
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
              expiresAt: new Date(
                now.getTime() + redirectLifetimeSeconds() * 1000
              ),
            },
            $inc: { version: 1 },
          },
          { session }
        );
        if (redirected.modifiedCount !== 1) {
          throw accessError(
            409,
            'Public username changed; refresh and retry',
            'CHANNEL_ACCESS_VERSION_CONFLICT'
          );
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
          conversation: context.conversation._id,
          username: desiredIdentity.username,
          skeleton: desiredIdentity.skeleton,
          claimedBy: context.userId,
        }], { session });
      }
      const conversation = await Conversation.findOneAndUpdate(
        {
          _id: context.conversation._id,
          type: 'channel',
          status: 'active',
          discoveryVersion,
        },
        {
          $set: {
            visibility: desiredVisibility,
            publicUsername: desiredIdentity?.username || null,
            publicUsernameSkeleton: desiredIdentity?.skeleton || null,
            contentProtectionEnabled: desiredProtection,
            discoveryUpdatedAt: now,
            discoveryUpdatedBy: context.userId,
          },
          $inc: { discoveryVersion: 1 },
        },
        { returnDocument: 'after', session, runValidators: true }
      );
      const channel = await Channel.findOneAndUpdate(
        {
          _id: context.channel._id,
          status: 'active',
          version: channelVersion,
        },
        {
          $set: { accessMode: desiredMode },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session, runValidators: true }
      );
      if (!conversation || !channel) {
        throw accessError(
          409,
          'Channel access changed; refresh and retry',
          'CHANNEL_ACCESS_VERSION_CONFLICT'
        );
      }
      return {
        visibility: conversation.visibility,
        accessMode: channel.accessMode,
        username: conversation.publicUsername,
        contentProtectionEnabled: conversation.contentProtectionEnabled === true,
        channelVersion: channel.version,
        discoveryVersion: conversation.discoveryVersion,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw accessError(
        409,
        'That username or a confusingly similar username is unavailable',
        'USERNAME_UNAVAILABLE'
      );
    }
    throw error;
  }
};

const getPublicChannel = async ({ username }) => {
  requireFeature();
  const record = await resolvePublicChannelRecord({ username });
  return serializePublicChannel(record);
};

const searchPublicChannels = async ({
  query,
  beforeId = null,
  limit = 20,
}) => {
  requireFeature();
  const text = String(query || '').trim();
  if (text.length < 2 || text.length > 80) {
    throw accessError(
      400,
      'Channel search must contain 2-80 characters',
      'INVALID_SEARCH_QUERY'
    );
  }
  const cursor = decodeCursor(beforeId);
  const pageLimit = normalizeLimit(limit, 20, 50);
  const pattern = new RegExp(escapeRegex(text), 'i');
  const conversations = await Conversation.find({
    type: 'channel',
    status: 'active',
    visibility: 'public',
    ...(cursor ? { _id: { $lt: cursor } } : {}),
    $or: [
      { title: pattern },
      { description: pattern },
      { publicUsername: pattern },
    ],
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .select('title description publicUsername contentProtectionEnabled')
    .lean();
  const hasMore = conversations.length > pageLimit;
  const page = conversations.slice(0, pageLimit);
  const channels = await Channel.find({
    conversation: { $in: page.map(row => row._id) },
    status: 'active',
  }).lean();
  const channelByConversation = new Map(
    channels.map(channel => [String(channel.conversation), channel])
  );
  const items = page
    .map(conversation => {
      const channel = channelByConversation.get(String(conversation._id));
      return channel
        ? serializePublicChannel({ channel, conversation })
        : null;
    })
    .filter(Boolean);
  return {
    channels: items,
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]._id) : null,
    },
  };
};

const createOrReuseRequest = async ({
  channel,
  conversation,
  invite = null,
  userId,
  message,
  session,
}) => {
  const now = new Date();
  await ChannelJoinRequest.updateMany(
    {
      channel: channel._id,
      user: userId,
      status: 'pending',
      requestExpiresAt: { $lte: now },
    },
    {
      $set: {
        status: 'expired',
        decidedAt: now,
      },
      $inc: { version: 1 },
    },
    { session }
  );
  const existing = await ChannelJoinRequest.findOne({
    channel: channel._id,
    user: userId,
    status: 'pending',
  }).select('+encryptedMessage +encryptedDecisionReason').session(session);
  if (existing) {
    return { request: existing, created: false };
  }
  const safeMessage = String(message || '').trim();
  if (safeMessage.length > 500) {
    throw accessError(
      400,
      'Join request message must be 500 characters or fewer',
      'INVALID_JOIN_REQUEST'
    );
  }
  const [request] = await ChannelJoinRequest.create([{
    channel: channel._id,
    conversation: conversation._id,
    inviteLink: invite?._id || null,
    source: invite ? 'invite' : 'public',
    user: userId,
    encryptedMessage: safeMessage ? encrypt(safeMessage) : '',
    requestExpiresAt: requestExpiryFor(invite, now),
  }], { session });
  return { request, created: true };
};

const joinPublicChannel = async ({ username, userId, message = '' }) => {
  requireFeature();
  return runChannelTransaction(async session => {
    const record = await resolvePublicChannelRecord({ username, session });
    if (record.channel.accessMode === 'invite') {
      throw accessError(403, 'This channel requires an invite', 'CHANNEL_INVITE_REQUIRED');
    }
    if (record.channel.accessMode === 'open') {
      const joined = await activateSubscription({
        channel: record.channel,
        conversation: record.conversation,
        userId,
        session,
      });
      return {
        status: 'joined',
        joined: joined.joined,
        channel: serializePublicChannel(record),
      };
    }
    const requested = await createOrReuseRequest({
      channel: record.channel,
      conversation: record.conversation,
      userId,
      message,
      session,
    });
    return {
      status: 'requested',
      created: requested.created,
      request: serializeRequest(requested.request),
    };
  });
};

const createChannelInvite = async ({
  channelKey,
  actorUserId,
  name = '',
  approvalRequired = false,
  expiresInSeconds = null,
  maxUses = null,
}) => {
  requireFeature();
  if (typeof approvalRequired !== 'boolean') {
    throw accessError(400, 'approvalRequired must be boolean', 'INVALID_INVITE');
  }
  const safeName = String(name || '').trim();
  if (safeName.length > 80) {
    throw accessError(400, 'Invite name is too long', 'INVALID_INVITE');
  }
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageInvites' });
    const token = createToken();
    const [invite] = await ConversationInviteLink.create([{
      conversation: context.conversation._id,
      tokenHash: tokenHash(token),
      fingerprint: token.slice(-8),
      name: safeName,
      createdBy: context.userId,
      approvalRequired,
      expiresAt: resolveExpiry(expiresInSeconds),
      maxUses: resolveMaxUses(maxUses),
    }], { session });
    return {
      invite: serializeInvite(invite),
      token,
    };
  });
};

const listChannelInvites = async ({
  channelKey,
  actorUserId,
  includeRevoked = false,
  beforeId = null,
  limit = 30,
}) => {
  requireFeature();
  const context = await getChannelContext({
    channelKey,
    userId: actorUserId,
  });
  assertChannelPermission({ context, permission: 'manageInvites' });
  const cursor = decodeCursor(beforeId);
  const pageLimit = normalizeLimit(limit);
  const rows = await ConversationInviteLink.find({
    conversation: context.conversation._id,
    ...(!includeRevoked ? { status: 'active' } : {}),
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    invites: page.map(serializeInvite),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]._id) : null,
    },
  };
};

const revokeChannelInvite = async ({
  channelKey,
  actorUserId,
  inviteId,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(inviteId)) {
    throw accessError(400, 'Invalid invite ID', 'INVALID_INVITE');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageInvites' });
    const invite = await ConversationInviteLink.findOneAndUpdate(
      {
        _id: inviteId,
        conversation: context.conversation._id,
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'revoked',
          revokedAt: new Date(),
          revokedBy: context.userId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!invite) {
      throw accessError(
        409,
        'Invite changed or is already revoked',
        'INVITE_VERSION_CONFLICT'
      );
    }
    return serializeInvite(invite);
  });
};

const resolveChannelInvite = async ({ token }) => {
  requireFeature();
  const safeToken = normalizeToken(token);
  const invite = await ConversationInviteLink.findOne({
    tokenHash: tokenHash(safeToken),
    ...inviteAvailabilityQuery(),
  }).lean();
  if (!invite) {
    throw accessError(404, 'Invalid or unavailable channel invite', 'INVITE_UNAVAILABLE');
  }
  const [conversation, channel] = await Promise.all([
    Conversation.findOne({
      _id: invite.conversation,
      type: 'channel',
      status: 'active',
    }).lean(),
    Channel.findOne({
      conversation: invite.conversation,
      status: 'active',
    }).lean(),
  ]);
  if (!conversation || !channel) {
    throw accessError(404, 'Invalid or unavailable channel invite', 'INVITE_UNAVAILABLE');
  }
  return {
    channel: serializePublicChannel({ channel, conversation }),
    invite: serializeInvite(invite),
  };
};

const claimInviteUse = async ({ invite, session }) => {
  const claimed = await ConversationInviteLink.findOneAndUpdate(
    {
      _id: invite._id,
      ...inviteAvailabilityQuery(),
    },
    {
      $inc: { useCount: 1, version: 1 },
      $set: { lastUsedAt: new Date() },
    },
    { returnDocument: 'after', session }
  );
  if (!claimed) {
    throw accessError(409, 'Channel invite is no longer available', 'INVITE_UNAVAILABLE');
  }
  return claimed;
};

const joinChannelByInvite = async ({
  token,
  userId,
  message = '',
}) => {
  requireFeature();
  const safeToken = normalizeToken(token);
  return runChannelTransaction(async session => {
    const invite = await ConversationInviteLink.findOne({
      tokenHash: tokenHash(safeToken),
      ...inviteAvailabilityQuery(),
    }).select('+tokenHash').session(session);
    if (!invite) {
      throw accessError(404, 'Invalid or unavailable channel invite', 'INVITE_UNAVAILABLE');
    }
    const [conversation, channel] = await Promise.all([
      Conversation.findOne({
        _id: invite.conversation,
        type: 'channel',
        status: 'active',
      }).session(session),
      Channel.findOne({
        conversation: invite.conversation,
        status: 'active',
      }).session(session),
    ]);
    if (!conversation || !channel) {
      throw accessError(404, 'Invalid or unavailable channel invite', 'INVITE_UNAVAILABLE');
    }
    const existing = await ConversationMember.findOne({
      conversation: conversation._id,
      user: userId,
      status: 'active',
    }).session(session);
    if (existing) {
      return {
        status: 'joined',
        joined: false,
        channel: serializePublicChannel({ channel, conversation }),
      };
    }
    if (invite.approvalRequired) {
      const requested = await createOrReuseRequest({
        channel,
        conversation,
        invite,
        userId,
        message,
        session,
      });
      return {
        status: 'requested',
        created: requested.created,
        request: serializeRequest(requested.request),
      };
    }
    await claimInviteUse({ invite, session });
    const joined = await activateSubscription({
      channel,
      conversation,
      userId,
      session,
    });
    return {
      status: 'joined',
      joined: joined.joined,
      channel: serializePublicChannel({ channel, conversation }),
    };
  });
};

const listChannelJoinRequests = async ({
  channelKey,
  actorUserId,
  status = 'pending',
  beforeId = null,
  limit = 30,
}) => {
  requireFeature();
  const allowed = new Set(['pending', 'approved', 'declined', 'cancelled', 'expired']);
  const safeStatus = String(status || 'pending').trim().toLowerCase();
  if (!allowed.has(safeStatus)) {
    throw accessError(400, 'Invalid join request status', 'INVALID_STATUS');
  }
  const context = await getChannelContext({
    channelKey,
    userId: actorUserId,
  });
  assertChannelPermission({ context, permission: 'manageSubscribers' });
  const cursor = decodeCursor(beforeId);
  const pageLimit = normalizeLimit(limit);
  const rows = await ChannelJoinRequest.find({
    channel: context.channel._id,
    status: safeStatus,
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select('+encryptedMessage +encryptedDecisionReason')
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    requests: page.map(row => serializeRequest(row, { includePrivate: true })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]._id) : null,
    },
  };
};

const decideChannelJoinRequest = async ({
  channelKey,
  actorUserId,
  requestId,
  decision,
  reason = '',
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(requestId)) {
    throw accessError(400, 'Invalid join request ID', 'INVALID_JOIN_REQUEST');
  }
  const safeDecision = String(decision || '').trim().toLowerCase();
  if (!['approved', 'declined'].includes(safeDecision)) {
    throw accessError(400, 'Decision must be approved or declined', 'INVALID_DECISION');
  }
  const safeReason = String(reason || '').trim();
  if (safeReason.length > 500) {
    throw accessError(400, 'Decision reason is too long', 'INVALID_DECISION');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  const result = await runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageSubscribers' });
    const request = await ChannelJoinRequest.findOne({
      _id: requestId,
      channel: context.channel._id,
      status: 'pending',
      version,
    }).select('+encryptedMessage +encryptedDecisionReason').session(session);
    if (!request) {
      throw accessError(
        409,
        'Join request changed or is no longer pending',
        'JOIN_REQUEST_VERSION_CONFLICT'
      );
    }
    if (request.requestExpiresAt <= new Date()) {
      await ChannelJoinRequest.updateOne(
        { _id: request._id, status: 'pending', version },
        {
          $set: { status: 'expired', decidedAt: new Date() },
          $inc: { version: 1 },
        },
        { session }
      );
      return { expired: true };
    }
    if (safeDecision === 'approved') {
      const existing = await ConversationMember.findOne({
        conversation: context.conversation._id,
        user: request.user,
        status: 'active',
      }).session(session);
      if (!existing && request.inviteLink) {
        const invite = await ConversationInviteLink.findOne({
          _id: request.inviteLink,
          conversation: context.conversation._id,
          ...inviteAvailabilityQuery(),
        }).session(session);
        if (!invite) {
          throw accessError(
            409,
            'The request invite is no longer available',
            'INVITE_UNAVAILABLE'
          );
        }
        await claimInviteUse({ invite, session });
      }
      await activateSubscription({
        channel: context.channel,
        conversation: context.conversation,
        userId: request.user,
        session,
      });
    }
    const updated = await ChannelJoinRequest.findOneAndUpdate(
      {
        _id: request._id,
        status: 'pending',
        version,
      },
      {
        $set: {
          status: safeDecision,
          decidedAt: new Date(),
          decidedBy: context.userId,
          encryptedDecisionReason: safeReason ? encrypt(safeReason) : '',
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+encryptedMessage +encryptedDecisionReason');
    if (!updated) {
      throw accessError(
        409,
        'Join request changed',
        'JOIN_REQUEST_VERSION_CONFLICT'
      );
    }
    return {
      expired: false,
      request: serializeRequest(updated, { includePrivate: true }),
    };
  });
  if (result.expired) {
    throw accessError(409, 'Join request expired', 'JOIN_REQUEST_EXPIRED');
  }
  return result.request;
};

const cancelOwnChannelJoinRequest = async ({
  requestId,
  userId,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(requestId)) {
    throw accessError(400, 'Invalid join request ID', 'INVALID_JOIN_REQUEST');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  const request = await ChannelJoinRequest.findOneAndUpdate(
    {
      _id: requestId,
      user: userId,
      status: 'pending',
      version,
    },
    {
      $set: {
        status: 'cancelled',
        decidedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );
  if (!request) {
    throw accessError(
      409,
      'Join request changed or is no longer pending',
      'JOIN_REQUEST_VERSION_CONFLICT'
    );
  }
  return serializeRequest(request);
};

const removeUserChannelAccessData = async ({ userId }) => {
  const channels = await Channel.find({}).select('conversation').lean();
  const channelConversationIds = channels.map(channel => channel.conversation);
  const invites = channelConversationIds.length
    ? await ConversationInviteLink.find({
      createdBy: userId,
      conversation: { $in: channelConversationIds },
    })
    .select('_id')
    .lean()
    : [];
  const inviteIds = invites.map(invite => invite._id);
  return runChannelTransaction(async session => {
    const userRequests = await ChannelJoinRequest.deleteMany({ user: userId })
      .session(session);
    const decidedRequests = await ChannelJoinRequest.updateMany(
      { decidedBy: userId },
      { $unset: { decidedBy: '' } }
    ).session(session);
    const inviteRequests = inviteIds.length
      ? await ChannelJoinRequest.deleteMany({
        inviteLink: { $in: inviteIds },
      }).session(session)
      : { deletedCount: 0 };
    const deletedInvites = inviteIds.length
      ? await ConversationInviteLink.deleteMany({
        _id: { $in: inviteIds },
        createdBy: userId,
      }).session(session)
      : { deletedCount: 0 };
    return {
      requestsDeleted: (userRequests.deletedCount || 0)
        + (inviteRequests.deletedCount || 0),
      decisionsAnonymized: decidedRequests.modifiedCount || 0,
      invitesDeleted: deletedInvites.deletedCount || 0,
    };
  });
};

const expireDueChannelJoinRequests = async ({
  now = new Date(),
  limit = null,
} = {}) => {
  if (!isChatPhase4FeatureEnabled('channelAccess')) return 0;
  const batchLimit = normalizeLimit(
    limit,
    Math.max(
      1,
      Number(process.env.CHAT_CHANNEL_ACCESS_MAINTENANCE_BATCH_SIZE) || 100
    ),
    500
  );
  const due = await ChannelJoinRequest.find({
    status: 'pending',
    requestExpiresAt: { $lte: now },
  }).select('_id version').sort({ requestExpiresAt: 1, _id: 1 }).limit(batchLimit).lean();
  if (!due.length) return 0;
  let expired = 0;
  for (const request of due) {
    const result = await ChannelJoinRequest.updateOne(
      {
        _id: request._id,
        status: 'pending',
        version: request.version,
        requestExpiresAt: { $lte: now },
      },
      {
        $set: {
          status: 'expired',
          decidedAt: now,
        },
        $inc: { version: 1 },
      }
    );
    expired += result.modifiedCount || 0;
  }
  return expired;
};

let accessMaintenanceTimer = null;
let accessMaintenanceRunning = false;
const startChannelAccessMaintenance = () => {
  if (!isChatPhase4FeatureEnabled('channelAccess') || accessMaintenanceTimer) {
    return false;
  }
  const intervalMs = Math.max(
    5000,
    Number(process.env.CHAT_CHANNEL_ACCESS_MAINTENANCE_INTERVAL_MS) || 60000
  );
  accessMaintenanceTimer = setInterval(async () => {
    if (accessMaintenanceRunning) return;
    accessMaintenanceRunning = true;
    try {
      while (await expireDueChannelJoinRequests()) {
        // Continue in bounded batches until the current due backlog is drained.
      }
    } catch (error) {
      console.error('[channel-access] Maintenance failed:', error?.message || error);
    } finally {
      accessMaintenanceRunning = false;
    }
  }, intervalMs);
  accessMaintenanceTimer.unref?.();
  return true;
};

const stopChannelAccessMaintenance = () => {
  if (accessMaintenanceTimer) clearInterval(accessMaintenanceTimer);
  accessMaintenanceTimer = null;
  accessMaintenanceRunning = false;
};

module.exports = {
  cancelOwnChannelJoinRequest,
  createChannelInvite,
  decideChannelJoinRequest,
  expireDueChannelJoinRequests,
  getPublicChannel,
  joinChannelByInvite,
  joinPublicChannel,
  listChannelInvites,
  listChannelJoinRequests,
  removeUserChannelAccessData,
  resolveChannelInvite,
  revokeChannelInvite,
  searchPublicChannels,
  startChannelAccessMaintenance,
  stopChannelAccessMaintenance,
  updateChannelAccess,
};
