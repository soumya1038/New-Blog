#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationPin = require('../models/ConversationPin');
const Message = require('../models/Message');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-experience-foundation');
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const mediaKinds = [
  'image',
  'video',
  'audio',
  'voice',
  'video_note',
  'document',
  'gif',
  'sticker',
];

const aggregateCount = async (model, pipeline) => {
  const [result] = await model.aggregate([...pipeline, { $count: 'count' }])
    .option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};

const scan = async () => {
  const report = {
    groupConversationsScanned: await Conversation.countDocuments({
      type: 'group',
    }).maxTimeMS(maxTimeMs),
    conversationsMissingPinDefaults: await Conversation.countDocuments({
      type: 'group',
      $or: [
        { groupPinsVersion: { $exists: false } },
        { groupPinsCount: { $exists: false } },
      ],
    }).maxTimeMS(maxTimeMs),
    attentionsScanned: await ConversationAttention.countDocuments({}).maxTimeMS(maxTimeMs),
    duplicateAttentionRecords: await aggregateCount(ConversationAttention, [
      {
        $group: {
          _id: {
            conversation: '$conversation',
            message: '$message',
            user: '$user',
            kind: '$kind',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]),
    attentionOrphans: await aggregateCount(ConversationAttention, [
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
          localField: 'user',
          foreignField: '_id',
          as: 'userRecord',
        },
      },
      {
        $match: {
          $or: [
            { conversationRecord: { $size: 0 } },
            { messageRecord: { $size: 0 } },
            { userRecord: { $size: 0 } },
          ],
        },
      },
    ]),
    invalidAttentionSequences: await aggregateCount(ConversationAttention, [
      {
        $lookup: {
          from: 'messages',
          localField: 'message',
          foreignField: '_id',
          as: 'messageRecord',
        },
      },
      { $unwind: '$messageRecord' },
      {
        $match: {
          $expr: {
            $or: [
              { $ne: ['$conversation', '$messageRecord.conversation'] },
              { $ne: ['$sequence', '$messageRecord.sequence'] },
            ],
          },
        },
      },
    ]),
    sharedPinsScanned: await ConversationPin.countDocuments({
      scope: 'conversation',
    }).maxTimeMS(maxTimeMs),
    duplicateSharedPins: await aggregateCount(ConversationPin, [
      { $match: { scope: 'conversation' } },
      {
        $group: {
          _id: {
            conversation: '$conversation',
            message: '$message',
            scope: '$scope',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]),
    sharedPinOrphans: await aggregateCount(ConversationPin, [
      { $match: { scope: 'conversation' } },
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
        $match: {
          $or: [
            { conversationRecord: { $size: 0 } },
            { messageRecord: { $size: 0 } },
            { 'conversationRecord.0.type': { $ne: 'group' } },
            {
              $expr: {
                $and: [
                  { $gt: [{ $size: '$messageRecord' }, 0] },
                  {
                    $ne: [
                      '$conversation',
                      { $arrayElemAt: ['$messageRecord.conversation', 0] },
                    ],
                  },
                ],
              },
            },
          ],
        },
      },
    ]),
    pinCounterMismatches: await aggregateCount(Conversation, [
      { $match: { type: 'group' } },
      {
        $lookup: {
          from: 'conversationpins',
          let: { conversationId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$conversation', '$$conversationId'] },
                    { $eq: ['$scope', 'conversation'] },
                  ],
                },
              },
            },
            { $count: 'count' },
          ],
          as: 'pinCounts',
        },
      },
      {
        $match: {
          $expr: {
            $ne: [
              { $ifNull: ['$groupPinsCount', 0] },
              { $ifNull: [{ $arrayElemAt: ['$pinCounts.count', 0] }, 0] },
            ],
          },
        },
      },
    ]),
    messagesWithTooManyMentions: await aggregateCount(Message, [
      {
        $match: {
          $expr: {
            $gt: [
              { $size: { $ifNull: ['$mentionedUsers', []] } },
              50,
            ],
          },
        },
      },
    ]),
    messagesWithDuplicateMentions: await aggregateCount(Message, [
      {
        $match: {
          $expr: {
            $ne: [
              { $size: { $ifNull: ['$mentionedUsers', []] } },
              {
                $size: {
                  $setUnion: [{ $ifNull: ['$mentionedUsers', []] }, []],
                },
              },
            ],
          },
        },
      },
    ]),
    unsequencedGroupMedia: await Message.countDocuments({
      group: { $type: 'objectId' },
      type: { $in: mediaKinds },
      deletedForEveryone: { $ne: true },
      $or: [
        { conversation: { $not: { $type: 'objectId' } } },
        { sequence: { $not: { $type: 'number' } } },
      ],
    }).maxTimeMS(maxTimeMs),
  };
  return report;
};

const structuralIssueCount = report => (
  report.duplicateAttentionRecords
  + report.attentionOrphans
  + report.invalidAttentionSequences
  + report.duplicateSharedPins
  + report.sharedPinOrphans
  + report.messagesWithTooManyMentions
  + report.messagesWithDuplicateMentions
  + report.unsequencedGroupMedia
);

const backfillPinCounters = async () => {
  const conversations = await Conversation.find({ type: 'group' })
    .select('_id groupPinsVersion groupPinsCount')
    .lean()
    .maxTimeMS(maxTimeMs);
  let modified = 0;
  for (const conversation of conversations) {
    const actualCount = await ConversationPin.countDocuments({
      conversation: conversation._id,
      scope: 'conversation',
    }).maxTimeMS(maxTimeMs);
    const result = await Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: {
          groupPinsVersion: Math.max(0, Number(conversation.groupPinsVersion) || 0),
          groupPinsCount: actualCount,
        },
      },
      { maxTimeMS: maxTimeMs }
    );
    modified += result.modifiedCount;
  }
  return modified;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-group-experience-foundation');
  }
  if (execute && process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED before migration execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const audit = await scan();
  if (execute && structuralIssueCount(audit) > 0) {
    throw new Error('Execution blocked: resolve group experience structural inconsistencies');
  }

  const migrated = {
    groupPinCounters: execute ? await backfillPinCounters() : 0,
    attentionRecordsInferred: 0,
    mentionRecipientsInferred: 0,
    mediaSequencesInferred: 0,
    recordsDeleted: 0,
  };
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...audit,
    migrated,
  }));
};

run()
  .catch(error => {
    console.error(`[group-experience-migration] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
