#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_GROUP_FANOUT_BATCH_SIZE =
  process.env.CHAT_GROUP_FANOUT_BATCH_SIZE || '500';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-scale-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const {
  incrementChannelAnalytics,
} = require('../services/channelAnalyticsCounterService');
const {
  createChannel,
} = require('../services/channelFoundationService');
const {
  broadcastToActiveConversationMembers,
} = require('../services/groupRealtimeFanoutService');
const {
  publishChannelTextPost,
} = require('../services/channelPostService');

const boundedInteger = (name, fallback, maximum) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 2 || value > maximum) {
    throw new Error(`${name} must be between 2 and ${maximum}`);
  }
  return value;
};
const subscriberCount = boundedInteger(
  'CHAT_CHANNEL_SCALE_SUBSCRIBERS',
  5000,
  50000
);
const maxPublishMs = boundedInteger(
  'CHAT_CHANNEL_SCALE_MAX_PUBLISH_MS',
  10000,
  120000
);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel scale integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const owner = {
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_scale_${runId}`,
    fullName: 'QA Channel Scale Owner',
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let conversationId = null;

  try {
    await User.collection.insertOne(owner);
    const channel = await createChannel({
      ownerUserId: owner._id,
      title: `QA Scale Channel ${runId}`,
    });
    conversationId = channel.conversationId;
    const now = new Date();
    const syntheticMembers = Array.from(
      { length: subscriberCount - 1 },
      () => ({
        _id: new mongoose.Types.ObjectId(),
        conversation: new mongoose.Types.ObjectId(String(conversationId)),
        user: new mongoose.Types.ObjectId(),
        role: 'subscriber',
        status: 'active',
        permissions: {
          sendMessages: false,
          sendMedia: false,
          sendPolls: false,
          inviteMembers: false,
          pinMessages: false,
          manageMessages: false,
          manageMembers: false,
          manageConversation: false,
          manageTopics: false,
          viewAuditLog: false,
        },
        permissionTemplate: 'custom',
        joinedAt: now,
        historyStartSequence: 0,
        createdAt: now,
        updatedAt: now,
      })
    );
    for (let offset = 0; offset < syntheticMembers.length; offset += 1000) {
      await ConversationMember.collection.insertMany(
        syntheticMembers.slice(offset, offset + 1000),
        { ordered: true }
      );
    }
    await Channel.updateOne(
      { _id: channel.id, subscriberCount: 1 },
      { $set: { subscriberCount } }
    );
    await incrementChannelAnalytics({
      channelId: channel.id,
      conversationId,
      at: now,
      increments: { subscriberJoins: subscriberCount - 1 },
    });

    const startedAt = Date.now();
    const published = await publishChannelTextPost({
      channelKey: channel.key,
      actorUserId: owner._id,
      content: 'One durable publish for a large channel audience',
      clientMessageId: `channel-scale:${runId}:post`,
    });
    const publishMs = Date.now() - startedAt;
    assert.ok(
      publishMs <= maxPublishMs,
      `Channel publish took ${publishMs}ms; limit is ${maxPublishMs}ms`
    );
    assert.equal(
      await ConversationMember.countDocuments({
        conversation: conversationId,
        status: 'active',
      }),
      subscriberCount
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        eventType: 'message.created',
      }),
      1
    );
    assert.equal(
      await SyncEvent.countDocuments({ conversation: conversationId }),
      0
    );
    const outbox = await ChatOutboxEvent.findOne({
      conversation: conversationId,
      eventType: 'message.created',
    }).select('+payload').lean();
    assert.equal(outbox.audienceType, 'active_conversation_members');
    assert.equal(
      Object.prototype.hasOwnProperty.call(outbox.payload, 'memberIds'),
      false
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(outbox.payload, 'subscriberIds'),
      false
    );
    assert.equal(
      await ChannelPostMetric.countDocuments({
        message: published.post.id,
      }),
      1
    );
    assert.equal(
      (await Conversation.findById(conversationId).lean()).lastSequence,
      1
    );

    const emissions = [];
    const io = {
      to(rooms) {
        const emission = { rooms: [...rooms], eventName: '', payload: null };
        return {
          except() {
            return this;
          },
          emit(eventName, payload) {
            emission.eventName = eventName;
            emission.payload = payload;
            emissions.push(emission);
          },
        };
      },
    };
    const fanout = await broadcastToActiveConversationMembers({
      io,
      conversationId,
      eventName: 'message:receive:group',
      payload: outbox.payload,
      conversationSequence: 1,
    });
    assert.equal(fanout.recipients, subscriberCount);
    assert.equal(
      fanout.batches,
      Math.ceil(subscriberCount / fanout.batchSize)
    );
    assert.equal(
      emissions.reduce((sum, emission) => sum + emission.rooms.length, 0),
      subscriberCount
    );
    assert.equal(
      new Set(emissions.flatMap(emission => emission.rooms)).size,
      subscriberCount
    );

    console.log(JSON.stringify({
      status: 'ok',
      subscribers: subscriberCount,
      publishMs,
      durableOutboxRows: 1,
      durablePerSubscriberSyncRows: 0,
      realtimeBatches: fanout.batches,
      fanoutBatchSize: fanout.batchSize,
    }));
  } finally {
    if (conversationId) {
      await ChannelPostMetric.deleteMany({ conversation: conversationId });
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ChatMessageSearchIndex.deleteMany({ conversation: conversationId });
      await ChatOutboxEvent.deleteMany({ conversation: conversationId });
      await SyncEvent.deleteMany({ conversation: conversationId });
      await Message.deleteMany({ conversation: conversationId });
      await ChannelAdministrator.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteOne({ _id: owner._id });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-scale-integration] Failed:', error);
  process.exitCode = 1;
});
