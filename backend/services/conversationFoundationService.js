const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const { buildDirectConversationKey, buildSavedConversationKey, normalizeObjectId } = require('../utils/conversationIdentity');

const ACTIVE_MEMBER = 'active';

const toObjectId = (value, label) => new mongoose.Types.ObjectId(normalizeObjectId(value, label));

const membershipUpsert = ({ conversationId, userId, role = 'member' }) => ({
  filter: { conversation: conversationId, user: userId },
  update: {
    $setOnInsert: {
      conversation: conversationId,
      user: userId,
      joinedAt: new Date(),
    },
    $set: { role, status: ACTIVE_MEMBER, leftAt: null },
  },
  upsert: true,
  setDefaultsOnInsert: true,
});

const upsertMembership = async ({ session, ...member }) => {
  const { filter, update, ...options } = membershipUpsert(member);
  return ConversationMember.findOneAndUpdate(filter, update, { ...options, returnDocument: 'after', session });
};

const ensureDirectConversation = async ({ leftUserId, rightUserId, session = null, repairMemberships = true }) => {
  const left = toObjectId(leftUserId, 'direct participant');
  const right = toObjectId(rightUserId, 'direct participant');
  const directKey = buildDirectConversationKey(left, right);

  if (!repairMemberships) {
    const existing = await Conversation.findOne({ directKey, status: ACTIVE_MEMBER }).session(session);
    if (existing) return existing;
  }

  const conversation = await Conversation.findOneAndUpdate(
    { directKey },
    {
      $setOnInsert: {
        type: 'direct',
        status: 'active',
        visibility: 'private',
        directKey,
        createdBy: left,
      },
    },
    { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
  );

  await upsertMembership({ conversationId: conversation._id, userId: left, session });
  await upsertMembership({ conversationId: conversation._id, userId: right, session });

  return conversation;
};

const ensureSavedConversation = async ({ userId, session = null }) => {
  const ownerId = toObjectId(userId, 'saved-message owner');
  const directKey = buildSavedConversationKey(ownerId);
  const conversation = await Conversation.findOneAndUpdate(
    { directKey },
    {
      $setOnInsert: {
        type: 'saved',
        status: 'active',
        visibility: 'private',
        directKey,
        createdBy: ownerId,
        title: 'Saved Messages',
      },
    },
    { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
  );

  if (conversation.type !== 'saved' || conversation.status !== 'active' || String(conversation.createdBy) !== String(ownerId)) {
    throw Object.assign(new Error('Saved conversation is unavailable'), { statusCode: 404 });
  }
  await upsertMembership({ conversationId: conversation._id, userId: ownerId, role: 'owner', session });
  return conversation;
};

const ensureGroupConversation = async ({
  groupId,
  session = null,
  refreshFromLegacy = true,
  repairMemberships = true,
}) => {
  const legacyGroupId = toObjectId(groupId, 'group');
  if (!refreshFromLegacy) {
    const existing = await Conversation.findOne({ legacyGroup: legacyGroupId, status: ACTIVE_MEMBER }).session(session);
    if (existing) return existing;
  }
  const group = await Group.findById(legacyGroupId).select(
    'name description createdBy owner members admins coAdmins settings visibility publicUsername historyVisibility contentProtectionEnabled discoveryVersion'
  ).session(session);
  if (!group) {
    const error = new Error('Group not found');
    error.statusCode = 404;
    throw error;
  }

  const conversation = await Conversation.findOneAndUpdate(
    { legacyGroup: legacyGroupId },
    {
      $setOnInsert: {
        type: 'group',
        status: 'active',
        legacyGroup: legacyGroupId,
        createdBy: group.createdBy,
      },
      $set: {
        title: group.name,
        description: group.description || '',
        owner: group.owner || group.createdBy,
        visibility: group.visibility || 'private',
        publicUsername: group.publicUsername || null,
        historyVisibility: group.historyVisibility || 'all',
        contentProtectionEnabled: group.contentProtectionEnabled === true,
        discoveryVersion: Math.max(0, Number(group.discoveryVersion) || 0),
        settings: group.settings || {},
      },
    },
    { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
  );

  const adminIds = new Set((group.admins || []).map(String));
  const coAdminIds = new Set((group.coAdmins || []).map(String));
  const ownerId = String(group.owner || group.createdBy);
  if (repairMemberships && group.members?.length) {
    const operations = group.members.map(userId => {
      const id = String(userId);
      const role = id === ownerId
        ? 'owner'
        : (adminIds.has(id) || coAdminIds.has(id) ? 'admin' : 'member');
      return { updateOne: membershipUpsert({ conversationId: conversation._id, userId, role }) };
    });
    await ConversationMember.bulkWrite(operations, { ordered: true, session });
  }

  return conversation;
};

const requireActiveConversationMember = async ({ conversationId, userId, session = null }) => {
  const membership = await ConversationMember.findOne({
    conversation: toObjectId(conversationId, 'conversation'),
    user: toObjectId(userId, 'user'),
    status: ACTIVE_MEMBER,
  }).session(session);

  if (!membership) {
    const error = new Error('Not an active member of this conversation');
    error.statusCode = 403;
    throw error;
  }
  return membership;
};

const allocateConversationSequence = async ({ conversationId, session = null }) => {
  const conversation = await Conversation.findOneAndUpdate(
    { _id: toObjectId(conversationId, 'conversation'), status: 'active' },
    { $inc: { lastSequence: 1 } },
    { returnDocument: 'after', session }
  ).select('lastSequence');

  if (!conversation) {
    const error = new Error('Active conversation not found');
    error.statusCode = 404;
    throw error;
  }
  return conversation.lastSequence;
};

module.exports = {
  allocateConversationSequence,
  ensureDirectConversation,
  ensureGroupConversation,
  ensureSavedConversation,
  requireActiveConversationMember,
  upsertMembership,
};
