#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelJoinRequest = require('../models/ChannelJoinRequest');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const User = require('../models/User');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-access-foundation');

const duplicatePendingCount = async () => {
  const rows = await ChannelJoinRequest.aggregate([
    { $match: { status: 'pending' } },
    {
      $group: {
        _id: { channel: '$channel', user: '$user' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const now = new Date();
  const channels = await Channel.find({}).select('_id conversation accessMode').lean();
  const channelConversations = await Conversation.find({ type: 'channel' })
    .select('_id')
    .lean();
  const conversationIds = channelConversations.map(conversation => conversation._id);
  const channelByConversation = new Map(
    channels.map(channel => [String(channel.conversation), channel])
  );
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    channelsScanned: channels.length,
    channelInvitesScanned: 0,
    joinRequestsScanned: 0,
    invalidVisibilityAccessCombinations: 0,
    missingOrDivergentActivePublicIdentities: 0,
    unexpectedPrivateActivePublicIdentities: 0,
    orphanChannelPublicIdentities: 0,
    invalidInviteLinks: 0,
    invalidInviteTokenHashes: 0,
    duplicatePendingRequests: await duplicatePendingCount(),
    invalidJoinRequestLinks: 0,
    missingJoinRequestUsers: 0,
    nonCurrentJoinRequestEncryption: 0,
    unreadableJoinRequestEncryption: 0,
    invalidJoinRequestStateProjections: 0,
    expiredPendingRequests: await ChannelJoinRequest.countDocuments({
      status: 'pending',
      requestExpiresAt: { $lte: now },
    }),
    expiredUsernameRedirects: await ConversationPublicIdentity.countDocuments({
      conversation: { $in: conversationIds },
      status: 'redirect',
      expiresAt: { $lte: now },
    }),
    migrated: {
      publicUsernamesInferredFromTitles: 0,
      subscribersInferredFromInviteUseCounts: 0,
      joinRequestsInferredFromMemberships: 0,
      plaintextRequestTextCopied: 0,
      recordsDeleted: 0,
    },
  };

  for (const channel of channels) {
    const conversation = await Conversation.findOne({
      _id: channel.conversation,
      type: 'channel',
    }).lean();
    if (!conversation) {
      report.invalidVisibilityAccessCombinations += 1;
      continue;
    }
    const activeIdentity = await ConversationPublicIdentity.findOne({
      conversation: conversation._id,
      status: 'active',
    }).lean();
    if (conversation.visibility === 'public') {
      if (!['open', 'request'].includes(channel.accessMode)) {
        report.invalidVisibilityAccessCombinations += 1;
      }
      if (
        !activeIdentity
        || activeIdentity.username !== conversation.publicUsername
        || activeIdentity.skeleton !== conversation.publicUsernameSkeleton
      ) {
        report.missingOrDivergentActivePublicIdentities += 1;
      }
    } else {
      if (channel.accessMode === 'open' || conversation.publicUsername) {
        report.invalidVisibilityAccessCombinations += 1;
      }
      if (activeIdentity) report.unexpectedPrivateActivePublicIdentities += 1;
    }
  }

  const identityCursor = ConversationPublicIdentity.find({
    conversation: { $in: conversationIds },
  }).sort({ _id: 1 }).cursor();
  for await (const identity of identityCursor) {
    if (!channelByConversation.has(String(identity.conversation))) {
      report.orphanChannelPublicIdentities += 1;
    }
  }

  const inviteCursor = ConversationInviteLink.find({
    conversation: { $in: conversationIds },
  }).select('+tokenHash').sort({ _id: 1 }).cursor();
  for await (const invite of inviteCursor) {
    report.channelInvitesScanned += 1;
    if (!channelByConversation.has(String(invite.conversation))) {
      report.invalidInviteLinks += 1;
    }
    if (!/^[a-f0-9]{64}$/i.test(invite.tokenHash || '')) {
      report.invalidInviteTokenHashes += 1;
    }
    if (
      invite.useCount < 0
      || (invite.maxUses && invite.useCount > invite.maxUses)
      || (invite.status === 'revoked' && !invite.revokedAt)
    ) {
      report.invalidInviteLinks += 1;
    }
  }

  const requestCursor = ChannelJoinRequest.find({})
    .select('+encryptedMessage +encryptedDecisionReason')
    .sort({ _id: 1 })
    .cursor();
  for await (const request of requestCursor) {
    report.joinRequestsScanned += 1;
    const channel = channels.find(row => String(row._id) === String(request.channel));
    if (
      !channel
      || String(channel.conversation) !== String(request.conversation)
      || (request.source === 'invite' && !request.inviteLink)
      || (request.source === 'public' && request.inviteLink)
    ) {
      report.invalidJoinRequestLinks += 1;
    }
    if (request.inviteLink) {
      const invite = await ConversationInviteLink.exists({
        _id: request.inviteLink,
        conversation: request.conversation,
      });
      if (!invite) report.invalidJoinRequestLinks += 1;
    }
    if (!await User.exists({ _id: request.user })) {
      report.missingJoinRequestUsers += 1;
    }
    for (const value of [
      request.encryptedMessage,
      request.encryptedDecisionReason,
    ]) {
      if (!value) continue;
      if (!isCurrentEncryption(value)) {
        report.nonCurrentJoinRequestEncryption += 1;
      } else {
        try {
          decrypt(value);
        } catch {
          report.unreadableJoinRequestEncryption += 1;
        }
      }
    }
    const invalidState = (
      (request.status === 'pending' && Boolean(request.decidedAt))
      || (request.status !== 'pending' && !request.decidedAt)
      || (request.status === 'pending' && Boolean(request.decidedBy))
      || (request.status === 'pending' && Boolean(request.encryptedDecisionReason))
    );
    if (invalidState) report.invalidJoinRequestStateProjections += 1;
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-access-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_ACCESS_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_ACCESS_ENABLED before migration execution'
    );
  }
  const blockers = [
    'invalidVisibilityAccessCombinations',
    'missingOrDivergentActivePublicIdentities',
    'unexpectedPrivateActivePublicIdentities',
    'orphanChannelPublicIdentities',
    'invalidInviteLinks',
    'invalidInviteTokenHashes',
    'duplicatePendingRequests',
    'invalidJoinRequestLinks',
    'missingJoinRequestUsers',
    'nonCurrentJoinRequestEncryption',
    'unreadableJoinRequestEncryption',
    'invalidJoinRequestStateProjections',
    'expiredPendingRequests',
  ].filter(key => report[key] > 0);
  if (blockers.length) {
    throw new Error(`Channel access migration blocked by: ${blockers.join(', ')}`);
  }
  return report;
};

const main = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

main().catch(error => {
  console.error('[channel-access-migration] Failed:', error.message);
  process.exitCode = 1;
});
