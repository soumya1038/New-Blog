#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupJoinRequest = require('../models/GroupJoinRequest');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-invite-foundation');
const batchSize = Math.max(
  10,
  Math.min(500, Number(process.env.CHAT_GROUP_MIGRATION_BATCH_SIZE) || 100)
);
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const countAggregate = async pipeline => {
  const [result] = await ConversationInviteLink.aggregate([
    ...pipeline,
    { $count: 'count' },
  ]).option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};
const countRequestAggregate = async pipeline => {
  const [result] = await GroupJoinRequest.aggregate([
    ...pipeline,
    { $count: 'count' },
  ]).option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};

const scan = async () => {
  const now = new Date();
  const report = {
    groupsScanned: 0,
    legacyInviteCodes: 0,
    groupsMissingConversation: 0,
    invitesScanned: 0,
    activeInvites: 0,
    revokedInvites: 0,
    invalidTokenHashes: 0,
    duplicateTokenHashes: 0,
    plaintextTokenFields: 0,
    orphanInvites: 0,
    expiredActiveInvites: 0,
    exhaustedActiveInvites: 0,
    requestsScanned: 0,
    pendingRequests: 0,
    expiredPendingRequests: 0,
    duplicatePendingRequests: 0,
    orphanRequests: 0,
    approvedMissingMembership: 0,
  };

  let cursor = null;
  while (true) {
    const groups = await Group.find(cursor ? { _id: { $gt: cursor } } : {})
      .select('_id inviteCode')
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!groups.length) break;
    report.groupsScanned += groups.length;
    report.legacyInviteCodes += groups.filter(group => Boolean(group.inviteCode)).length;
    const normalized = await Conversation.find({
      legacyGroup: { $in: groups.map(group => group._id) },
    })
      .select('legacyGroup')
      .lean()
      .maxTimeMS(maxTimeMs);
    const normalizedIds = new Set(normalized.map(item => String(item.legacyGroup)));
    report.groupsMissingConversation += groups.filter(
      group => !normalizedIds.has(String(group._id))
    ).length;
    cursor = groups[groups.length - 1]._id;
  }

  const invites = await ConversationInviteLink.find({})
    .select('+tokenHash status expiresAt maxUses useCount')
    .lean()
    .maxTimeMS(maxTimeMs);
  report.invitesScanned = invites.length;
  invites.forEach(invite => {
    if (invite.status === 'active') report.activeInvites += 1;
    if (invite.status === 'revoked') report.revokedInvites += 1;
    if (!/^[a-f0-9]{64}$/i.test(String(invite.tokenHash || ''))) {
      report.invalidTokenHashes += 1;
    }
    if (
      invite.status === 'active'
      && invite.expiresAt
      && new Date(invite.expiresAt) <= now
    ) {
      report.expiredActiveInvites += 1;
    }
    if (
      invite.status === 'active'
      && invite.maxUses
      && Number(invite.useCount) >= Number(invite.maxUses)
    ) {
      report.exhaustedActiveInvites += 1;
    }
  });

  const duplicateHashes = await ConversationInviteLink.aggregate([
    { $group: { _id: '$tokenHash', count: { $sum: 1 } } },
    { $match: { _id: { $ne: null }, count: { $gt: 1 } } },
    { $count: 'count' },
  ]).option({ maxTimeMS: maxTimeMs });
  report.duplicateTokenHashes = duplicateHashes[0]?.count || 0;
  report.plaintextTokenFields = await mongoose.connection.db
    .collection('conversationinvitelinks')
    .countDocuments({ token: { $exists: true } }, { maxTimeMS: maxTimeMs });
  report.orphanInvites = await countAggregate([
    {
      $lookup: {
        from: 'conversations',
        localField: 'conversation',
        foreignField: '_id',
        as: 'conversationRecord',
      },
    },
    { $match: { conversationRecord: { $size: 0 } } },
  ]);

  report.requestsScanned = await GroupJoinRequest.countDocuments({}).maxTimeMS(maxTimeMs);
  report.pendingRequests = await GroupJoinRequest.countDocuments({
    status: 'pending',
  }).maxTimeMS(maxTimeMs);
  report.expiredPendingRequests = await GroupJoinRequest.countDocuments({
    status: 'pending',
    requestExpiresAt: { $lte: now },
  }).maxTimeMS(maxTimeMs);
  report.duplicatePendingRequests = await countRequestAggregate([
    { $match: { status: 'pending' } },
    {
      $group: {
        _id: { conversation: '$conversation', user: '$user' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);
  report.orphanRequests = await countRequestAggregate([
    {
      $lookup: {
        from: 'conversations',
        localField: 'conversation',
        foreignField: '_id',
        as: 'conversationRecord',
      },
    },
    {
      $lookup: {
        from: 'conversationinvitelinks',
        localField: 'inviteLink',
        foreignField: '_id',
        as: 'inviteRecord',
      },
    },
    {
      $match: {
        $or: [
          { conversationRecord: { $size: 0 } },
          { inviteRecord: { $size: 0 } },
        ],
      },
    },
  ]);
  report.approvedMissingMembership = await countRequestAggregate([
    { $match: { status: 'approved' } },
    {
      $lookup: {
        from: 'conversationmembers',
        let: { conversationId: '$conversation', userId: '$user' },
        pipeline: [{
          $match: {
            $expr: {
              $and: [
                { $eq: ['$conversation', '$$conversationId'] },
                { $eq: ['$user', '$$userId'] },
                { $eq: ['$status', 'active'] },
              ],
            },
          },
        }],
        as: 'activeMembership',
      },
    },
    { $match: { activeMembership: { $size: 0 } } },
  ]);

  return report;
};

const structuralIssueCount = report => (
  report.groupsMissingConversation
  + report.invalidTokenHashes
  + report.duplicateTokenHashes
  + report.plaintextTokenFields
  + report.orphanInvites
  + report.duplicatePendingRequests
  + report.orphanRequests
  + report.approvedMissingMembership
);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-invite-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_INVITES_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_INVITES_ENABLED before migration execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && structuralIssueCount(audit) > 0) {
    throw new Error('Execution blocked: resolve structural invite and join-request inconsistencies');
  }

  let expiredRequestsMigrated = 0;
  if (execute && audit.expiredPendingRequests > 0) {
    const now = new Date();
    const result = await GroupJoinRequest.updateMany(
      { status: 'pending', requestExpiresAt: { $lte: now } },
      {
        $set: { status: 'expired', decidedAt: now },
        $inc: { version: 1 },
      },
      { maxTimeMS: maxTimeMs }
    );
    expiredRequestsMigrated = result.modifiedCount;
  }

  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...audit,
    expiredRequestsMigrated,
  }));
};

run()
  .catch(error => {
    console.error(`[group-invite-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
