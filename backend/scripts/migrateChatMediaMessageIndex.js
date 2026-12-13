#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const ChatMediaAsset = require('../models/ChatMediaAsset');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-chat-media-message-index');
const indexName = 'chat_media_message_unique';
const desiredPartialFilter = { message: { $type: 'objectId' } };

const duplicateLinkedMessageCount = async () => {
  const rows = await ChatMediaAsset.aggregate([
    { $match: { message: { $type: 'objectId' } } },
    { $group: { _id: '$message', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const classifyIndex = index => {
  if (!index) return 'missing';
  if (
    index.unique === true
    && index.sparse === true
    && !index.partialFilterExpression
  ) {
    return 'legacy_sparse';
  }
  if (
    index.unique === true
    && JSON.stringify(index.partialFilterExpression)
      === JSON.stringify(desiredPartialFilter)
  ) {
    return 'current_partial';
  }
  return 'unexpected_definition';
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  try {
    const indexes = await ChatMediaAsset.collection.indexes();
    const existing = indexes.find(index => index.name === indexName);
    const report = {
      mode: execute ? 'execute' : 'dry-run',
      currentIndexState: classifyIndex(existing),
      linkedAssetsScanned: await ChatMediaAsset.countDocuments({
        message: { $type: 'objectId' },
      }),
      duplicateLinkedMessages: await duplicateLinkedMessageCount(),
      unlinkedAssetsWithExplicitNull: await ChatMediaAsset.collection.countDocuments({
        message: null,
        $expr: { $eq: [{ $type: '$message' }, 'null'] },
      }),
      unlinkedAssetsWithMissingMessage: await ChatMediaAsset.collection.countDocuments({
        message: { $exists: false },
      }),
      migrated: {
        legacyIndexDropped: false,
        partialIndexCreated: false,
        recordsDeleted: 0,
      },
    };
    if (!execute) {
      console.log(JSON.stringify(report));
      return;
    }
    if (!confirmed) {
      throw new Error(
        'Execution requires --execute --confirm-chat-media-message-index'
      );
    }
    if (
      process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED === 'true'
      || process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED === 'true'
    ) {
      throw new Error(
        'Disable CHAT_PHASE2_MEDIA_PIPELINE_ENABLED and CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED before index migration execution'
      );
    }
    if (report.duplicateLinkedMessages > 0) {
      throw new Error('Media message index migration blocked by duplicate linked messages');
    }
    if (report.currentIndexState === 'unexpected_definition') {
      throw new Error('Media message index migration blocked by an unexpected index definition');
    }
    if (report.currentIndexState === 'legacy_sparse') {
      await ChatMediaAsset.collection.dropIndex(indexName);
      report.migrated.legacyIndexDropped = true;
    }
    if (report.currentIndexState !== 'current_partial') {
      await ChatMediaAsset.collection.createIndex(
        { message: 1 },
        {
          unique: true,
          name: indexName,
          partialFilterExpression: desiredPartialFilter,
        }
      );
      report.migrated.partialIndexCreated = true;
    }
    console.log(JSON.stringify(report));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[chat-media-message-index-migration] Failed:', error.message);
  process.exitCode = 1;
});
