#!/usr/bin/env node

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');

const args = new Set(process.argv.slice(2));
const valueAfter = name => process.argv.find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
const execute = args.has('--execute');
const rollback = args.has('--rollback');
const batchSize = Math.min(1000, Math.max(1, Number(valueAfter('--batch-size')) || 250));
const afterIdValue = valueAfter('--after-id');
const conversationIdValue = valueAfter('--conversation-id');

if (execute && rollback) throw new Error('Choose either --execute or --rollback');
if (execute && !args.has('--confirm-message-mutation-backfill')) {
  throw new Error('Execution requires --execute --confirm-message-mutation-backfill');
}
if (rollback && !args.has('--confirm-rollback-message-mutations')) {
  throw new Error('Rollback requires --rollback --confirm-rollback-message-mutations');
}
if (afterIdValue && !mongoose.isValidObjectId(afterIdValue)) throw new Error('Invalid --after-id cursor');
if (conversationIdValue && !mongoose.isValidObjectId(conversationIdValue)) throw new Error('Invalid --conversation-id');
if (rollback && !conversationIdValue) throw new Error('Rollback requires a scoped --conversation-id');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production' && (execute || rollback) && !args.has('--allow-production')) {
    throw new Error('Production mutation requires explicit --allow-production after an approved backup and change window');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });

  if (rollback) {
    const rollbackFilter = {
      migratedFromLegacy: true,
      conversation: new mongoose.Types.ObjectId(conversationIdValue),
      // Live mutations increment version. Preserve rows without a known version as well.
      version: 0,
    };
    const [reactionResult, pinResult] = await Promise.all([
      MessageReaction.deleteMany(rollbackFilter),
      ConversationPin.deleteMany(rollbackFilter),
    ]);
    console.log(`[message-mutation-migration] Rolled back ${reactionResult.deletedCount} reactions and ${pinResult.deletedCount} pins.`);
    return;
  }

  const filter = {
    conversation: { $type: 'objectId' },
    $or: [{ 'reactions.0': { $exists: true } }, { 'pinnedBy.0': { $exists: true } }],
  };
  if (conversationIdValue) filter.conversation = new mongoose.Types.ObjectId(conversationIdValue);
  if (afterIdValue) filter._id = { $gt: new mongoose.Types.ObjectId(afterIdValue) };
  const messages = await Message.find(filter)
    .select('_id conversation reactions pinnedBy')
    .sort({ _id: 1 })
    .limit(batchSize)
    .lean();

  const reactionOps = [];
  const pinOps = [];
  const migratedAt = new Date();
  for (const message of messages) {
    for (const reaction of message.reactions || []) {
      if (!reaction?.user || !reaction?.emoji) continue;
      reactionOps.push({ updateOne: {
        filter: { message: message._id, user: reaction.user },
        update: { $setOnInsert: {
          conversation: message.conversation,
          message: message._id,
          user: reaction.user,
          emoji: reaction.emoji,
          createdAt: reaction.createdAt || migratedAt,
          updatedAt: migratedAt,
          version: 0,
          migratedFromLegacy: true,
        } },
        upsert: true,
      } });
    }
    for (const pin of message.pinnedBy || []) {
      if (!pin?.user) continue;
      pinOps.push({ updateOne: {
        filter: { conversation: message.conversation, message: message._id, pinnedBy: pin.user },
        update: { $setOnInsert: {
          conversation: message.conversation,
          message: message._id,
          pinnedBy: pin.user,
          scope: 'personal',
          expiresAt: pin.expiresAt || null,
          createdAt: migratedAt,
          updatedAt: migratedAt,
          version: 0,
          migratedFromLegacy: true,
        } },
        upsert: true,
      } });
    }
  }

  console.log('[message-mutation-migration]');
  console.log(`- Mode: ${execute ? 'EXECUTE' : 'DRY RUN'}`);
  console.log(`- Messages scanned: ${messages.length}`);
  console.log(`- Reaction upserts planned: ${reactionOps.length}`);
  console.log(`- Pin upserts planned: ${pinOps.length}`);
  if (messages.length) console.log(`- Next cursor: --after-id=${messages.at(-1)._id}`);
  if (execute) {
    await Promise.all([MessageReaction.createIndexes(), ConversationPin.createIndexes()]);
    if (reactionOps.length) await MessageReaction.bulkWrite(reactionOps, { ordered: false, timestamps: false });
    if (pinOps.length) await ConversationPin.bulkWrite(pinOps, { ordered: false, timestamps: false });
    console.log('- Backfill batch committed; legacy embedded data was retained for compatibility reads.');
  }
};

run()
  .catch(error => {
    console.error('[message-mutation-migration] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => mongoose.disconnect().catch(() => {}));
