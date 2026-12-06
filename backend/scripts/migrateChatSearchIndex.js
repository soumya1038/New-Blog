#!/usr/bin/env node
require('dotenv').config();
const mongoose = require('mongoose');
const Message = require('../models/Message');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const { decrypt } = require('../utils/encryption');
const { buildMessageTokenHashes, searchableMessageText } = require('../services/chatSearchIndexService');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-chat-search-index');
const batchSize = Math.max(10, Math.min(1000, Number(process.env.CHAT_SEARCH_MIGRATION_BATCH_SIZE) || 250));
const parsePayload = value => { try { return value ? JSON.parse(value) : null; } catch (_) { return null; } };

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) throw new Error('Execution requires --confirm-chat-search-index');
  await mongoose.connect(process.env.MONGODB_URI);
  let cursor = null; let scanned = 0; let indexable = 0; let written = 0; let decryptFailures = 0;
  while (true) {
    const filter = { conversation: { $type: 'objectId' }, sequence: { $type: 'number' }, deletedForEveryone: { $ne: true }, ...(cursor ? { _id: { $gt: cursor } } : {}) };
    const messages = await Message.find(filter).select('_id conversation sequence sender type content caption fileName richPayload encrypted createdAt').sort({ _id: 1 }).limit(batchSize).lean();
    if (!messages.length) break;
    for (const message of messages) {
      scanned += 1;
      let content;
      try {
        content = searchableMessageText({ type: message.type, content: message.encrypted ? decrypt(message.content) : message.content, caption: message.caption ? (message.encrypted ? decrypt(message.caption) : message.caption) : '', fileName: message.fileName, richPayload: message.richPayload ? parsePayload(message.encrypted ? decrypt(message.richPayload) : message.richPayload) : null });
      } catch (_) { decryptFailures += 1; continue; }
      const tokenHashes = buildMessageTokenHashes(content);
      if (!tokenHashes.length) continue;
      indexable += 1;
      if (execute) {
        await ChatMessageSearchIndex.updateOne({ message: message._id }, { $set: { conversation: message.conversation, message: message._id, sender: message.sender, messageType: message.type, sequence: message.sequence, tokenHashes, messageCreatedAt: message.createdAt } }, { upsert: true });
        written += 1;
      }
    }
    cursor = messages[messages.length - 1]._id;
  }
  console.log(JSON.stringify({ mode: execute ? 'execute' : 'dry-run', scanned, indexable, written, decryptFailures }));
  await mongoose.disconnect();
  if (execute && decryptFailures) throw new Error(`Search migration refused completion because ${decryptFailures} message records could not be decrypted`);
};

run().catch(async error => { console.error(`[chat-search-migration] ${error.message}`); await mongoose.disconnect().catch(() => {}); process.exit(1); });
