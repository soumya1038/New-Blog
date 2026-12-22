const crypto = require('crypto');
const mongoose = require('mongoose');
const { majorityTransactionOptions } = require('../utils/chatTransaction');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const User = require('../models/User');
const {
  CHANNEL_ADMIN_PERMISSION_TEMPLATES,
  normalizeChannelPermissions,
} = require('../utils/channelPermissionTemplates');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { normalizeObjectId } = require('../utils/conversationIdentity');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const TRANSACTION_RETRY_LIMIT = Math.max(
  1,
  Number(process.env.CHAT_TRANSACTION_RETRY_LIMIT) || 3
);
const maxSubscribers = () => Math.max(
  2,
  Math.min(50000000, Number(process.env.CHAT_CHANNEL_MAX_SUBSCRIBERS) || 10000000)
);
const maxAdministrators = () => Math.max(
  1,
  Math.min(1000, Number(process.env.CHAT_CHANNEL_MAX_ADMINISTRATORS) || 200)
);
const blankConversationPermissions = () => Object.fromEntries(
  GROUP_PERMISSION_KEYS.map(key => [key, false])
);

const channelError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelFoundation')) {
    throw channelError(404, 'Channels are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeChannelKey = value => {
  const key = String(value || '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)) {
    throw channelError(400, 'Invalid channel key', 'INVALID_CHANNEL_KEY');
  }
  return key;
};
const normalizeTitle = value => {
  const title = String(value || '').trim();
  if (!title || title.length > 120) {
    throw channelError(400, 'Channel title must be 1-120 characters', 'INVALID_CHANNEL_TITLE');
  }
  return title;
};
const normalizeDescription = value => {
  const description = String(value || '').trim();
  if (description.length > 1000) {
    throw channelError(400, 'Channel description must be 1000 characters or fewer', 'INVALID_CHANNEL_DESCRIPTION');
  }
  return description;
};
const normalizeCustomTitle = value => {
  const customTitle = String(value || '').trim();
  if (customTitle.length > 32) {
    throw channelError(400, 'Administrator title must be 32 characters or fewer', 'INVALID_ADMIN_TITLE');
  }
  return customTitle;
};
const normalizeExpectedVersion = value => {
  const expectedVersion = Number(value);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw channelError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return expectedVersion;
};
const safeLimit = (value, fallback = 50, maximum = 200) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, parsed);
};
const encodeCursor = id => Buffer.from(
  JSON.stringify({ id: String(id) }),
  'utf8'
).toString('base64url');
const decodeCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (!mongoose.isValidObjectId(parsed?.id)) throw new Error('invalid cursor id');
    return new mongoose.Types.ObjectId(parsed.id);
  } catch (error) {
    throw channelError(400, 'Invalid channel cursor', 'INVALID_CURSOR');
  }
};

const runChannelTransaction = async work => {
  let lastError;
  for (let attempt = 1; attempt <= TRANSACTION_RETRY_LIMIT; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await work(session);
      }, majorityTransactionOptions());
      return result;
    } catch (error) {
      lastError = error;
      const retryable = error?.code === 11000
        || error?.hasErrorLabel?.('TransientTransactionError');
      if (!retryable || attempt === TRANSACTION_RETRY_LIMIT) throw error;
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
};

const serializeChannel = ({ channel, conversation, membership = null, administrator = null }) => ({
  id: channel._id,
  key: channel.key,
  conversationId: conversation._id,
  title: conversation.title,
  description: conversation.description,
  visibility: conversation.visibility,
  contentProtectionEnabled: Boolean(conversation.contentProtectionEnabled),
  status: channel.status,
  accessMode: channel.accessMode,
  subscriberCount: channel.subscriberCount,
  administratorCount: channel.administratorCount,
  signaturesEnabled: Boolean(channel.signaturesEnabled),
  showAuthorProfiles: Boolean(channel.showAuthorProfiles),
  version: channel.version,
  owner: channel.owner,
  membership: membership ? {
    role: membership.role,
    joinedAt: membership.joinedAt,
    notificationLevel: membership.notificationLevel,
  } : null,
  administrator: administrator ? {
    role: administrator.role,
    customTitle: administrator.customTitle,
    permissions: administrator.permissions,
    version: administrator.version,
  } : null,
  createdAt: channel.createdAt,
  updatedAt: channel.updatedAt,
});

const getChannelContext = async ({
  channelKey,
  userId,
  session = null,
  requireMembership = true,
} = {}) => {
  const key = normalizeChannelKey(channelKey);
  const safeUserId = new mongoose.Types.ObjectId(normalizeObjectId(userId, 'user'));
  const channel = await Channel.findOne({ key, status: 'active' }).session(session);
  if (!channel) throw channelError(404, 'Channel not found', 'CHANNEL_NOT_FOUND');
  const conversation = await Conversation.findOne({
    _id: channel.conversation,
    type: 'channel',
    status: 'active',
  }).session(session);
  if (!conversation) {
    throw channelError(409, 'Channel conversation is not ready', 'CHANNEL_STATE_MISMATCH');
  }
  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: safeUserId,
    status: 'active',
  }).session(session);
  if (requireMembership && !membership) {
    throw channelError(403, 'An active channel subscription is required', 'CHANNEL_SUBSCRIPTION_REQUIRED');
  }
  const administrator = membership && ['owner', 'admin'].includes(membership.role)
    ? await ChannelAdministrator.findOne({
      channel: channel._id,
      conversation: conversation._id,
      user: safeUserId,
      status: 'active',
    }).session(session)
    : null;
  if (membership && ['owner', 'admin'].includes(membership.role) && !administrator) {
    throw channelError(409, 'Channel administrator state is inconsistent', 'CHANNEL_ADMIN_STATE_MISMATCH');
  }
  return {
    channel,
    conversation,
    membership,
    administrator,
    userId: safeUserId,
  };
};

const assertChannelPermission = ({ context, permission }) => {
  const administrator = context?.administrator;
  if (!administrator) {
    throw channelError(403, 'Channel administrator access is required', 'CHANNEL_ADMIN_REQUIRED');
  }
  if (
    administrator.role !== 'owner'
    && administrator.permissions?.[permission] !== true
  ) {
    throw channelError(403, 'Channel administrator permission denied', 'CHANNEL_PERMISSION_DENIED');
  }
  return administrator;
};

const requireChannelOwner = context => {
  if (
    context?.administrator?.role !== 'owner'
    || !idsEqual(context.channel.owner, context.userId)
  ) {
    throw channelError(403, 'Only the channel owner can manage administrators', 'CHANNEL_OWNER_REQUIRED');
  }
};

const createChannel = async ({ ownerUserId, title, description = '' }) => {
  requireFeature();
  const safeOwnerId = new mongoose.Types.ObjectId(normalizeObjectId(ownerUserId, 'owner'));
  const safeTitle = normalizeTitle(title);
  const safeDescription = normalizeDescription(description);
  const owner = await User.findOne({
    _id: safeOwnerId,
    isActive: { $ne: false },
    $or: [
      { suspendedUntil: null },
      { suspendedUntil: { $exists: false } },
      { suspendedUntil: { $lte: new Date() } },
    ],
  }).select('_id').lean();
  if (!owner) throw channelError(403, 'This account cannot create a channel', 'ACCOUNT_RESTRICTED');

  return runChannelTransaction(async session => {
    const [conversation] = await Conversation.create([{
      type: 'channel',
      status: 'active',
      title: safeTitle,
      description: safeDescription,
      createdBy: safeOwnerId,
      owner: safeOwnerId,
      visibility: 'private',
      historyVisibility: 'all',
      contentProtectionEnabled: false,
      lastSequence: 0,
    }], { session });
    const [channel] = await Channel.create([{
      key: crypto.randomUUID(),
      conversation: conversation._id,
      owner: safeOwnerId,
      status: 'active',
      accessMode: 'invite',
      subscriberCount: 1,
      administratorCount: 1,
      version: 0,
    }], { session });
    const [membership] = await ConversationMember.create([{
      conversation: conversation._id,
      user: safeOwnerId,
      role: 'owner',
      status: 'active',
      permissions: blankConversationPermissions(),
      permissionTemplate: 'custom',
      joinedAt: new Date(),
      historyStartSequence: 0,
    }], { session });
    const [administrator] = await ChannelAdministrator.create([{
      channel: channel._id,
      conversation: conversation._id,
      user: safeOwnerId,
      role: 'owner',
      status: 'active',
      customTitle: 'Owner',
      permissions: { ...CHANNEL_ADMIN_PERMISSION_TEMPLATES.owner },
      addedBy: safeOwnerId,
      version: 0,
    }], { session });
    await incrementChannelAnalytics({
      channelId: channel._id,
      conversationId: conversation._id,
      at: membership.joinedAt,
      increments: { subscriberJoins: 1 },
      session,
    });
    return serializeChannel({ channel, conversation, membership, administrator });
  });
};

const getChannel = async ({ channelKey, userId }) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  return serializeChannel(context);
};

const updateChannel = async ({
  channelKey,
  actorUserId,
  title,
  description,
  contentProtectionEnabled,
  signaturesEnabled,
  showAuthorProfiles,
  expectedVersion,
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  const conversationSet = {};
  const channelSet = {};
  if (title !== undefined) conversationSet.title = normalizeTitle(title);
  if (description !== undefined) conversationSet.description = normalizeDescription(description);
  if (contentProtectionEnabled !== undefined) {
    if (typeof contentProtectionEnabled !== 'boolean') {
      throw channelError(
        400,
        'contentProtectionEnabled must be boolean',
        'INVALID_CHANNEL_SETTINGS'
      );
    }
    conversationSet.contentProtectionEnabled = contentProtectionEnabled;
  }
  if (signaturesEnabled !== undefined) {
    if (typeof signaturesEnabled !== 'boolean') {
      throw channelError(400, 'signaturesEnabled must be boolean', 'INVALID_CHANNEL_SETTINGS');
    }
    channelSet.signaturesEnabled = signaturesEnabled;
  }
  if (showAuthorProfiles !== undefined) {
    if (typeof showAuthorProfiles !== 'boolean') {
      throw channelError(400, 'showAuthorProfiles must be boolean', 'INVALID_CHANNEL_SETTINGS');
    }
    channelSet.showAuthorProfiles = showAuthorProfiles;
  }
  if (!Object.keys(conversationSet).length && !Object.keys(channelSet).length) {
    throw channelError(400, 'No channel changes were supplied', 'EMPTY_CHANNEL_UPDATE');
  }

  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageChannel' });
    const channel = await Channel.findOneAndUpdate(
      { _id: context.channel._id, status: 'active', version },
      {
        ...(Object.keys(channelSet).length ? { $set: channelSet } : {}),
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true }
    );
    if (!channel) {
      throw channelError(409, 'Channel changed on another device', 'CHANNEL_VERSION_CONFLICT');
    }
    const conversation = Object.keys(conversationSet).length
      ? await Conversation.findOneAndUpdate(
        { _id: context.conversation._id, type: 'channel', status: 'active' },
        { $set: conversationSet },
        { returnDocument: 'after', session, runValidators: true }
      )
      : context.conversation;
    if (!conversation) {
      throw channelError(409, 'Channel conversation changed', 'CHANNEL_STATE_MISMATCH');
    }
    return serializeChannel({
      channel,
      conversation,
      membership: context.membership,
      administrator: context.administrator,
    });
  });
};

const addChannelSubscriber = async ({ channelKey, actorUserId, targetUserId }) => {
  requireFeature();
  const safeTargetId = new mongoose.Types.ObjectId(normalizeObjectId(targetUserId, 'subscriber'));
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageSubscribers' });
    const target = await User.findOne({
      _id: safeTargetId,
      isActive: { $ne: false },
    }).select('_id').session(session).lean();
    if (!target) throw channelError(404, 'Subscriber account not found', 'USER_NOT_FOUND');

    const existing = await ConversationMember.findOne({
      conversation: context.conversation._id,
      user: safeTargetId,
    }).session(session);
    if (existing?.status === 'active') return existing;
    if (existing?.status === 'banned') {
      throw channelError(409, 'Banned subscribers cannot be added', 'SUBSCRIBER_BANNED');
    }
    const channel = await Channel.findOneAndUpdate(
      {
        _id: context.channel._id,
        status: 'active',
        subscriberCount: { $lt: maxSubscribers() },
      },
      { $inc: { subscriberCount: 1 } },
      { returnDocument: 'after', session }
    );
    if (!channel) {
      throw channelError(409, 'Channel subscriber limit reached', 'CHANNEL_SUBSCRIBER_LIMIT');
    }
    const membership = await ConversationMember.findOneAndUpdate(
      { conversation: context.conversation._id, user: safeTargetId },
      {
        $setOnInsert: {
          conversation: context.conversation._id,
          user: safeTargetId,
        },
        $set: {
          role: 'subscriber',
          status: 'active',
          permissions: blankConversationPermissions(),
          permissionTemplate: 'custom',
          joinedAt: new Date(),
          historyStartSequence: 0,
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
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true, runValidators: true }
    );
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      at: membership.joinedAt,
      increments: { subscriberJoins: 1 },
      session,
    });
    return membership;
  });
};

const removeChannelSubscriber = async ({
  channelKey,
  actorUserId,
  targetUserId,
}) => {
  requireFeature();
  const safeTargetId = new mongoose.Types.ObjectId(normalizeObjectId(targetUserId, 'subscriber'));
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageSubscribers' });
    const membership = await ConversationMember.findOneAndUpdate(
      {
        conversation: context.conversation._id,
        user: safeTargetId,
        status: 'active',
        role: 'subscriber',
      },
      {
        $set: {
          status: 'removed',
          leftAt: new Date(),
          roleUpdatedAt: new Date(),
          roleUpdatedBy: context.userId,
        },
      },
      { returnDocument: 'after', session }
    );
    if (!membership) {
      throw channelError(404, 'Active subscriber not found', 'SUBSCRIBER_NOT_FOUND');
    }
    const channelUpdate = await Channel.updateOne(
      { _id: context.channel._id, subscriberCount: { $gt: 1 } },
      { $inc: { subscriberCount: -1 } },
      { session }
    );
    if (channelUpdate.modifiedCount !== 1) {
      throw channelError(409, 'Channel subscriber count is inconsistent', 'CHANNEL_COUNTER_MISMATCH');
    }
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      at: membership.leftAt,
      increments: { subscriberLeaves: 1 },
      session,
    });
    return membership;
  });
};

const leaveChannel = async ({ channelKey, userId }) => {
  requireFeature();
  const safeUserId = new mongoose.Types.ObjectId(normalizeObjectId(userId, 'subscriber'));
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: safeUserId,
      session,
    });
    if (context.membership.role !== 'subscriber') {
      throw channelError(
        409,
        'Owners and administrators must transfer or remove their role before leaving',
        'CHANNEL_ROLE_MUST_BE_REMOVED'
      );
    }
    const membership = await ConversationMember.findOneAndUpdate(
      {
        _id: context.membership._id,
        status: 'active',
        role: 'subscriber',
      },
      { $set: { status: 'left', leftAt: new Date() } },
      { returnDocument: 'after', session }
    );
    if (!membership) {
      throw channelError(409, 'Channel subscription changed', 'SUBSCRIPTION_CONFLICT');
    }
    const channelUpdate = await Channel.updateOne(
      { _id: context.channel._id, subscriberCount: { $gt: 1 } },
      { $inc: { subscriberCount: -1 } },
      { session }
    );
    if (channelUpdate.modifiedCount !== 1) {
      throw channelError(409, 'Channel subscriber count is inconsistent', 'CHANNEL_COUNTER_MISMATCH');
    }
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      at: membership.leftAt,
      increments: { subscriberLeaves: 1 },
      session,
    });
    return membership;
  });
};

const addChannelAdministrator = async ({
  channelKey,
  actorUserId,
  targetUserId,
  template = 'publisher',
  permissions = null,
  customTitle = '',
}) => {
  requireFeature();
  const safeTargetId = new mongoose.Types.ObjectId(normalizeObjectId(targetUserId, 'administrator'));
  const safePermissions = normalizeChannelPermissions({ template, overrides: permissions });
  const safeCustomTitle = normalizeCustomTitle(customTitle);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    requireChannelOwner(context);
    if (idsEqual(safeTargetId, context.userId)) {
      throw channelError(409, 'The owner already has every channel permission', 'OWNER_ALREADY_ADMIN');
    }
    const membership = await ConversationMember.findOne({
      conversation: context.conversation._id,
      user: safeTargetId,
      status: 'active',
      role: 'subscriber',
    }).session(session);
    if (!membership) {
      throw channelError(409, 'The administrator must be an active subscriber', 'ADMIN_SUBSCRIPTION_REQUIRED');
    }
    const current = await ChannelAdministrator.findOne({
      channel: context.channel._id,
      user: safeTargetId,
    }).session(session);
    if (current?.status === 'active') {
      throw channelError(409, 'This subscriber is already an administrator', 'ADMIN_ALREADY_ACTIVE');
    }
    const channel = await Channel.findOneAndUpdate(
      {
        _id: context.channel._id,
        status: 'active',
        administratorCount: { $lt: maxAdministrators() },
      },
      { $inc: { administratorCount: 1 } },
      { returnDocument: 'after', session }
    );
    if (!channel) {
      throw channelError(409, 'Channel administrator limit reached', 'CHANNEL_ADMIN_LIMIT');
    }
    const administrator = await ChannelAdministrator.findOneAndUpdate(
      { channel: context.channel._id, user: safeTargetId },
      {
        $setOnInsert: {
          channel: context.channel._id,
          conversation: context.conversation._id,
          user: safeTargetId,
        },
        $set: {
          role: 'admin',
          status: 'active',
          customTitle: safeCustomTitle,
          permissions: safePermissions,
          addedBy: context.userId,
          removedBy: null,
          removedAt: null,
        },
        ...(current ? { $inc: { version: 1 } } : {}),
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true, runValidators: true }
    );
    const roleUpdate = await ConversationMember.updateOne(
      { _id: membership._id, status: 'active', role: 'subscriber' },
      {
        $set: {
          role: 'admin',
          roleUpdatedAt: new Date(),
          roleUpdatedBy: context.userId,
        },
      },
      { session }
    );
    if (roleUpdate.modifiedCount !== 1) {
      throw channelError(409, 'Subscriber role changed', 'SUBSCRIPTION_CONFLICT');
    }
    return administrator;
  });
};

const updateChannelAdministrator = async ({
  channelKey,
  actorUserId,
  targetUserId,
  template = 'publisher',
  permissions = null,
  customTitle = '',
  expectedVersion,
}) => {
  requireFeature();
  const safeTargetId = new mongoose.Types.ObjectId(normalizeObjectId(targetUserId, 'administrator'));
  const safePermissions = normalizeChannelPermissions({ template, overrides: permissions });
  const safeCustomTitle = normalizeCustomTitle(customTitle);
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    requireChannelOwner(context);
    const administrator = await ChannelAdministrator.findOneAndUpdate(
      {
        channel: context.channel._id,
        user: safeTargetId,
        role: 'admin',
        status: 'active',
        version,
      },
      {
        $set: {
          permissions: safePermissions,
          customTitle: safeCustomTitle,
          addedBy: context.userId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true }
    );
    if (!administrator) {
      throw channelError(409, 'Administrator changed on another device', 'CHANNEL_ADMIN_VERSION_CONFLICT');
    }
    return administrator;
  });
};

const removeChannelAdministrator = async ({
  channelKey,
  actorUserId,
  targetUserId,
  expectedVersion,
}) => {
  requireFeature();
  const safeTargetId = new mongoose.Types.ObjectId(normalizeObjectId(targetUserId, 'administrator'));
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    requireChannelOwner(context);
    const administrator = await ChannelAdministrator.findOneAndUpdate(
      {
        channel: context.channel._id,
        user: safeTargetId,
        role: 'admin',
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'removed',
          removedBy: context.userId,
          removedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!administrator) {
      throw channelError(409, 'Administrator changed on another device', 'CHANNEL_ADMIN_VERSION_CONFLICT');
    }
    const roleUpdate = await ConversationMember.updateOne(
      {
        conversation: context.conversation._id,
        user: safeTargetId,
        status: 'active',
        role: 'admin',
      },
      {
        $set: {
          role: 'subscriber',
          roleUpdatedAt: new Date(),
          roleUpdatedBy: context.userId,
        },
      },
      { session }
    );
    if (roleUpdate.modifiedCount !== 1) {
      throw channelError(409, 'Administrator subscription is inconsistent', 'CHANNEL_ADMIN_STATE_MISMATCH');
    }
    const channelUpdate = await Channel.updateOne(
      { _id: context.channel._id, administratorCount: { $gt: 1 } },
      { $inc: { administratorCount: -1 } },
      { session }
    );
    if (channelUpdate.modifiedCount !== 1) {
      throw channelError(409, 'Channel administrator count is inconsistent', 'CHANNEL_COUNTER_MISMATCH');
    }
    return administrator;
  });
};

const listChannelSubscribers = async ({
  channelKey,
  actorUserId,
  cursor = null,
  limit = 50,
}) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId: actorUserId });
  assertChannelPermission({ context, permission: 'manageSubscribers' });
  const afterId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit);
  const rows = await ConversationMember.find({
    conversation: context.conversation._id,
    status: 'active',
    ...(afterId ? { _id: { $gt: afterId } } : {}),
  })
    .sort({ _id: 1 })
    .limit(pageLimit + 1)
    .select('user role joinedAt notificationLevel')
    .populate({ path: 'user', select: '_id username fullName profileImage' })
    .lean();
  const hasMore = rows.length > pageLimit;
  const subscribers = rows.slice(0, pageLimit);
  return {
    subscribers,
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(subscribers[subscribers.length - 1]._id) : null,
    },
  };
};

const listChannelAdministrators = async ({
  channelKey,
  userId,
  cursor = null,
  limit = 50,
}) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const afterId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit, 25, 100);
  const rows = await ChannelAdministrator.find({
    channel: context.channel._id,
    status: 'active',
    ...(afterId ? { _id: { $gt: afterId } } : {}),
  })
    .sort({ _id: 1 })
    .limit(pageLimit + 1)
    .populate({ path: 'user', select: '_id username fullName profileImage' })
    .lean();
  const canViewPermissions = context.administrator?.role === 'owner';
  const hasMore = rows.length > pageLimit;
  const administrators = rows.slice(0, pageLimit).map(row => ({
    id: row._id,
    user: row.user,
    role: row.role,
    customTitle: row.customTitle,
    version: row.version,
    ...(canViewPermissions ? { permissions: row.permissions } : {}),
  }));
  return {
    administrators,
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(rows[pageLimit - 1]._id) : null,
    },
  };
};

const listMyChannels = async ({ userId, cursor = null, limit = 30 }) => {
  requireFeature();
  const safeUserId = new mongoose.Types.ObjectId(normalizeObjectId(userId, 'user'));
  const beforeId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit, 30, 100);
  const pipeline = [
    {
      $match: {
        user: safeUserId,
        status: 'active',
        role: { $in: ['owner', 'admin', 'subscriber'] },
        ...(beforeId ? { _id: { $lt: beforeId } } : {}),
      },
    },
    { $sort: { _id: -1 } },
    {
      $lookup: {
        from: 'conversations',
        localField: 'conversation',
        foreignField: '_id',
        as: 'conversationRecord',
      },
    },
    { $unwind: '$conversationRecord' },
    {
      $match: {
        'conversationRecord.type': 'channel',
        'conversationRecord.status': 'active',
      },
    },
    {
      $lookup: {
        from: 'channels',
        localField: 'conversation',
        foreignField: 'conversation',
        as: 'channelRecord',
      },
    },
    { $unwind: '$channelRecord' },
    { $match: { 'channelRecord.status': 'active' } },
    { $limit: pageLimit + 1 },
  ];
  const rows = await ConversationMember.aggregate(pipeline);
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    channels: page.map(row => serializeChannel({
      channel: row.channelRecord,
      conversation: row.conversationRecord,
      membership: row,
    })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]._id) : null,
    },
  };
};

const assertUserOwnsNoChannels = async ({ userId }) => {
  const safeUserId = new mongoose.Types.ObjectId(normalizeObjectId(userId, 'user'));
  const owned = await Channel.findOne({
    owner: safeUserId,
    status: { $in: ['active', 'archived'] },
  }).select('_id key').lean();
  if (owned) {
    throw channelError(
      409,
      'Transfer or delete owned channels before deleting this account',
      'CHANNEL_OWNERSHIP_TRANSFER_REQUIRED'
    );
  }
};

const removeUserFromChannels = async ({ userId }) => {
  const safeUserId = new mongoose.Types.ObjectId(normalizeObjectId(userId, 'user'));
  let lastId = null;
  while (true) {
    const memberships = await ConversationMember.find({
      user: safeUserId,
      status: 'active',
      role: { $in: ['admin', 'subscriber'] },
      ...(lastId ? { _id: { $gt: lastId } } : {}),
    })
      .sort({ _id: 1 })
      .limit(100)
      .select('_id conversation role')
      .lean();
    if (!memberships.length) break;
    for (const membership of memberships) {
      await runChannelTransaction(async session => {
        const channel = await Channel.findOne({
          conversation: membership.conversation,
          status: { $in: ['active', 'archived'] },
        }).session(session);
        if (!channel) return;
        const current = await ConversationMember.findOne({
          _id: membership._id,
          user: safeUserId,
          status: 'active',
          role: { $in: ['admin', 'subscriber'] },
        }).session(session);
        if (!current) return;
        if (current.role === 'admin') {
          await ChannelAdministrator.updateOne(
            {
              channel: channel._id,
              user: safeUserId,
              role: 'admin',
              status: 'active',
            },
            {
              $set: {
                status: 'removed',
                removedBy: safeUserId,
                removedAt: new Date(),
              },
              $inc: { version: 1 },
            },
            { session }
          );
        }
        const leftAt = new Date();
        await ConversationMember.updateOne(
          { _id: current._id, status: 'active' },
          { $set: { status: 'left', leftAt } },
          { session }
        );
        const update = {
          $inc: {
            subscriberCount: -1,
            ...(current.role === 'admin' ? { administratorCount: -1 } : {}),
          },
        };
        const channelUpdate = await Channel.updateOne(
          {
            _id: channel._id,
            subscriberCount: { $gt: 1 },
            ...(current.role === 'admin' ? { administratorCount: { $gt: 1 } } : {}),
          },
          update,
          { session }
        );
        if (channelUpdate.modifiedCount !== 1) {
          throw channelError(409, 'Channel counters are inconsistent', 'CHANNEL_COUNTER_MISMATCH');
        }
        await incrementChannelAnalytics({
          channelId: channel._id,
          conversationId: membership.conversation,
          at: leftAt,
          increments: { subscriberLeaves: 1 },
          session,
        });
      });
    }
    lastId = memberships[memberships.length - 1]._id;
    if (memberships.length < 100) break;
  }
};

module.exports = {
  addChannelAdministrator,
  addChannelSubscriber,
  assertChannelPermission,
  assertUserOwnsNoChannels,
  createChannel,
  getChannel,
  getChannelContext,
  leaveChannel,
  listChannelAdministrators,
  listChannelSubscribers,
  listMyChannels,
  normalizeChannelKey,
  removeChannelAdministrator,
  removeChannelSubscriber,
  removeUserFromChannels,
  runChannelTransaction,
  updateChannel,
  updateChannelAdministrator,
};
