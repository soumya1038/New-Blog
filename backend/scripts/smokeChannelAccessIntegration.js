#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ACCESS_ENABLED = 'true';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelJoinRequest = require('../models/ChannelJoinRequest');
const Conversation = require('../models/Conversation');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const User = require('../models/User');
const { isCurrentEncryption } = require('../utils/encryption');
const {
  addChannelAdministrator,
  createChannel,
} = require('../services/channelFoundationService');
const {
  createChannelInvite,
  decideChannelJoinRequest,
  expireDueChannelJoinRequests,
  getPublicChannel,
  joinChannelByInvite,
  joinPublicChannel,
  listChannelInvites,
  listChannelJoinRequests,
  removeUserChannelAccessData,
  resolveChannelInvite,
  revokeChannelInvite,
  searchPublicChannels,
  updateChannelAccess,
} = require('../services/channelAccessService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel access integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const firstUsername = `qa_chan_${runId}`;
  const secondUsername = `qa_news_${runId}`;
  const users = Array.from({ length: 6 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_access_${runId}_${index}`,
    fullName: `QA Channel Access ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let conversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Discoverable News ${runId}`,
      description: 'Integration-only public channel',
    });
    conversationId = created.conversationId;
    await expectCode(
      () => getPublicChannel({ username: firstUsername }),
      'PUBLIC_CHANNEL_NOT_FOUND'
    );

    const opened = await updateChannelAccess({
      channelKey: created.key,
      actorUserId: users[0]._id,
      visibility: 'public',
      accessMode: 'open',
      username: firstUsername,
      contentProtectionEnabled: false,
      expectedChannelVersion: 0,
      expectedDiscoveryVersion: 0,
    });
    assert.equal(opened.visibility, 'public');
    assert.equal(opened.accessMode, 'open');
    assert.equal(opened.channelVersion, 1);
    assert.equal(opened.discoveryVersion, 1);
    const publicChannel = await getPublicChannel({ username: firstUsername });
    assert.equal(publicChannel.username, firstUsername);
    assert.equal(Object.prototype.hasOwnProperty.call(publicChannel, 'owner'), false);
    const search = await searchPublicChannels({
      query: 'Discoverable',
      limit: 10,
    });
    assert.equal(search.channels.length, 1);
    assert.equal(search.channels[0].key, created.key);

    const joined = await joinPublicChannel({
      username: firstUsername,
      userId: users[1]._id,
    });
    assert.equal(joined.status, 'joined');
    assert.equal(joined.joined, true);
    const joinedReplay = await joinPublicChannel({
      username: firstUsername,
      userId: users[1]._id,
    });
    assert.equal(joinedReplay.joined, false);
    assert.equal((await Channel.findById(created.id).lean()).subscriberCount, 2);

    await addChannelAdministrator({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      template: 'manager',
      customTitle: 'Access Manager',
    });
    await expectCode(
      () => updateChannelAccess({
        channelKey: created.key,
        actorUserId: users[1]._id,
        visibility: 'private',
        accessMode: 'invite',
        username: '',
        expectedChannelVersion: 1,
        expectedDiscoveryVersion: 1,
      }),
      'CHANNEL_OWNER_REQUIRED'
    );

    const renamed = await updateChannelAccess({
      channelKey: created.key,
      actorUserId: users[0]._id,
      visibility: 'public',
      accessMode: 'request',
      username: secondUsername,
      expectedChannelVersion: 1,
      expectedDiscoveryVersion: 1,
    });
    assert.equal(renamed.channelVersion, 2);
    assert.equal(renamed.discoveryVersion, 2);
    const redirect = await getPublicChannel({ username: firstUsername });
    assert.equal(redirect.username, secondUsername);
    assert.equal(redirect.redirectedFrom, firstUsername);

    const requested = await joinPublicChannel({
      username: secondUsername,
      userId: users[2]._id,
      message: 'Please approve this public request.',
    });
    assert.equal(requested.status, 'requested');
    assert.equal(requested.created, true);
    const requestReplay = await joinPublicChannel({
      username: secondUsername,
      userId: users[2]._id,
      message: 'A repeated message is not a new request.',
    });
    assert.equal(requestReplay.created, false);
    const rawRequest = await ChannelJoinRequest.findById(requested.request.id)
      .select('+encryptedMessage')
      .lean();
    assert.ok(isCurrentEncryption(rawRequest.encryptedMessage));
    assert.notEqual(rawRequest.encryptedMessage, 'Please approve this public request.');
    const queue = await listChannelJoinRequests({
      channelKey: created.key,
      actorUserId: users[1]._id,
      status: 'pending',
    });
    assert.equal(queue.requests.length, 1);
    assert.equal(queue.requests[0].message, 'Please approve this public request.');
    const approved = await decideChannelJoinRequest({
      channelKey: created.key,
      actorUserId: users[1]._id,
      requestId: requested.request.id,
      decision: 'approved',
      reason: 'Meets channel rules.',
      expectedVersion: 0,
    });
    assert.equal(approved.status, 'approved');
    assert.equal(approved.decisionReason, 'Meets channel rules.');
    assert.equal((await Channel.findById(created.id).lean()).subscriberCount, 3);
    await expectCode(
      () => decideChannelJoinRequest({
        channelKey: created.key,
        actorUserId: users[1]._id,
        requestId: requested.request.id,
        decision: 'declined',
        expectedVersion: 0,
      }),
      'JOIN_REQUEST_VERSION_CONFLICT'
    );

    const approvalInvite = await createChannelInvite({
      channelKey: created.key,
      actorUserId: users[1]._id,
      name: 'Managed approval',
      approvalRequired: true,
      maxUses: 1,
      expiresInSeconds: 600,
    });
    assert.match(approvalInvite.token, /^lkc_/);
    const storedInvite = await ConversationInviteLink.findById(
      approvalInvite.invite.id
    ).select('+tokenHash').lean();
    assert.notEqual(storedInvite.tokenHash, approvalInvite.token);
    assert.equal(storedInvite.tokenHash.length, 64);
    const preview = await resolveChannelInvite({ token: approvalInvite.token });
    assert.equal(preview.invite.fingerprint, approvalInvite.invite.fingerprint);
    assert.equal(Object.prototype.hasOwnProperty.call(preview.invite, 'tokenHash'), false);
    const inviteRequest = await joinChannelByInvite({
      token: approvalInvite.token,
      userId: users[3]._id,
      message: 'Invite approval request',
    });
    assert.equal(inviteRequest.status, 'requested');
    const inviteApproved = await decideChannelJoinRequest({
      channelKey: created.key,
      actorUserId: users[1]._id,
      requestId: inviteRequest.request.id,
      decision: 'approved',
      expectedVersion: 0,
    });
    assert.equal(inviteApproved.status, 'approved');
    assert.equal(
      (await ConversationInviteLink.findById(approvalInvite.invite.id).lean()).useCount,
      1
    );
    assert.equal((await Channel.findById(created.id).lean()).subscriberCount, 4);

    const privateAccess = await updateChannelAccess({
      channelKey: created.key,
      actorUserId: users[0]._id,
      visibility: 'private',
      accessMode: 'invite',
      username: '',
      contentProtectionEnabled: true,
      expectedChannelVersion: 2,
      expectedDiscoveryVersion: 2,
    });
    assert.equal(privateAccess.visibility, 'private');
    assert.equal(privateAccess.channelVersion, 3);
    await expectCode(
      () => getPublicChannel({ username: secondUsername }),
      'PUBLIC_CHANNEL_NOT_FOUND'
    );

    const directInvite = await createChannelInvite({
      channelKey: created.key,
      actorUserId: users[0]._id,
      name: 'One direct use',
      approvalRequired: false,
      maxUses: 1,
      expiresInSeconds: 600,
    });
    const directJoin = await joinChannelByInvite({
      token: directInvite.token,
      userId: users[4]._id,
    });
    assert.equal(directJoin.status, 'joined');
    assert.equal(directJoin.joined, true);
    assert.equal((await Channel.findById(created.id).lean()).subscriberCount, 5);
    await expectCode(
      () => joinChannelByInvite({
        token: directInvite.token,
        userId: users[5]._id,
      }),
      'INVITE_UNAVAILABLE'
    );
    const invites = await listChannelInvites({
      channelKey: created.key,
      actorUserId: users[0]._id,
      includeRevoked: true,
      limit: 1,
    });
    assert.equal(invites.invites.length, 1);
    assert.equal(invites.pagination.hasMore, true);
    const revoked = await revokeChannelInvite({
      channelKey: created.key,
      actorUserId: users[0]._id,
      inviteId: directInvite.invite.id,
      expectedVersion: 1,
    });
    assert.equal(revoked.status, 'revoked');
    await expectCode(
      () => revokeChannelInvite({
        channelKey: created.key,
        actorUserId: users[0]._id,
        inviteId: directInvite.invite.id,
        expectedVersion: 1,
      }),
      'INVITE_VERSION_CONFLICT'
    );

    const managerInvite = await createChannelInvite({
      channelKey: created.key,
      actorUserId: users[1]._id,
      name: 'Deleted manager invite',
    });
    const accessCleanup = await removeUserChannelAccessData({
      userId: users[1]._id,
    });
    assert.ok(accessCleanup.invitesDeleted >= 1);
    assert.equal(
      await ConversationInviteLink.countDocuments({ _id: managerInvite.invite.id }),
      0
    );
    assert.equal(
      await ConversationInviteLink.countDocuments({ _id: directInvite.invite.id }),
      1
    );
    const [expiredRequest] = await ChannelJoinRequest.create([{
      channel: created.id,
      conversation: conversationId,
      source: 'public',
      user: users[5]._id,
      requestExpiresAt: new Date(Date.now() - 1000),
    }]);
    assert.equal(await expireDueChannelJoinRequests({ limit: 10 }), 1);
    assert.equal(
      (await ChannelJoinRequest.findById(expiredRequest._id).lean()).status,
      'expired'
    );

    console.log('channel public/redirect discovery, open/request/invite joins, encrypted requests, invite caps/CAS, and scoped account cleanup integration smoke ok');
  } finally {
    if (conversationId) {
      await ChannelJoinRequest.deleteMany({ conversation: conversationId });
      await ConversationInviteLink.deleteMany({ conversation: conversationId });
      await ConversationPublicIdentity.deleteMany({ conversation: conversationId });
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ChannelAdministrator.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-access-integration] Failed:', error);
  process.exitCode = 1;
});
