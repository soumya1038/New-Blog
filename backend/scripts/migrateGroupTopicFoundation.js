#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicDraft = require('../models/ConversationTopicDraft');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-group-topic-foundation');
const maxTimeMs = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const aggregateCount = async (model, pipeline) => {
  const [result] = await model.aggregate([...pipeline, { $count: 'count' }])
    .option({ maxTimeMS: maxTimeMs });
  return result?.count || 0;
};
const duplicateCount = (model, key, match = null) => aggregateCount(model, [
  ...(match ? [{ $match: match }] : []),
  { $group: { _id: key, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]);

const topicStateExpression = {
  topicIsObjectId: { $eq: [{ $type: '$topic' }, 'objectId'] },
  keyIsPresent: {
    $and: [
      { $eq: [{ $type: '$topicKey' }, 'string'] },
      {
        $gt: [
          {
            $strLenCP: {
              $convert: {
                input: '$topicKey',
                to: 'string',
                onError: '',
                onNull: '',
              },
            },
          },
          0,
        ],
      },
    ],
  },
  sequenceIsNumber: {
    $in: [{ $type: '$topicSequence' }, ['int', 'long', 'double', 'decimal']],
  },
};

const scan = async () => ({
  groupConversationsScanned: await Conversation.countDocuments({
    type: 'group',
  }).maxTimeMS(maxTimeMs),
  groupConversationsMissingTopicDefaults: await Conversation.countDocuments({
    type: 'group',
    forumTopicCount: { $exists: false },
  }).maxTimeMS(maxTimeMs),
  groupTopicCountMismatches: await aggregateCount(Conversation, [
    { $match: { type: 'group' } },
    {
      $lookup: {
        from: 'conversationtopics',
        localField: '_id',
        foreignField: 'conversation',
        as: 'topics',
      },
    },
    {
      $match: {
        $expr: {
          $ne: [
            { $ifNull: ['$forumTopicCount', 0] },
            { $size: '$topics' },
          ],
        },
      },
    },
  ]),
  topicsScanned: await ConversationTopic.countDocuments({}).maxTimeMS(maxTimeMs),
  duplicateTopicKeys: await duplicateCount(
    ConversationTopic,
    { conversation: '$conversation', key: '$key' }
  ),
  invalidTopicKeys: await ConversationTopic.countDocuments({
    key: { $not: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/ },
  }).maxTimeMS(maxTimeMs),
  topicOrphans: await aggregateCount(ConversationTopic, [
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
          {
            $expr: {
              $and: [
                { $gt: [{ $size: '$conversationRecord' }, 0] },
                {
                  $ne: [
                    '$legacyGroup',
                    { $arrayElemAt: ['$conversationRecord.legacyGroup', 0] },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  ]),
  topicMessagesScanned: await Message.countDocuments({
    topic: { $type: 'objectId' },
  }).maxTimeMS(maxTimeMs),
  partialTopicMessages: await aggregateCount(Message, [
    {
      $addFields: topicStateExpression,
    },
    {
      $match: {
        $expr: {
          $and: [
            {
              $or: [
                '$topicIsObjectId',
                '$keyIsPresent',
                '$sequenceIsNumber',
              ],
            },
            {
              $not: [{
                $and: [
                  '$topicIsObjectId',
                  '$keyIsPresent',
                  '$sequenceIsNumber',
                ],
              }],
            },
          ],
        },
      },
    },
  ]),
  invalidTopicMessageLinks: await aggregateCount(Message, [
    { $match: { topic: { $type: 'objectId' } } },
    {
      $lookup: {
        from: 'conversationtopics',
        localField: 'topic',
        foreignField: '_id',
        as: 'topicRecord',
      },
    },
    {
      $match: {
        $or: [
          { topicRecord: { $size: 0 } },
          {
            $expr: {
              $and: [
                { $gt: [{ $size: '$topicRecord' }, 0] },
                {
                  $or: [
                    {
                      $ne: [
                        '$conversation',
                        { $arrayElemAt: ['$topicRecord.conversation', 0] },
                      ],
                    },
                    {
                      $ne: [
                        '$group',
                        { $arrayElemAt: ['$topicRecord.legacyGroup', 0] },
                      ],
                    },
                    {
                      $ne: [
                        '$topicKey',
                        { $arrayElemAt: ['$topicRecord.key', 0] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  ]),
  duplicateTopicSequences: await duplicateCount(
    Message,
    {
      conversation: '$conversation',
      topic: '$topic',
      topicSequence: '$topicSequence',
    },
    {
      topic: { $type: 'objectId' },
      topicSequence: { $type: 'number' },
    }
  ),
  invalidTopicSequences: await Message.countDocuments({
    topic: { $type: 'objectId' },
    $or: [
      { topicSequence: { $not: { $type: 'number' } } },
      { topicSequence: { $lt: 1 } },
    ],
  }).maxTimeMS(maxTimeMs),
  topicCounterMismatches: await aggregateCount(ConversationTopic, [
    {
      $lookup: {
        from: 'messages',
        let: { topicId: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$topic', '$$topicId'] } } },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              maximum: { $max: '$topicSequence' },
            },
          },
        ],
        as: 'messageStats',
      },
    },
    {
      $match: {
        $expr: {
          $or: [
            {
              $ne: [
                '$messageCount',
                { $ifNull: [{ $arrayElemAt: ['$messageStats.count', 0] }, 0] },
              ],
            },
            {
              $lt: [
                '$lastSequence',
                { $ifNull: [{ $arrayElemAt: ['$messageStats.maximum', 0] }, 0] },
              ],
            },
          ],
        },
      },
    },
  ]),
  topicPinsScanned: await ConversationTopicPin.countDocuments({}).maxTimeMS(maxTimeMs),
  duplicateTopicPins: await duplicateCount(
    ConversationTopicPin,
    { topic: '$topic', message: '$message' }
  ),
  topicPinOrphans: await aggregateCount(ConversationTopicPin, [
    {
      $lookup: {
        from: 'conversationtopics',
        localField: 'topic',
        foreignField: '_id',
        as: 'topicRecord',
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
          { topicRecord: { $size: 0 } },
          { messageRecord: { $size: 0 } },
          {
            $expr: {
              $and: [
                { $gt: [{ $size: '$topicRecord' }, 0] },
                { $gt: [{ $size: '$messageRecord' }, 0] },
                {
                  $or: [
                    {
                      $ne: [
                        '$conversation',
                        { $arrayElemAt: ['$topicRecord.conversation', 0] },
                      ],
                    },
                    {
                      $ne: [
                        '$topic',
                        { $arrayElemAt: ['$messageRecord.topic', 0] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  ]),
  topicPinCounterMismatches: await aggregateCount(ConversationTopic, [
    {
      $lookup: {
        from: 'conversationtopicpins',
        localField: '_id',
        foreignField: 'topic',
        as: 'pins',
      },
    },
    {
      $match: {
        $expr: { $ne: ['$pinCount', { $size: '$pins' }] },
      },
    },
  ]),
  topicPreferencesScanned: await ConversationTopicPreference.countDocuments({})
    .maxTimeMS(maxTimeMs),
  duplicateTopicPreferences: await duplicateCount(
    ConversationTopicPreference,
    { topic: '$topic', user: '$user' }
  ),
  topicPreferenceOrphans: await aggregateCount(ConversationTopicPreference, [
    {
      $lookup: {
        from: 'conversationtopics',
        localField: 'topic',
        foreignField: '_id',
        as: 'topicRecord',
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
          { topicRecord: { $size: 0 } },
          { userRecord: { $size: 0 } },
          {
            $expr: {
              $and: [
                { $gt: [{ $size: '$topicRecord' }, 0] },
                {
                  $ne: [
                    '$conversation',
                    { $arrayElemAt: ['$topicRecord.conversation', 0] },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  ]),
  topicDraftsScanned: await ConversationTopicDraft.countDocuments({}).maxTimeMS(maxTimeMs),
  duplicateTopicDrafts: await duplicateCount(
    ConversationTopicDraft,
    { topic: '$topic', owner: '$owner' }
  ),
  topicDraftOrphans: await aggregateCount(ConversationTopicDraft, [
    {
      $lookup: {
        from: 'conversationtopics',
        localField: 'topic',
        foreignField: '_id',
        as: 'topicRecord',
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'owner',
        foreignField: '_id',
        as: 'ownerRecord',
      },
    },
    {
      $match: {
        $or: [
          { topicRecord: { $size: 0 } },
          { ownerRecord: { $size: 0 } },
          {
            $expr: {
              $and: [
                { $gt: [{ $size: '$topicRecord' }, 0] },
                {
                  $ne: [
                    '$conversation',
                    { $arrayElemAt: ['$topicRecord.conversation', 0] },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  ]),
  nonCurrentTopicDraftEncryption: await mongoose.connection.db
    .collection('conversationtopicdrafts')
    .countDocuments({
      encryptedContent: {
        $exists: true,
        $type: 'string',
        $ne: '',
        $not: /^enc:v2:/,
      },
    }, { maxTimeMS: maxTimeMs }),
  forbiddenTopicDraftPlaintextFields: await mongoose.connection.db
    .collection('conversationtopicdrafts')
    .countDocuments({
      $or: [
        { content: { $exists: true } },
        { text: { $exists: true } },
        { draft: { $exists: true } },
      ],
    }, { maxTimeMS: maxTimeMs }),
  topicCursorsScanned: await ReadCursor.countDocuments({
    topicKey: { $type: 'string', $ne: '' },
  }).maxTimeMS(maxTimeMs),
  duplicateTopicCursors: await duplicateCount(
    ReadCursor,
    { conversation: '$conversation', user: '$user', topicKey: '$topicKey' },
    { topicKey: { $type: 'string', $ne: '' } }
  ),
  topicCursorOrphans: await aggregateCount(ReadCursor, [
    { $match: { topicKey: { $type: 'string', $ne: '' } } },
    {
      $lookup: {
        from: 'conversationtopics',
        let: { conversationId: '$conversation', key: '$topicKey' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$conversation', '$$conversationId'] },
                  { $eq: ['$key', '$$key'] },
                ],
              },
            },
          },
        ],
        as: 'topicRecord',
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
          { topicRecord: { $size: 0 } },
          { userRecord: { $size: 0 } },
        ],
      },
    },
  ]),
  topicMessagesMissingSearchIndex: await aggregateCount(Message, [
    { $match: { topic: { $type: 'objectId' } } },
    {
      $lookup: {
        from: 'chatmessagesearchindexes',
        localField: '_id',
        foreignField: 'message',
        as: 'searchRecord',
      },
    },
    { $match: { searchRecord: { $size: 0 } } },
  ]),
  topicSearchProjectionMismatches: await aggregateCount(ChatMessageSearchIndex, [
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
          $ne: [
            { $ifNull: ['$topicKey', ''] },
            { $ifNull: ['$messageRecord.topicKey', ''] },
          ],
        },
      },
    },
  ]),
});

const structuralIssueCount = report => (
  report.duplicateTopicKeys
  + report.invalidTopicKeys
  + report.topicOrphans
  + report.partialTopicMessages
  + report.invalidTopicMessageLinks
  + report.duplicateTopicSequences
  + report.invalidTopicSequences
  + report.topicCounterMismatches
  + report.duplicateTopicPins
  + report.topicPinOrphans
  + report.topicPinCounterMismatches
  + report.duplicateTopicPreferences
  + report.topicPreferenceOrphans
  + report.duplicateTopicDrafts
  + report.topicDraftOrphans
  + report.nonCurrentTopicDraftEncryption
  + report.forbiddenTopicDraftPlaintextFields
  + report.duplicateTopicCursors
  + report.topicCursorOrphans
  + report.topicMessagesMissingSearchIndex
);

const backfillSearchTopicKeys = async () => {
  const rows = await ChatMessageSearchIndex.aggregate([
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
        'messageRecord.topic': { $type: 'objectId' },
        'messageRecord.topicKey': { $type: 'string', $ne: '' },
        $expr: {
          $ne: [
            { $ifNull: ['$topicKey', ''] },
            '$messageRecord.topicKey',
          ],
        },
      },
    },
    { $project: { topicKey: '$messageRecord.topicKey' } },
  ]).option({ maxTimeMS: maxTimeMs });
  if (!rows.length) return 0;
  const result = await ChatMessageSearchIndex.bulkWrite(
    rows.map(row => ({
      updateOne: {
        filter: { _id: row._id },
        update: { $set: { topicKey: row.topicKey } },
      },
    })),
    { ordered: false }
  );
  return result.modifiedCount || 0;
};

const backfillGroupTopicCounts = async () => {
  const rows = await Conversation.aggregate([
    { $match: { type: 'group' } },
    {
      $lookup: {
        from: 'conversationtopics',
        localField: '_id',
        foreignField: 'conversation',
        as: 'topics',
      },
    },
    { $project: { count: { $size: '$topics' } } },
  ]).option({ maxTimeMS: maxTimeMs });
  if (!rows.length) return 0;
  const result = await Conversation.bulkWrite(
    rows.map(row => ({
      updateOne: {
        filter: { _id: row._id },
        update: { $set: { forumTopicCount: row.count } },
      },
    })),
    { ordered: false }
  );
  return result.modifiedCount || 0;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-group-topic-foundation'
    );
  }
  if (execute && process.env.CHAT_PHASE3_FORUM_TOPICS_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE3_FORUM_TOPICS_ENABLED before migration execution'
    );
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const before = await scan();
  if (execute && structuralIssueCount(before) > 0) {
    throw new Error(
      'Execution blocked: resolve forum topic structural inconsistencies before migration'
    );
  }
  const migrated = {
    groupTopicCountsBackfilled: execute ? await backfillGroupTopicCounts() : 0,
    searchTopicKeysBackfilled: execute ? await backfillSearchTopicKeys() : 0,
    topicAssignmentsInferred: 0,
    topicSequencesInferred: 0,
    topicReadCursorsInferred: 0,
    recordsDeleted: 0,
  };
  const after = execute ? await scan() : before;
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    ...after,
    migrated,
  }));
};

run()
  .then(() => mongoose.disconnect())
  .catch(async error => {
    console.error(error.message);
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
