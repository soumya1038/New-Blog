#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotDirectChat = require('../models/BotDirectChat');
const BotUpdate = require('../models/BotUpdate');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const User = require('../models/User');
const {
  buildBotConversationKey,
} = require('../utils/conversationIdentity');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-direct-chat-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const duplicateCount = async (match, expression) => {
  const rows = await BotDirectChat.aggregate([
    { $match: match },
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    directChatsScanned: 0,
    conversationUpdatesScanned: 0,
    duplicateChatIds: await duplicateCount({}, '$chatId'),
    duplicateBotUsers: await duplicateCount(
      {},
      { bot: '$bot', user: '$user' }
    ),
    duplicateConversations: await duplicateCount({}, '$conversation'),
    invalidChatIdentity: 0,
    invalidBotReference: 0,
    invalidUserReference: 0,
    invalidConversationIdentity: 0,
    invalidMembershipProjection: 0,
    invalidChatState: 0,
    invalidRetention: 0,
    invalidUpdateConversationReference: 0,
    migrated: {
      humanDirectChatsConvertedToBotChats: 0,
      historicalMessagesExposed: 0,
      directKeysInferred: 0,
      recordsDeleted: 0,
    },
  };

  const conversationIds = [];
  for await (const chat of BotDirectChat.find({})
    .select('+user')
    .sort({ _id: 1 })
    .cursor()) {
    report.directChatsScanned += 1;
    conversationIds.push(chat.conversation);
    const [bot, user, conversation, memberships] = await Promise.all([
      BotAccount.findById(chat.bot).lean(),
      User.findById(chat.user).lean(),
      Conversation.findById(chat.conversation).select('+directKey').lean(),
      ConversationMember.find({
        conversation: chat.conversation,
      }).lean(),
    ]);
    if (!UUID_PATTERN.test(chat.chatId || '')) {
      report.invalidChatIdentity += 1;
    }
    if (!bot) report.invalidBotReference += 1;
    if (!user) report.invalidUserReference += 1;
    if (
      !bot
      || !user
      || !conversation
      || conversation.type !== 'bot'
      || conversation.directKey !== buildBotConversationKey(bot._id, user._id)
      || String(conversation.createdBy) !== String(user._id)
      || String(conversation.owner) !== String(user._id)
    ) {
      report.invalidConversationIdentity += 1;
    }
    if (
      memberships.length !== 1
      || String(memberships[0]?.user) !== String(chat.user)
      || (
        chat.status === 'active'
        && memberships[0]?.status !== 'active'
      )
      || (
        chat.status === 'stopped'
        && memberships[0]?.status !== 'left'
      )
    ) {
      report.invalidMembershipProjection += 1;
    }
    if (
      !['active', 'stopped'].includes(chat.status)
      || !Number.isSafeInteger(chat.version)
      || chat.version < 0
      || (chat.status === 'active' && chat.stoppedAt)
      || (chat.status === 'stopped' && !(chat.stoppedAt instanceof Date))
    ) {
      report.invalidChatState += 1;
    }
    if (!(chat.retentionReviewAt instanceof Date)) {
      report.invalidRetention += 1;
    }
  }

  if (conversationIds.length) {
    const updates = await BotUpdate.find({
      sourceConversation: { $in: conversationIds },
    }).select('sourceConversation').lean();
    report.conversationUpdatesScanned = updates.length;
    const known = new Set(conversationIds.map(String));
    report.invalidUpdateConversationReference = updates.filter(
      update => !known.has(String(update.sourceConversation))
    ).length;
  }
  const orphanedUpdateRows = await BotUpdate.aggregate([
    { $match: { sourceConversation: { $type: 'objectId' } } },
    {
      $lookup: {
        from: Conversation.collection.name,
        localField: 'sourceConversation',
        foreignField: '_id',
        as: 'conversationRow',
      },
    },
    { $match: { conversationRow: { $size: 0 } } },
    { $count: 'count' },
  ]);
  report.invalidUpdateConversationReference += Number(
    orphanedUpdateRows[0]?.count || 0
  );

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-direct-chat-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED === 'true'
  ) {
    throw new Error(
      'Disable all CHAT_PHASE7_BOT_* flags before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Bot direct-chat migration blocked by: ${blockers.join(', ')}`
    );
  }
  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-direct-chat-migration] Failed:', error.message);
  process.exitCode = 1;
});
