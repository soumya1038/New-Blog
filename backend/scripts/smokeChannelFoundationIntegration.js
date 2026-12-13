#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const User = require('../models/User');
const {
  addChannelAdministrator,
  addChannelSubscriber,
  assertUserOwnsNoChannels,
  createChannel,
  getChannel,
  leaveChannel,
  listChannelAdministrators,
  listChannelSubscribers,
  listMyChannels,
  removeChannelAdministrator,
  removeChannelSubscriber,
  updateChannel,
  updateChannelAdministrator,
} = require('../services/channelFoundationService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel foundation integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 5 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_${runId}_${index}`,
    fullName: `QA Channel ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let conversationId = null;
  let channelId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Channel ${runId}`,
      description: 'Channel foundation integration',
    });
    conversationId = created.conversationId;
    channelId = created.id;
    assert.match(created.key, /^[0-9a-f-]{36}$/);
    assert.equal(created.subscriberCount, 1);
    assert.equal(created.administratorCount, 1);
    assert.equal(created.membership.role, 'owner');
    assert.equal(created.administrator.role, 'owner');
    assert.equal(created.administrator.permissions.manageAdministrators, true);

    const storedConversation = await Conversation.findById(conversationId).lean();
    const storedOwnerMember = await ConversationMember.findOne({
      conversation: conversationId,
      user: users[0]._id,
    }).lean();
    assert.equal(storedConversation.type, 'channel');
    assert.equal(storedConversation.visibility, 'private');
    assert.equal(storedOwnerMember.permissions.sendMessages, false);
    assert.equal(storedOwnerMember.permissionTemplate, 'custom');

    await expectCode(
      () => getChannel({ channelKey: created.key, userId: users[4]._id }),
      'CHANNEL_SUBSCRIPTION_REQUIRED'
    );
    const updated = await updateChannel({
      channelKey: created.key,
      actorUserId: users[0]._id,
      title: `QA Channel Updated ${runId}`,
      signaturesEnabled: true,
      expectedVersion: 0,
    });
    assert.equal(updated.version, 1);
    assert.equal(updated.signaturesEnabled, true);
    await expectCode(
      () => updateChannel({
        channelKey: created.key,
        actorUserId: users[0]._id,
        description: 'stale',
        expectedVersion: 0,
      }),
      'CHANNEL_VERSION_CONFLICT'
    );

    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[2]._id,
    });
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    assert.equal((await Channel.findById(channelId).lean()).subscriberCount, 3);

    const subscribersPageOne = await listChannelSubscribers({
      channelKey: created.key,
      actorUserId: users[0]._id,
      limit: 2,
    });
    assert.equal(subscribersPageOne.subscribers.length, 2);
    assert.equal(subscribersPageOne.pagination.hasMore, true);
    const subscribersPageTwo = await listChannelSubscribers({
      channelKey: created.key,
      actorUserId: users[0]._id,
      limit: 2,
      cursor: subscribersPageOne.pagination.nextCursor,
    });
    assert.equal(subscribersPageTwo.subscribers.length, 1);
    assert.equal(subscribersPageTwo.pagination.hasMore, false);
    await expectCode(
      () => listChannelSubscribers({
        channelKey: created.key,
        actorUserId: users[0]._id,
        cursor: 'not-a-cursor',
      }),
      'INVALID_CURSOR'
    );

    const promoted = await addChannelAdministrator({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      template: 'publisher',
      customTitle: 'Publisher',
    });
    assert.equal(promoted.permissions.publishPosts, true);
    assert.equal(promoted.permissions.manageSubscribers, false);
    assert.equal((await Channel.findById(channelId).lean()).administratorCount, 2);
    await expectCode(
      () => addChannelSubscriber({
        channelKey: created.key,
        actorUserId: users[1]._id,
        targetUserId: users[3]._id,
      }),
      'CHANNEL_PERMISSION_DENIED'
    );

    const manager = await updateChannelAdministrator({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      template: 'manager',
      customTitle: 'Manager',
      expectedVersion: 0,
    });
    assert.equal(manager.version, 1);
    assert.equal(manager.permissions.manageSubscribers, true);
    await expectCode(
      () => updateChannelAdministrator({
        channelKey: created.key,
        actorUserId: users[0]._id,
        targetUserId: users[1]._id,
        template: 'publisher',
        expectedVersion: 0,
      }),
      'CHANNEL_ADMIN_VERSION_CONFLICT'
    );
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[1]._id,
      targetUserId: users[3]._id,
    });
    assert.equal((await Channel.findById(channelId).lean()).subscriberCount, 4);

    const publicAdminList = await listChannelAdministrators({
      channelKey: created.key,
      userId: users[3]._id,
    });
    assert.equal(publicAdminList.administrators.length, 2);
    assert.equal(
      Object.prototype.hasOwnProperty.call(publicAdminList.administrators[0], 'permissions'),
      false
    );
    const ownerAdminList = await listChannelAdministrators({
      channelKey: created.key,
      userId: users[0]._id,
    });
    assert.equal(
      Object.prototype.hasOwnProperty.call(ownerAdminList.administrators[0], 'permissions'),
      true
    );

    await removeChannelAdministrator({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      expectedVersion: 1,
    });
    assert.equal((await Channel.findById(channelId).lean()).administratorCount, 1);
    assert.equal(
      (await ConversationMember.findOne({
        conversation: conversationId,
        user: users[1]._id,
      }).lean()).role,
      'subscriber'
    );
    await leaveChannel({ channelKey: created.key, userId: users[1]._id });
    await removeChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[2]._id,
    });
    await leaveChannel({ channelKey: created.key, userId: users[3]._id });
    const counters = await Channel.findById(channelId).lean();
    assert.equal(counters.subscriberCount, 1);
    assert.equal(counters.administratorCount, 1);
    await expectCode(
      () => leaveChannel({ channelKey: created.key, userId: users[0]._id }),
      'CHANNEL_ROLE_MUST_BE_REMOVED'
    );
    await expectCode(
      () => assertUserOwnsNoChannels({ userId: users[0]._id }),
      'CHANNEL_OWNERSHIP_TRANSFER_REQUIRED'
    );

    const mine = await listMyChannels({ userId: users[0]._id, limit: 10 });
    assert.equal(mine.channels.length, 1);
    assert.equal(mine.channels[0].key, created.key);
    assert.equal(mine.channels[0].membership.role, 'owner');
    assert.equal(
      await ChannelAdministrator.countDocuments({
        channel: channelId,
        status: 'active',
        role: 'owner',
      }),
      1
    );

    console.log('channel foundation entity, subscription, ACL, CAS, pagination, and counter integration smoke ok');
  } finally {
    if (channelId) await ChannelAdministrator.deleteMany({ channel: channelId });
    if (conversationId) {
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-foundation-integration] Failed:', error);
  process.exitCode = 1;
});
