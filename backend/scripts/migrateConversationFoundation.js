#!/usr/bin/env node

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const Message = require('../models/Message');
const {
  ensureDirectConversation,
  ensureGroupConversation,
} = require('../services/conversationFoundationService');
const { formatErrorForLog } = require('../utils/safeErrorLog');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');

const args = process.argv.slice(2);
const EXECUTE_FLAG = '--execute';
const CONFIRM_FLAG = '--confirm-conversation-foundation';
const DEFAULT_LIMIT = Math.max(1, Number(process.env.CONVERSATION_MIGRATION_BATCH_LIMIT) || 100);
const QUERY_MAX_TIME_MS = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const hasFlag = flag => args.includes(flag);
const getArgValue = (name, fallback = '') => {
  const inline = args.find(arg => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const toBoundedLimit = value => Math.min(1000, Math.max(1, Number.parseInt(value, 10) || DEFAULT_LIMIT));

const parsePairCursor = value => {
  const [left, right, ...extra] = String(value || '').split(',').map(part => part.trim()).filter(Boolean);
  if (extra.length || !left || !right || !mongoose.isValidObjectId(left) || !mongoose.isValidObjectId(right)) return null;
  return [new mongoose.Types.ObjectId(left), new mongoose.Types.ObjectId(right)];
};

const directPairPipeline = (limit, afterPair = null) => ([
  {
    $match: {
      group: { $exists: false },
      sender: { $type: 'objectId' },
      receiver: { $type: 'objectId' },
    },
  },
  {
    $project: {
      participants: {
        $cond: [
          { $lt: [{ $toString: '$sender' }, { $toString: '$receiver' }] },
          ['$sender', '$receiver'],
          ['$receiver', '$sender'],
        ],
      },
    },
  },
  { $match: { $expr: { $ne: [{ $arrayElemAt: ['$participants', 0] }, { $arrayElemAt: ['$participants', 1] }] } } },
  { $group: { _id: '$participants', messageCount: { $sum: 1 } } },
  ...(afterPair ? [{
    $match: {
      $expr: {
        $or: [
          { $gt: [{ $arrayElemAt: ['$_id', 0] }, afterPair[0]] },
          {
            $and: [
              { $eq: [{ $arrayElemAt: ['$_id', 0] }, afterPair[0]] },
              { $gt: [{ $arrayElemAt: ['$_id', 1] }, afterPair[1]] },
            ],
          },
        ],
      },
    },
  }] : []),
  { $sort: { '_id.0': 1, '_id.1': 1 } },
  { $limit: limit },
]);

const printUsage = () => console.log([
  'Usage:',
  '  node backend/scripts/migrateConversationFoundation.js [--limit 100]',
  `  node backend/scripts/migrateConversationFoundation.js ${EXECUTE_FLAG} ${CONFIRM_FLAG} [--limit 100]`,
  '',
  'Default mode is read-only and reports the next direct-pair/group batch.',
  `Writes require both ${EXECUTE_FLAG} and ${CONFIRM_FLAG}.`,
  'The script is idempotent and may be re-run until remaining counts are zero.',
  'Use the printed --after-pair and --after-group-id cursors to advance through large datasets.',
].join('\n'));

const getFoundationCounts = async () => {
  const [conversations, memberships, linkedMessages] = await Promise.all([
    Conversation.countDocuments({}).maxTimeMS(QUERY_MAX_TIME_MS),
    ConversationMember.countDocuments({}).maxTimeMS(QUERY_MAX_TIME_MS),
    Message.countDocuments({ conversation: { $type: 'objectId' } }).maxTimeMS(QUERY_MAX_TIME_MS),
  ]);
  return { conversations, memberships, linkedMessages };
};

const run = async () => {
  if (hasFlag('--help') || hasFlag('-h')) {
    printUsage();
    return;
  }
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');

  const execute = hasFlag(EXECUTE_FLAG);
  if (execute && !hasFlag(CONFIRM_FLAG)) {
    throw new Error(`Refusing to write conversation foundations without ${CONFIRM_FLAG}.`);
  }

  const limit = toBoundedLimit(getArgValue('--limit', DEFAULT_LIMIT));
  const afterPairValue = getArgValue('--after-pair', '');
  const afterPair = afterPairValue ? parsePairCursor(afterPairValue) : null;
  if (afterPairValue && !afterPair) throw new Error('Invalid --after-pair cursor; expected objectId,objectId');
  const afterGroupValue = getArgValue('--after-group-id', '');
  if (afterGroupValue && !mongoose.isValidObjectId(afterGroupValue)) throw new Error('Invalid --after-group-id cursor');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const before = await getFoundationCounts();
  const [scannedDirectPairs, scannedGroups, invalidDirectMessageCount] = await Promise.all([
    Message.aggregate(directPairPipeline(limit, afterPair)).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
    Group.find(afterGroupValue ? { _id: { $gt: new mongoose.Types.ObjectId(afterGroupValue) } } : {})
      .select('_id name members').sort({ _id: 1 }).limit(limit).lean().maxTimeMS(QUERY_MAX_TIME_MS),
    Message.countDocuments({
      group: { $exists: false },
      $or: [
        { sender: { $exists: false } },
        { receiver: { $exists: false } },
        { sender: null },
        { receiver: null },
      ],
    }).maxTimeMS(QUERY_MAX_TIME_MS),
  ]);

  const directKeys = scannedDirectPairs.map(pair => buildDirectConversationKey(pair._id[0], pair._id[1]));
  const [existingDirectConversations, existingGroupConversations] = await Promise.all([
    Conversation.find({ directKey: { $in: directKeys } }).select('+directKey').lean().maxTimeMS(QUERY_MAX_TIME_MS),
    Conversation.find({ legacyGroup: { $in: scannedGroups.map(group => group._id) } })
      .select('legacyGroup').lean().maxTimeMS(QUERY_MAX_TIME_MS),
  ]);
  const existingDirectKeys = new Set(existingDirectConversations.map(item => item.directKey));
  const existingGroupIds = new Set(existingGroupConversations.map(item => String(item.legacyGroup)));
  const directPairs = scannedDirectPairs.filter((pair, index) => !existingDirectKeys.has(directKeys[index]));
  const groups = scannedGroups.filter(group => !existingGroupIds.has(String(group._id)));

  console.log(`[conversation-foundation] ${execute ? 'EXECUTE' : 'DRY-RUN'}`);
  console.log(`- Batch limit: ${limit}`);
  console.log(`- Direct pairs scanned/unmigrated: ${scannedDirectPairs.length}/${directPairs.length}`);
  console.log(`- Legacy groups scanned/unmigrated: ${scannedGroups.length}/${groups.length}`);
  console.log(`- Invalid direct-message records requiring review: ${invalidDirectMessageCount}`);
  console.log(`- Existing conversations/members/linked messages: ${before.conversations}/${before.memberships}/${before.linkedMessages}`);
  if (scannedDirectPairs.length) console.log(`- Next pair cursor: --after-pair=${scannedDirectPairs.at(-1)._id.join(',')}`);
  if (scannedGroups.length) console.log(`- Next group cursor: --after-group-id=${scannedGroups.at(-1)._id}`);

  if (!execute) {
    console.log(`- No writes performed. Re-run with ${EXECUTE_FLAG} ${CONFIRM_FLAG} to upsert this batch.`);
    return;
  }

  await Promise.all([
    Conversation.createIndexes(),
    ConversationMember.createIndexes(),
    Message.createIndexes(),
  ]);

  let directSucceeded = 0;
  let groupsSucceeded = 0;
  let failed = 0;

  for (const pair of directPairs) {
    try {
      await ensureDirectConversation({ leftUserId: pair._id[0], rightUserId: pair._id[1] });
      directSucceeded += 1;
    } catch (error) {
      failed += 1;
      console.error(`- Direct pair migration failed: ${formatErrorForLog(error)}`);
    }
  }

  for (const group of groups) {
    try {
      await ensureGroupConversation({ groupId: group._id });
      groupsSucceeded += 1;
    } catch (error) {
      failed += 1;
      console.error(`- Group ${group._id} migration failed: ${formatErrorForLog(error)}`);
    }
  }

  const after = await getFoundationCounts();
  console.log(`- Direct pairs upserted: ${directSucceeded}`);
  console.log(`- Groups upserted: ${groupsSucceeded}`);
  console.log(`- Failed: ${failed}`);
  console.log(`- Conversations/members/linked messages after: ${after.conversations}/${after.memberships}/${after.linkedMessages}`);
  console.log('- Message linking and sequence backfill are intentionally not performed by this stage.');
  if (failed > 0) process.exitCode = 1;
};

run()
  .catch((error) => {
    console.error(`[conversation-foundation] Failed: ${formatErrorForLog(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
