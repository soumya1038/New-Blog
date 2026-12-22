#!/usr/bin/env node
require('dotenv').config();

const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const {
  CHANNEL_ADMIN_PERMISSION_TEMPLATES,
} = require('../utils/channelPermissionTemplates');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-foundation');
const keyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const blankConversationPermissions = () => Object.fromEntries(
  GROUP_PERMISSION_KEYS.map(key => [key, false])
);

const duplicateCount = async (Model, groupId) => {
  const rows = await Model.aggregate([
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const inspect = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    channelConversationsScanned: 0,
    channelsScanned: 0,
    channelConversationsMissingProfile: 0,
    channelProfileOrphans: 0,
    duplicateChannelKeys: 0,
    duplicateChannelConversations: 0,
    invalidChannelKeys: 0,
    channelOwnerMismatches: 0,
    channelSubscriberCounterMismatches: 0,
    channelAdministratorCounterMismatches: 0,
    channelsMissingActiveOwnerMembership: 0,
    channelsMissingActiveOwnerAdministrator: 0,
    channelsWithMultipleActiveOwners: 0,
    activeAdministratorMembershipMismatches: 0,
    migrated: {
      channelProfilesCreated: 0,
      ownerMembershipsCreated: 0,
      ownerAdministratorsCreated: 0,
      channelCountersBackfilled: 0,
      channelOwnershipInferred: 0,
      subscribersInferredFromLegacyArrays: 0,
      recordsDeleted: 0,
    },
  };

  const conversationIds = await Conversation.find({
    type: 'channel',
  }).distinct('_id');
  report.channelConversationsScanned = conversationIds.length;
  report.channelsScanned = await Channel.countDocuments({});
  report.channelConversationsMissingProfile = await Conversation.countDocuments({
    type: 'channel',
    _id: { $nin: await Channel.distinct('conversation') },
  });
  report.channelProfileOrphans = await Channel.countDocuments({
    conversation: { $nin: conversationIds },
  });
  report.duplicateChannelKeys = await duplicateCount(Channel, '$key');
  report.duplicateChannelConversations = await duplicateCount(Channel, '$conversation');
  report.invalidChannelKeys = await Channel.countDocuments({
    key: { $not: keyPattern },
  });

  const counterRepairs = [];
  const channelCursor = Channel.find({}).sort({ _id: 1 }).cursor();
  for await (const channel of channelCursor) {
    const conversation = await Conversation.findOne({
      _id: channel.conversation,
      type: 'channel',
    }).select('_id owner createdBy').lean();
    if (!conversation) continue;
    const expectedOwner = conversation.owner || conversation.createdBy;
    if (!expectedOwner || String(expectedOwner) !== String(channel.owner)) {
      report.channelOwnerMismatches += 1;
    }
    const [subscriberCount, administratorCount, ownerMembershipCount, ownerAdministratorCount] = await Promise.all([
      ConversationMember.countDocuments({
        conversation: conversation._id,
        status: 'active',
        role: { $in: ['owner', 'admin', 'subscriber'] },
      }),
      ChannelAdministrator.countDocuments({
        channel: channel._id,
        status: 'active',
        role: { $in: ['owner', 'admin'] },
      }),
      ConversationMember.countDocuments({
        conversation: conversation._id,
        user: expectedOwner,
        status: 'active',
        role: 'owner',
      }),
      ChannelAdministrator.countDocuments({
        channel: channel._id,
        conversation: conversation._id,
        user: expectedOwner,
        status: 'active',
        role: 'owner',
      }),
    ]);
    const activeOwnerAdminCount = await ChannelAdministrator.countDocuments({
      channel: channel._id,
      status: 'active',
      role: 'owner',
    });
    if (Number(channel.subscriberCount) !== subscriberCount) {
      report.channelSubscriberCounterMismatches += 1;
    }
    if (Number(channel.administratorCount) !== administratorCount) {
      report.channelAdministratorCounterMismatches += 1;
    }
    if (ownerMembershipCount !== 1) {
      report.channelsMissingActiveOwnerMembership += 1;
    }
    if (ownerAdministratorCount !== 1) {
      report.channelsMissingActiveOwnerAdministrator += 1;
    }
    if (activeOwnerAdminCount > 1) {
      report.channelsWithMultipleActiveOwners += 1;
    }
    const activeAdministrators = await ChannelAdministrator.find({
      channel: channel._id,
      status: 'active',
      role: 'admin',
    }).select('user').lean();
    if (activeAdministrators.length) {
      const matchingMemberships = await ConversationMember.countDocuments({
        conversation: conversation._id,
        status: 'active',
        role: 'admin',
        user: { $in: activeAdministrators.map(row => row.user) },
      });
      report.activeAdministratorMembershipMismatches += (
        activeAdministrators.length - matchingMemberships
      );
    }
    if (
      Number(channel.subscriberCount) !== subscriberCount
      || Number(channel.administratorCount) !== administratorCount
    ) {
      counterRepairs.push({
        channelId: channel._id,
        subscriberCount,
        administratorCount,
      });
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error('Execution requires --execute --confirm-channel-foundation');
  }
  if (process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED before migration execution');
  }
  const blockers = [
    'channelProfileOrphans',
    'duplicateChannelKeys',
    'duplicateChannelConversations',
    'invalidChannelKeys',
    'channelOwnerMismatches',
    'channelsMissingActiveOwnerMembership',
    'channelsMissingActiveOwnerAdministrator',
    'channelsWithMultipleActiveOwners',
    'activeAdministratorMembershipMismatches',
  ].filter(key => report[key] > 0);
  if (blockers.length) {
    throw new Error(`Channel foundation migration blocked by: ${blockers.join(', ')}`);
  }

  const missingConversations = await Conversation.find({
    type: 'channel',
    _id: { $nin: await Channel.distinct('conversation') },
  }).sort({ _id: 1 });
  for (const conversation of missingConversations) {
    const ownerId = conversation.owner || conversation.createdBy;
    if (!ownerId) {
      throw new Error(`Channel conversation ${conversation._id} has no authoritative owner`);
    }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const membershipBefore = await ConversationMember.exists({
          conversation: conversation._id,
          user: ownerId,
        }).session(session);
        await ConversationMember.findOneAndUpdate(
          { conversation: conversation._id, user: ownerId },
          {
            $setOnInsert: { conversation: conversation._id, user: ownerId },
            $set: {
              role: 'owner',
              status: 'active',
              permissions: blankConversationPermissions(),
              permissionTemplate: 'custom',
              joinedAt: conversation.createdAt || new Date(),
              historyStartSequence: 0,
              leftAt: null,
            },
          },
          { upsert: true, returnDocument: 'after', session, setDefaultsOnInsert: true }
        );
        const subscriberCount = await ConversationMember.countDocuments({
          conversation: conversation._id,
          status: 'active',
          role: { $in: ['owner', 'admin', 'subscriber'] },
        }).session(session);
        const [channel] = await Channel.create([{
          key: crypto.randomUUID(),
          conversation: conversation._id,
          owner: ownerId,
          status: conversation.status === 'archived' ? 'archived' : 'active',
          subscriberCount,
          administratorCount: 1,
          version: 0,
        }], { session });
        await ChannelAdministrator.create([{
          channel: channel._id,
          conversation: conversation._id,
          user: ownerId,
          role: 'owner',
          status: 'active',
          customTitle: 'Owner',
          permissions: { ...CHANNEL_ADMIN_PERMISSION_TEMPLATES.owner },
          addedBy: ownerId,
          version: 0,
        }], { session });
        report.migrated.channelProfilesCreated += 1;
        if (!membershipBefore) report.migrated.ownerMembershipsCreated += 1;
        report.migrated.ownerAdministratorsCreated += 1;
      });
    } finally {
      await session.endSession();
    }
  }

  for (const repair of counterRepairs) {
    await Channel.updateOne(
      { _id: repair.channelId },
      {
        $set: {
          subscriberCount: repair.subscriberCount,
          administratorCount: repair.administratorCount,
        },
      }
    );
    report.migrated.channelCountersBackfilled += 1;
  }
  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production' && !execute) {
    console.warn('[channel-foundation-migration] Running production dry audit only');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await inspect()));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-foundation-migration] Failed:', error.message);
  process.exitCode = 1;
});
