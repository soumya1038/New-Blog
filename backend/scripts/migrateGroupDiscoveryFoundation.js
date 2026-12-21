#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const Group = require('../models/Group');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-discovery-foundation');
const batchSize = Math.max(
  10,
  Math.min(500, Number(process.env.CHAT_GROUP_MIGRATION_BATCH_SIZE) || 100)
);
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const normalizeVisibility = value => value === 'public' ? 'public' : 'private';
const normalizeHistory = value => value === 'new_members' ? 'new_members' : 'all';
const aggregateCount = async (model, pipeline) => {
  const [result] = await model.aggregate([...pipeline, { $count: 'count' }])
    .option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};

const scan = async () => {
  const now = new Date();
  const report = {
    groupsScanned: 0,
    groupsMissingConversation: 0,
    groupsMissingDiscoveryDefaults: 0,
    conversationsMissingDiscoveryDefaults: 0,
    projectionMismatches: 0,
    publicGroups: 0,
    publicGroupsMissingUsername: 0,
    privateGroupsWithUsername: 0,
    identitiesScanned: 0,
    activeIdentityMismatches: 0,
    duplicateUsernames: 0,
    duplicateSkeletons: 0,
    expiredRedirects: 0,
    membershipsScanned: 0,
    membershipsMissingHistoryBoundary: 0,
    invalidHistoryBoundaries: 0,
  };

  let cursor = null;
  while (true) {
    const groups = await Group.find(cursor ? { _id: { $gt: cursor } } : {})
      .select(
        '_id visibility publicUsername historyVisibility contentProtectionEnabled discoveryVersion'
      )
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!groups.length) break;
    report.groupsScanned += groups.length;
    const conversations = await Conversation.find({
      legacyGroup: { $in: groups.map(group => group._id) },
    })
      .select(
        '_id legacyGroup visibility publicUsername historyVisibility contentProtectionEnabled discoveryVersion'
      )
      .lean()
      .maxTimeMS(maxTimeMs);
    const conversationByGroup = new Map(
      conversations.map(conversation => [String(conversation.legacyGroup), conversation])
    );
    groups.forEach(group => {
      const conversation = conversationByGroup.get(String(group._id));
      if (!conversation) {
        report.groupsMissingConversation += 1;
        return;
      }
      const groupVisibility = normalizeVisibility(group.visibility);
      const conversationVisibility = normalizeVisibility(conversation.visibility);
      if (groupVisibility === 'public') report.publicGroups += 1;
      if (groupVisibility === 'public' && !group.publicUsername) {
        report.publicGroupsMissingUsername += 1;
      }
      if (groupVisibility === 'private' && group.publicUsername) {
        report.privateGroupsWithUsername += 1;
      }
      if (
        groupVisibility !== conversationVisibility
        || String(group.publicUsername || '') !== String(conversation.publicUsername || '')
        || normalizeHistory(group.historyVisibility) !== normalizeHistory(
          conversation.historyVisibility
        )
        || Boolean(group.contentProtectionEnabled) !== Boolean(
          conversation.contentProtectionEnabled
        )
        || Number(group.discoveryVersion || 0) !== Number(
          conversation.discoveryVersion || 0
        )
      ) {
        report.projectionMismatches += 1;
      }
    });
    cursor = groups[groups.length - 1]._id;
  }

  report.groupsMissingDiscoveryDefaults = await mongoose.connection.db
    .collection('groups')
    .countDocuments({
      $or: [
        { visibility: { $exists: false } },
        { historyVisibility: { $exists: false } },
        { contentProtectionEnabled: { $exists: false } },
        { discoveryVersion: { $exists: false } },
      ],
    }, { maxTimeMS: maxTimeMs });
  report.conversationsMissingDiscoveryDefaults = await mongoose.connection.db
    .collection('conversations')
    .countDocuments({
      type: 'group',
      $or: [
        { visibility: { $exists: false } },
        { historyVisibility: { $exists: false } },
        { contentProtectionEnabled: { $exists: false } },
        { discoveryVersion: { $exists: false } },
      ],
    }, { maxTimeMS: maxTimeMs });

  const identities = await ConversationPublicIdentity.find({})
    .select('conversation username skeleton status expiresAt')
    .lean()
    .maxTimeMS(maxTimeMs);
  report.identitiesScanned = identities.length;
  report.expiredRedirects = identities.filter(identity => (
    identity.status === 'redirect'
    && identity.expiresAt
    && new Date(identity.expiresAt) <= now
  )).length;
  const activeIdentities = identities.filter(identity => identity.status === 'active');
  if (activeIdentities.length) {
    const conversations = await Conversation.find({
      _id: { $in: activeIdentities.map(identity => identity.conversation) },
    })
      .select('_id visibility publicUsername publicUsernameSkeleton')
      .lean()
      .maxTimeMS(maxTimeMs);
    const byId = new Map(conversations.map(item => [String(item._id), item]));
    activeIdentities.forEach(identity => {
      const conversation = byId.get(String(identity.conversation));
      if (
        !conversation
        || conversation.visibility !== 'public'
        || conversation.publicUsername !== identity.username
        || conversation.publicUsernameSkeleton !== identity.skeleton
      ) {
        report.activeIdentityMismatches += 1;
      }
    });
  }
  report.duplicateUsernames = await aggregateCount(ConversationPublicIdentity, [
    { $group: { _id: '$username', count: { $sum: 1 } } },
    { $match: { _id: { $ne: null }, count: { $gt: 1 } } },
  ]);
  report.duplicateSkeletons = await aggregateCount(ConversationPublicIdentity, [
    { $group: { _id: '$skeleton', count: { $sum: 1 } } },
    { $match: { _id: { $ne: null }, count: { $gt: 1 } } },
  ]);

  report.membershipsScanned = await ConversationMember.countDocuments({})
    .maxTimeMS(maxTimeMs);
  report.membershipsMissingHistoryBoundary = await mongoose.connection.db
    .collection('conversationmembers')
    .countDocuments(
      { historyStartSequence: { $exists: false } },
      { maxTimeMS: maxTimeMs }
    );
  report.invalidHistoryBoundaries = await aggregateCount(ConversationMember, [
    { $match: { historyStartSequence: { $type: 'number' } } },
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
        $expr: {
          $or: [
            { $lt: ['$historyStartSequence', 0] },
            {
              $gt: [
                '$historyStartSequence',
                { $add: ['$conversationRecord.lastSequence', 1] },
              ],
            },
          ],
        },
      },
    },
  ]);

  return report;
};

const structuralIssueCount = report => (
  report.groupsMissingConversation
  + report.projectionMismatches
  + report.publicGroupsMissingUsername
  + report.privateGroupsWithUsername
  + report.activeIdentityMismatches
  + report.duplicateUsernames
  + report.duplicateSkeletons
  + report.invalidHistoryBoundaries
);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-discovery-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_DISCOVERY_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_DISCOVERY_ENABLED before migration execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && structuralIssueCount(audit) > 0) {
    throw new Error('Execution blocked: resolve structural public-discovery inconsistencies');
  }

  const migrated = {
    groupDefaults: 0,
    conversationDefaults: 0,
    membershipBoundaries: 0,
    expiredRedirectsDeleted: 0,
  };
  if (execute) {
    const [groups, conversations, memberships, redirects] = await Promise.all([
      Group.updateMany(
        {
          $or: [
            { visibility: { $exists: false } },
            { historyVisibility: { $exists: false } },
            { contentProtectionEnabled: { $exists: false } },
            { discoveryVersion: { $exists: false } },
          ],
        },
        [{
          $set: {
            visibility: { $ifNull: ['$visibility', 'private'] },
            historyVisibility: { $ifNull: ['$historyVisibility', 'all'] },
            contentProtectionEnabled: { $ifNull: ['$contentProtectionEnabled', false] },
            discoveryVersion: { $ifNull: ['$discoveryVersion', 0] },
          },
        }],
        { updatePipeline: true, maxTimeMS: maxTimeMs }
      ),
      Conversation.updateMany(
        {
          type: 'group',
          $or: [
            { visibility: { $exists: false } },
            { historyVisibility: { $exists: false } },
            { contentProtectionEnabled: { $exists: false } },
            { discoveryVersion: { $exists: false } },
          ],
        },
        [{
          $set: {
            visibility: { $ifNull: ['$visibility', 'private'] },
            historyVisibility: { $ifNull: ['$historyVisibility', 'all'] },
            contentProtectionEnabled: { $ifNull: ['$contentProtectionEnabled', false] },
            discoveryVersion: { $ifNull: ['$discoveryVersion', 0] },
          },
        }],
        { updatePipeline: true, maxTimeMS: maxTimeMs }
      ),
      ConversationMember.updateMany(
        { historyStartSequence: { $exists: false } },
        { $set: { historyStartSequence: 0 } },
        { maxTimeMS: maxTimeMs }
      ),
      ConversationPublicIdentity.deleteMany({
        status: 'redirect',
        expiresAt: { $lte: new Date() },
      }).maxTimeMS(maxTimeMs),
    ]);
    migrated.groupDefaults = groups.modifiedCount;
    migrated.conversationDefaults = conversations.modifiedCount;
    migrated.membershipBoundaries = memberships.modifiedCount;
    migrated.expiredRedirectsDeleted = redirects.deletedCount;
  }

  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...audit,
    migrated,
  }));
};

run()
  .catch(error => {
    console.error(`[group-discovery-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
