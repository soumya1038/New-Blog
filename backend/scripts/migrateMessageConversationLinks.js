#!/usr/bin/env node

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

if (require.main === module) dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const { formatErrorForLog } = require('../utils/safeErrorLog');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');

const args = process.argv.slice(2);
const EXECUTE_FLAG = '--execute';
const CONFIRM_FLAG = '--confirm-message-conversation-links';
const DEFAULT_CONVERSATION_LIMIT = Math.max(1, Number(process.env.MESSAGE_LINK_CONVERSATION_LIMIT) || 25);
const DEFAULT_MESSAGE_LIMIT = Math.max(1, Number(process.env.MESSAGE_LINK_BATCH_LIMIT) || 500);
const QUERY_MAX_TIME_MS = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const hasFlag = flag => args.includes(flag);
const getArgValue = (name, fallback = '') => {
  const inline = args.find(arg => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const bounded = (value, fallback, max) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));

const getLegacyMessageQuery = async (conversation, session) => {
  const unlinked = { $or: [{ conversation: null }, { conversation: { $exists: false } }] };
  if (conversation.type === 'group' && conversation.legacyGroup) {
    return { group: conversation.legacyGroup, ...unlinked };
  }
  if (conversation.type === 'direct') {
    const members = await ConversationMember.find({ conversation: conversation._id, status: 'active' })
      .select('user').sort({ user: 1 }).session(session).lean().maxTimeMS(QUERY_MAX_TIME_MS);
    if (members.length !== 2) throw new Error(`Direct conversation ${conversation._id} does not have exactly two active members`);
    const [left, right] = members.map(member => member.user);
    return {
      group: { $exists: false },
      $and: [
        { $or: [{ sender: left, receiver: right }, { sender: right, receiver: left }] },
        unlinked,
      ],
    };
  }
  return null;
};

const migrateConversationMessages = ({ conversation, execute, messageLimit }) => {
  const migrate = async (session = null) => {
    const current = session ? await Conversation.findById(conversation._id)
      .select('type legacyGroup lastSequence').session(session).lean().maxTimeMS(QUERY_MAX_TIME_MS) : conversation;
    if (!current) throw new Error('Conversation disappeared before migration');
    const query = await getLegacyMessageQuery(current, session);
    if (!query) return { skipped: true, pending: 0, migrated: 0, remaining: 0 };

    const pending = await Message.countDocuments(query).session(session).maxTimeMS(QUERY_MAX_TIME_MS);
    if (!session) return { skipped: false, pending, migrated: 0, remaining: pending };

    const existingMax = await Message.findOne({ conversation: current._id, sequence: { $type: 'number' } })
      .select('sequence').sort({ sequence: -1 }).session(session).lean().maxTimeMS(QUERY_MAX_TIME_MS);
    const lastSequence = current.lastSequence ?? 0;
    const storedSequence = existingMax?.sequence ?? 0;
    if (![lastSequence, storedSequence].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('Invalid conversation sequence');
    }
    let sequence = Math.max(lastSequence, storedSequence);
    const messages = pending ? await Message.find(query).select('_id').sort({ createdAt: 1, _id: 1 })
      .limit(messageLimit).session(session).lean().maxTimeMS(QUERY_MAX_TIME_MS) : [];
    if (!Number.isSafeInteger(sequence + messages.length)) throw new Error('Conversation sequence range exhausted');
    if (messages.length) {
      const operations = messages.map(message => ({
        updateOne: {
          filter: { _id: message._id, $or: [{ conversation: null }, { conversation: { $exists: false } }] },
          update: { $set: {
            conversation: current._id,
            sequence: ++sequence,
            clientMessageId: `legacy:${message._id}`,
            version: 0,
          } },
        },
      }));
      const { modifiedCount } = await Message.bulkWrite(operations, { ordered: true, session });
      if (modifiedCount !== messages.length) throw new Error('Not all selected message links were written');
    }
    if (sequence > lastSequence) {
      const { matchedCount } = await Conversation.updateOne(
        { _id: current._id }, { $max: { lastSequence: sequence } }, { session }
      ).maxTimeMS(QUERY_MAX_TIME_MS);
      if (matchedCount !== 1) throw new Error('Conversation sequence was not updated');
    }
    return { skipped: false, pending, migrated: messages.length, remaining: pending - messages.length };
  };
  return execute ? runTransactionWithRetry(migrate, syncTransactionOptions) : migrate();
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  const execute = hasFlag(EXECUTE_FLAG);
  if (execute && !hasFlag(CONFIRM_FLAG)) throw new Error(`Refusing to link messages without ${CONFIRM_FLAG}.`);

  const conversationLimit = bounded(getArgValue('--conversation-limit', DEFAULT_CONVERSATION_LIMIT), DEFAULT_CONVERSATION_LIMIT, 500);
  const messageLimit = bounded(getArgValue('--message-limit', DEFAULT_MESSAGE_LIMIT), DEFAULT_MESSAGE_LIMIT, 5000);
  const onlyConversationId = getArgValue('--conversation-id', '');
  const afterConversationId = getArgValue('--after-conversation-id', '');
  if (onlyConversationId && !mongoose.isValidObjectId(onlyConversationId)) throw new Error('Invalid --conversation-id');
  if (afterConversationId && !mongoose.isValidObjectId(afterConversationId)) throw new Error('Invalid --after-conversation-id');

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const conversationQuery = onlyConversationId
    ? { _id: new mongoose.Types.ObjectId(onlyConversationId) }
    : {
      type: { $in: ['direct', 'group'] },
      ...(afterConversationId ? { _id: { $gt: new mongoose.Types.ObjectId(afterConversationId) } } : {}),
    };
  const conversations = await Conversation.find(conversationQuery)
    .select('_id type legacyGroup lastSequence').sort({ _id: 1 }).limit(conversationLimit).lean().maxTimeMS(QUERY_MAX_TIME_MS);

  console.log(`[message-conversation-links] ${execute ? 'EXECUTE' : 'DRY-RUN'}`);
  console.log(`- Conversations in batch: ${conversations.length}`);
  if (conversations.length) console.log(`- Next conversation cursor: --after-conversation-id=${conversations.at(-1)._id}`);

  let pending = 0;
  let migrated = 0;
  let remaining = 0;
  let failed = 0;
  for (const conversation of conversations) {
    try {
      const result = await migrateConversationMessages({ conversation, execute, messageLimit });
      pending += result.pending;
      migrated += result.migrated;
      remaining += result.remaining;
      console.log(`- ${conversation._id} (${conversation.type}): pending=${result.pending}, migrated=${result.migrated}, remaining=${result.remaining}`);
    } catch (error) {
      failed += 1;
      console.error(`- ${conversation._id} failed: ${formatErrorForLog(error)}`);
    }
  }

  console.log(`- Total pending/migrated/remaining/failed: ${pending}/${migrated}/${remaining}/${failed}`);
  if (!execute) console.log(`- No writes performed. Use ${EXECUTE_FLAG} ${CONFIRM_FLAG} to link this batch.`);
  if (execute && remaining > 0) console.log('- Re-run the same conversation batch until remaining is zero before advancing the cursor.');
  if (failed > 0) process.exitCode = 1;
};

if (require.main === module) {
  run()
    .catch(error => {
      console.error(`[message-conversation-links] Failed: ${formatErrorForLog(error)}`);
      process.exitCode = 1;
    })
    .finally(async () => mongoose.disconnect().catch(() => {}));
}

module.exports = { migrateConversationMessages };
