#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentReport = require('../models/GroupContentReport');
const GroupModeratorNote = require('../models/GroupModeratorNote');
const GroupServiceEvent = require('../models/GroupServiceEvent');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-audit-foundation');
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const actionRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_ACTION_RETENTION_REVIEW_DAYS) || 365)
);
const reportRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_REPORT_RETENTION_REVIEW_DAYS) || 365)
);
const noteRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_NOTE_RETENTION_REVIEW_DAYS) || 180)
);

const aggregateCount = async (model, pipeline) => {
  const [result] = await model.aggregate([...pipeline, { $count: 'count' }])
    .option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};
const duplicateCount = (model, field) => aggregateCount(model, [
  { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  { $match: { _id: { $ne: null }, count: { $gt: 1 } } },
]);
const orphanCount = (model, extraLookups = [], extraConditions = []) => aggregateCount(model, [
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
  ...extraLookups,
  {
    $match: {
      $or: [
        { conversationRecord: { $size: 0 } },
        { groupRecord: { $size: 0 } },
        ...extraConditions,
      ],
    },
  },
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

const scan = async () => {
  const now = new Date();
  const report = {
    actionsScanned: await GroupAdminAction.countDocuments({}).maxTimeMS(maxTimeMs),
    duplicateActionIds: await duplicateCount(GroupAdminAction, 'actionId'),
    actionOrphans: await orphanCount(GroupAdminAction),
    actionsMissingRetentionReview: await GroupAdminAction.countDocuments({
      retentionReviewAt: { $exists: false },
    }).maxTimeMS(maxTimeMs),
    actionsDueRetentionReview: await GroupAdminAction.countDocuments({
      retentionReviewAt: { $lte: now },
    }).maxTimeMS(maxTimeMs),
    nonCurrentActionReasons: await nonCurrentEncryptedCount(
      'groupadminactions',
      ['privateReasonEncrypted']
    ),
    eventsScanned: await GroupServiceEvent.countDocuments({}).maxTimeMS(maxTimeMs),
    duplicateEventIds: await duplicateCount(GroupServiceEvent, 'eventId'),
    duplicateEventActions: await duplicateCount(GroupServiceEvent, 'sourceAction'),
    eventOrphans: await orphanCount(
      GroupServiceEvent,
      [{
        $lookup: {
          from: 'groupadminactions',
          localField: 'sourceAction',
          foreignField: '_id',
          as: 'actionRecord',
        },
      }],
      [{ actionRecord: { $size: 0 } }]
    ),
    reportsScanned: await GroupContentReport.countDocuments({}).maxTimeMS(maxTimeMs),
    duplicateReportDedupeKeys: await aggregateCount(GroupContentReport, [
      {
        $group: {
          _id: { reporter: '$reporter', dedupeKey: '$dedupeKey' },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]),
    reportOrphans: await orphanCount(GroupContentReport),
    reportsMissingRetentionReview: await GroupContentReport.countDocuments({
      retentionReviewAt: { $exists: false },
    }).maxTimeMS(maxTimeMs),
    reportsDueRetentionReview: await GroupContentReport.countDocuments({
      retentionReviewAt: { $lte: now },
    }).maxTimeMS(maxTimeMs),
    nonCurrentReportSecrets: await nonCurrentEncryptedCount(
      'groupcontentreports',
      ['detailsEncrypted', 'resolutionReasonEncrypted']
    ),
    forbiddenReportEvidenceFields: await mongoose.connection.db
      .collection('groupcontentreports')
      .countDocuments({
        $or: [
          { 'evidence.content': { $exists: true } },
          { 'evidence.text': { $exists: true } },
          { 'evidence.token': { $exists: true } },
          { 'evidence.inviteToken': { $exists: true } },
        ],
      }, { maxTimeMS: maxTimeMs }),
    notesScanned: await GroupModeratorNote.countDocuments({}).maxTimeMS(maxTimeMs),
    noteOrphans: await orphanCount(GroupModeratorNote),
    notesMissingRetentionReview: await GroupModeratorNote.countDocuments({
      retentionReviewAt: { $exists: false },
    }).maxTimeMS(maxTimeMs),
    notesDueRetentionReview: await GroupModeratorNote.countDocuments({
      retentionReviewAt: { $lte: now },
    }).maxTimeMS(maxTimeMs),
    nonCurrentNoteBodies: await nonCurrentEncryptedCount(
      'groupmoderatornotes',
      ['bodyEncrypted']
    ),
  };
  return report;
};

const structuralIssueCount = report => (
  report.duplicateActionIds
  + report.actionOrphans
  + report.nonCurrentActionReasons
  + report.duplicateEventIds
  + report.duplicateEventActions
  + report.eventOrphans
  + report.duplicateReportDedupeKeys
  + report.reportOrphans
  + report.nonCurrentReportSecrets
  + report.forbiddenReportEvidenceFields
  + report.noteOrphans
  + report.nonCurrentNoteBodies
);

const addDaysExpression = days => ({
  $add: [
    { $ifNull: ['$createdAt', '$$NOW'] },
    days * 24 * 60 * 60 * 1000,
  ],
});

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-audit-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_AUDIT_ENABLED before migration execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && structuralIssueCount(audit) > 0) {
    throw new Error('Execution blocked: resolve structural or encryption audit inconsistencies');
  }

  const migrated = {
    actionRetentionReview: 0,
    reportRetentionReview: 0,
    noteRetentionReview: 0,
    recordsDeleted: 0,
  };
  if (execute) {
    const [actions, reports, notes] = await Promise.all([
      GroupAdminAction.updateMany(
        { retentionReviewAt: { $exists: false } },
        [{ $set: { retentionReviewAt: addDaysExpression(actionRetentionDays) } }],
        { updatePipeline: true, maxTimeMS: maxTimeMs }
      ),
      GroupContentReport.updateMany(
        { retentionReviewAt: { $exists: false } },
        [{ $set: { retentionReviewAt: addDaysExpression(reportRetentionDays) } }],
        { updatePipeline: true, maxTimeMS: maxTimeMs }
      ),
      GroupModeratorNote.updateMany(
        { retentionReviewAt: { $exists: false } },
        [{ $set: { retentionReviewAt: addDaysExpression(noteRetentionDays) } }],
        { updatePipeline: true, maxTimeMS: maxTimeMs }
      ),
    ]);
    migrated.actionRetentionReview = actions.modifiedCount;
    migrated.reportRetentionReview = reports.modifiedCount;
    migrated.noteRetentionReview = notes.modifiedCount;
  }

  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...audit,
    migrated,
  }));
};

run()
  .catch(error => {
    console.error(`[group-audit-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
