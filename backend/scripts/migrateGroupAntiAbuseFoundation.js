#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const ConversationMember = require('../models/ConversationMember');
const GroupContentPolicyRule = require('../models/GroupContentPolicyRule');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const GroupPolicyIncident = require('../models/GroupPolicyIncident');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-anti-abuse-foundation');
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxRules = Math.max(
  1,
  Math.min(1000, Number(process.env.CHAT_GROUP_POLICY_MAX_RULES) || 200)
);

const aggregateCount = async (model, pipeline) => {
  const [result] = await model.aggregate([...pipeline, { $count: 'count' }])
    .option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};
const duplicateCount = (model, key) => aggregateCount(model, [
  { $group: { _id: key, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]);
const nonCurrentEncryptedCount = async (collection, fields) => (
  mongoose.connection.db.collection(collection).countDocuments({
    $or: fields.map(field => ({
      [field]: {
        $exists: true,
        $type: 'string',
        $ne: '',
        $not: /^enc:v2:/,
      },
    })),
  }, { maxTimeMS: maxTimeMs })
);

const scan = async () => ({
  groupConversationsScanned: await Conversation.countDocuments({
    type: 'group',
  }).maxTimeMS(maxTimeMs),
  policiesScanned: await ConversationGroupPolicy.countDocuments({}).maxTimeMS(maxTimeMs),
  groupsMissingPolicy: await aggregateCount(Conversation, [
    { $match: { type: 'group', status: 'active' } },
    {
      $lookup: {
        from: 'conversationgrouppolicies',
        localField: '_id',
        foreignField: 'conversation',
        as: 'policyRecord',
      },
    },
    { $match: { policyRecord: { $size: 0 } } },
  ]),
  duplicateConversationPolicies: await duplicateCount(
    ConversationGroupPolicy,
    '$conversation'
  ),
  duplicateLegacyGroupPolicies: await duplicateCount(
    ConversationGroupPolicy,
    '$legacyGroup'
  ),
  policyOrphans: await aggregateCount(ConversationGroupPolicy, [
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
        from: 'groups',
        localField: 'legacyGroup',
        foreignField: '_id',
        as: 'groupRecord',
      },
    },
    {
      $match: {
        $or: [
          { conversationRecord: { $size: 0 } },
          { groupRecord: { $size: 0 } },
          { 'conversationRecord.0.type': { $ne: 'group' } },
        ],
      },
    },
  ]),
  policyProjectionMismatches: await aggregateCount(ConversationGroupPolicy, [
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
        $expr: { $ne: ['$legacyGroup', '$conversationRecord.legacyGroup'] },
      },
    },
  ]),
  invalidPolicySettings: await ConversationGroupPolicy.countDocuments({
    $or: [
      { version: { $lt: 0 } },
      { slowModeSeconds: { $lt: 0 } },
      { slowModeSeconds: { $gt: 86400 } },
      { floodWindowSeconds: { $lt: 1 } },
      { floodWindowSeconds: { $gt: 3600 } },
      { floodMaxMessages: { $lt: 0 } },
      { floodMaxMessages: { $gt: 1000 } },
      { newMemberRestrictionSeconds: { $lt: 0 } },
      { newMemberRestrictionSeconds: { $gt: 30 * 24 * 60 * 60 } },
      { minimumAccountAgeSeconds: { $lt: 0 } },
      { minimumAccountAgeSeconds: { $gt: 365 * 24 * 60 * 60 } },
      { linkMode: { $nin: ['allow', 'block_all', 'allowlist', 'blocklist'] } },
    ],
  }).maxTimeMS(maxTimeMs),
  sendStatesScanned: await GroupMemberSendState.countDocuments({}).maxTimeMS(maxTimeMs),
  activeMembershipsMissingSendState: await aggregateCount(ConversationMember, [
    { $match: { status: 'active' } },
    {
      $lookup: {
        from: 'conversations',
        localField: 'conversation',
        foreignField: '_id',
        as: 'conversationRecord',
      },
    },
    { $match: { 'conversationRecord.0.type': 'group' } },
    {
      $lookup: {
        from: 'groupmembersendstates',
        let: { conversationId: '$conversation', userId: '$user' },
        pipeline: [{
          $match: {
            $expr: {
              $and: [
                { $eq: ['$conversation', '$$conversationId'] },
                { $eq: ['$user', '$$userId'] },
              ],
            },
          },
        }],
        as: 'sendStateRecord',
      },
    },
    { $match: { sendStateRecord: { $size: 0 } } },
  ]),
  duplicateSendStates: await duplicateCount(
    GroupMemberSendState,
    { conversation: '$conversation', user: '$user' }
  ),
  sendStateOrphans: await aggregateCount(GroupMemberSendState, [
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
        from: 'users',
        localField: 'user',
        foreignField: '_id',
        as: 'userRecord',
      },
    },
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
              ],
            },
          },
        }],
        as: 'membershipRecord',
      },
    },
    {
      $match: {
        $or: [
          { conversationRecord: { $size: 0 } },
          { userRecord: { $size: 0 } },
          { membershipRecord: { $size: 0 } },
        ],
      },
    },
  ]),
  invalidSendStates: await GroupMemberSendState.countDocuments({
    $or: [
      { version: { $lt: 0 } },
      { windowCount: { $lt: 0 } },
    ],
  }).maxTimeMS(maxTimeMs),
  rulesScanned: await GroupContentPolicyRule.countDocuments({}).maxTimeMS(maxTimeMs),
  duplicateActiveRules: await aggregateCount(GroupContentPolicyRule, [
    { $match: { status: 'active' } },
    {
      $group: {
        _id: {
          conversation: '$conversation',
          kind: '$kind',
          valueHash: '$valueHash',
        },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]),
  ruleOrphans: await aggregateCount(GroupContentPolicyRule, [
    {
      $lookup: {
        from: 'conversationgrouppolicies',
        localField: 'conversation',
        foreignField: 'conversation',
        as: 'policyRecord',
      },
    },
    { $match: { policyRecord: { $size: 0 } } },
  ]),
  invalidRuleHashes: await GroupContentPolicyRule.countDocuments({
    valueHash: { $not: /^[a-f0-9]{64}$/ },
  }).maxTimeMS(maxTimeMs),
  nonCurrentRuleValues: await nonCurrentEncryptedCount(
    'groupcontentpolicyrules',
    ['valueEncrypted']
  ),
  forbiddenRulePlaintextFields: await mongoose.connection.db
    .collection('groupcontentpolicyrules')
    .countDocuments({
      $or: [
        { value: { $exists: true } },
        { keyword: { $exists: true } },
        { domain: { $exists: true } },
      ],
    }, { maxTimeMS: maxTimeMs }),
  conversationsOverRuleLimit: await aggregateCount(GroupContentPolicyRule, [
    { $match: { status: 'active' } },
    { $group: { _id: '$conversation', count: { $sum: 1 } } },
    { $match: { count: { $gt: maxRules } } },
  ]),
  incidentsScanned: await GroupPolicyIncident.countDocuments({}).maxTimeMS(maxTimeMs),
  duplicateIncidentMessages: await duplicateCount(GroupPolicyIncident, '$message'),
  incidentOrphans: await aggregateCount(GroupPolicyIncident, [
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
        from: 'messages',
        localField: 'message',
        foreignField: '_id',
        as: 'messageRecord',
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'sender',
        foreignField: '_id',
        as: 'senderRecord',
      },
    },
    {
      $match: {
        $or: [
          { conversationRecord: { $size: 0 } },
          { messageRecord: { $size: 0 } },
          { senderRecord: { $size: 0 } },
        ],
      },
    },
  ]),
  nonCurrentIncidentReasons: await nonCurrentEncryptedCount(
    'grouppolicyincidents',
    ['resolutionReasonEncrypted']
  ),
  forbiddenIncidentContentFields: await mongoose.connection.db
    .collection('grouppolicyincidents')
    .countDocuments({
      $or: [
        { content: { $exists: true } },
        { text: { $exists: true } },
        { messageContent: { $exists: true } },
      ],
    }, { maxTimeMS: maxTimeMs }),
  incidentsDueRetentionReview: await GroupPolicyIncident.countDocuments({
    retentionReviewAt: { $lte: new Date() },
  }).maxTimeMS(maxTimeMs),
});

const structuralIssueCount = report => (
  report.duplicateConversationPolicies
  + report.duplicateLegacyGroupPolicies
  + report.policyOrphans
  + report.policyProjectionMismatches
  + report.invalidPolicySettings
  + report.duplicateSendStates
  + report.sendStateOrphans
  + report.invalidSendStates
  + report.duplicateActiveRules
  + report.ruleOrphans
  + report.invalidRuleHashes
  + report.nonCurrentRuleValues
  + report.forbiddenRulePlaintextFields
  + report.conversationsOverRuleLimit
  + report.duplicateIncidentMessages
  + report.incidentOrphans
  + report.nonCurrentIncidentReasons
  + report.forbiddenIncidentContentFields
);

const backfill = async () => {
  const conversations = await Conversation.find({
    type: 'group',
    status: 'active',
    legacyGroup: { $type: 'objectId' },
  }).select('_id legacyGroup').lean().maxTimeMS(maxTimeMs);
  let policies = 0;
  let sendStates = 0;
  for (const conversation of conversations) {
    const policyResult = await ConversationGroupPolicy.updateOne(
      { conversation: conversation._id },
      {
        $setOnInsert: {
          conversation: conversation._id,
          legacyGroup: conversation.legacyGroup,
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
      { upsert: true, maxTimeMS: maxTimeMs }
    );
    policies += policyResult.upsertedCount;
    const memberships = await ConversationMember.find({
      conversation: conversation._id,
      status: 'active',
    }).select('user').lean().maxTimeMS(maxTimeMs);
    if (memberships.length) {
      const result = await GroupMemberSendState.bulkWrite(
        memberships.map(membership => ({
          updateOne: {
            filter: {
              conversation: conversation._id,
              user: membership.user,
            },
            update: {
              $setOnInsert: {
                conversation: conversation._id,
                user: membership.user,
                lastMessageAt: null,
                windowStartedAt: null,
                windowCount: 0,
                version: 0,
              },
            },
            upsert: true,
          },
        })),
        { ordered: true }
      );
      sendStates += result.upsertedCount;
    }
  }
  return { policies, sendStates };
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-anti-abuse-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED before migration execution');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && structuralIssueCount(audit) > 0) {
    throw new Error('Execution blocked: resolve group anti-abuse structural inconsistencies');
  }
  const backfilled = execute ? await backfill() : { policies: 0, sendStates: 0 };
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...audit,
    migrated: {
      defaultPolicies: backfilled.policies,
      memberSendStates: backfilled.sendStates,
      policyRulesInferred: 0,
      incidentDecisionsInferred: 0,
      recordsDeleted: 0,
    },
  }));
};

run()
  .catch(error => {
    console.error(`[group-anti-abuse-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
