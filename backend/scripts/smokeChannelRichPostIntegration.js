#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-rich-post-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostForward = require('../models/ChannelPostForward');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const User = require('../models/User');
const {
  addChannelSubscriber,
  createChannel,
  updateChannel,
} = require('../services/channelFoundationService');
const { publishChannelTextPost } = require('../services/channelPostService');
const {
  authorizeChannelPostForward,
  getChannelPollState,
  publishChannelMediaAlbum,
  publishChannelPollPost,
  recordChannelPostForward,
  removeUserChannelRichPostData,
  voteChannelPoll,
} = require('../services/channelRichPostService');
const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const createReadyAsset = async ({
  owner,
  conversation,
  kind,
  name,
}) => {
  const now = new Date();
  const document = {
    _id: new mongoose.Types.ObjectId(),
    owner,
    conversation,
    kind,
    status: 'ready',
    storageProvider: 'object_storage',
    storageKey: `integration/${crypto.randomUUID()}`,
    mimeType: kind === 'image' ? 'image/png' : 'video/mp4',
    originalName: name,
    byteSize: 1024,
    scan: {
      verdict: 'clean',
      scannedAt: now,
    },
    derivatives: {
      status: 'ready',
      generatedAt: now,
    },
    readyAt: now,
    createdAt: now,
    updatedAt: now,
  };
  // Raw insertion intentionally omits `message` so this integration can
  // validate the fixed partial-index contract before the connected database's
  // legacy sparse index is explicitly migrated.
  await ChatMediaAsset.collection.insertOne(document);
  return document;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel rich-post integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_rich_${runId}_${index}`,
    fullName: `QA Channel Rich ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let channelConversationId = null;
  let directConversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Rich Channel ${runId}`,
    });
    channelConversationId = created.conversationId;
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });

    const pollPayload = {
      question: 'Which option is correct?',
      options: ['First', 'Second', 'Third'],
      quiz: true,
      correctOptionIndex: 1,
      explanation: 'Second is correct.',
      anonymous: true,
    };
    const poll = await publishChannelPollPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      payload: pollPayload,
      clientMessageId: `channel-rich:${runId}:poll`,
    });
    assert.equal(poll.idempotentReplay, false);
    assert.equal(poll.post.postNumber, 1);
    assert.equal(poll.post.type, 'poll');
    assert.equal(
      Object.prototype.hasOwnProperty.call(poll.post.richPayload, 'correctOptionIndex'),
      false
    );
    const replay = await publishChannelPollPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      payload: pollPayload,
      clientMessageId: `channel-rich:${runId}:poll`,
    });
    assert.equal(replay.idempotentReplay, true);
    await expectCode(
      () => publishChannelPollPost({
        channelKey: created.key,
        actorUserId: users[0]._id,
        payload: { ...pollPayload, question: 'Changed question' },
        clientMessageId: `channel-rich:${runId}:poll`,
      }),
      'IDEMPOTENCY_CONFLICT'
    );
    const firstVote = await voteChannelPoll({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      optionIndexes: [0],
    });
    assert.equal(firstVote.changed, true);
    assert.deepEqual(firstVote.state.counts, [1, 0, 0]);
    assert.equal(firstVote.state.correctOptionIndex, 1);
    const duplicateVote = await voteChannelPoll({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      optionIndexes: [0],
    });
    assert.equal(duplicateVote.changed, false);
    const changedVote = await voteChannelPoll({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      optionIndexes: [1],
    });
    assert.deepEqual(changedVote.state.counts, [0, 1, 0]);
    assert.equal(changedVote.state.totalVoters, 1);
    const ownerState = await getChannelPollState({
      channelKey: created.key,
      userId: users[0]._id,
      postNumber: 1,
    });
    assert.equal(
      Object.prototype.hasOwnProperty.call(ownerState, 'correctOptionIndex'),
      false
    );
    assert.equal(
      await ChannelPollOptionAggregate.countDocuments({ message: poll.post.id }),
      3
    );
    assert.equal(
      await MessagePollVote.countDocuments({ message: poll.post.id }),
      1
    );
    const pollEvents = await ChatOutboxEvent.find({
      aggregateId: poll.post.id,
      eventType: 'message.poll_updated',
    }).select('+payload').lean();
    assert.equal(pollEvents.length, 2);
    assert.ok(pollEvents.every(event => (
      event.audienceType === 'active_conversation_members'
      && !Object.prototype.hasOwnProperty.call(event.payload, 'actorUserId')
      && !Object.prototype.hasOwnProperty.call(event.payload, 'memberIds')
    )));

    const assets = await Promise.all([
      createReadyAsset({
        owner: users[0]._id,
        conversation: channelConversationId,
        kind: 'image',
        name: 'one.png',
      }),
      createReadyAsset({
        owner: users[0]._id,
        conversation: channelConversationId,
        kind: 'video',
        name: 'two.mp4',
      }),
    ]);
    const album = await publishChannelMediaAlbum({
      channelKey: created.key,
      actorUserId: users[0]._id,
      assetIds: assets.map(asset => asset._id),
      clientMessageId: `channel-rich:${runId}:album`,
      caption: 'Two safe media items',
    });
    assert.equal(album.idempotentReplay, false);
    assert.ok(album.mediaGroupId);
    assert.deepEqual(album.posts.map(post => post.postNumber), [2, 3]);
    assert.equal(album.posts[0].caption, 'Two safe media items');
    assert.equal(album.posts[1].caption, null);
    assert.ok(album.posts.every(post => post.mediaGroupId === album.mediaGroupId));
    const albumReplay = await publishChannelMediaAlbum({
      channelKey: created.key,
      actorUserId: users[0]._id,
      assetIds: assets.map(asset => asset._id),
      clientMessageId: `channel-rich:${runId}:album`,
      caption: 'Two safe media items',
    });
    assert.equal(albumReplay.idempotentReplay, true);
    assert.equal(
      await ChatMediaAsset.countDocuments({
        _id: { $in: assets.map(asset => asset._id) },
        message: { $type: 'objectId' },
      }),
      2
    );
    await expectCode(
      () => publishChannelMediaAlbum({
        channelKey: created.key,
        actorUserId: users[1]._id,
        assetIds: assets.map(asset => asset._id),
        clientMessageId: `channel-rich:${runId}:subscriber-album`,
      }),
      'CHANNEL_ADMIN_REQUIRED'
    );

    const source = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Forward this channel post',
      clientMessageId: `channel-rich:${runId}:forward-source`,
    });
    await authorizeChannelPostForward({
      message: await Message.findById(source.post.id).lean(),
      userId: users[1]._id,
    });
    const destination = await sendDirectTextCommand({
      senderId: users[1]._id,
      receiverId: users[2]._id,
      content: 'Forward this channel post',
      clientMessageId: `channel-rich:${runId}:forward-destination`,
      forwardedFrom: source.post.id,
      forwardedFromSender: users[0]._id,
      forwardChainDepth: 1,
    });
    directConversationId = destination.message.conversation;
    const recorded = await recordChannelPostForward({
      sourceMessageId: source.post.id,
      destinationMessageId: destination.message._id,
      userId: users[1]._id,
    });
    assert.equal(recorded.recorded, true);
    assert.equal(recorded.forwardCount, 1);
    const recordedReplay = await recordChannelPostForward({
      sourceMessageId: source.post.id,
      destinationMessageId: destination.message._id,
      userId: users[1]._id,
    });
    assert.equal(recordedReplay.recorded, false);
    assert.equal(
      (await ChannelPostMetric.findOne({ message: source.post.id }).lean()).forwardCount,
      1
    );
    assert.equal(await ChannelPostForward.countDocuments({ sourceMessage: source.post.id }), 1);

    await updateChannel({
      channelKey: created.key,
      actorUserId: users[0]._id,
      contentProtectionEnabled: true,
      expectedVersion: 0,
    });
    await expectCode(
      () => authorizeChannelPostForward({
        message: Message.hydrate({
          _id: source.post.id,
          channel: created.id,
          conversation: channelConversationId,
          channelPostNumber: source.post.postNumber,
        }),
        userId: users[1]._id,
      }),
      'CHANNEL_CONTENT_PROTECTED'
    );
    const protectedAsset = await createReadyAsset({
      owner: users[0]._id,
      conversation: channelConversationId,
      kind: 'image',
      name: 'protected.png',
    });
    const protectedAlbum = await publishChannelMediaAlbum({
      channelKey: created.key,
      actorUserId: users[0]._id,
      assetIds: [protectedAsset._id],
      clientMessageId: `channel-rich:${runId}:protected`,
      allowDownload: true,
    });
    assert.equal(protectedAlbum.posts[0].allowDownload, false);

    const redacted = await removeUserChannelRichPostData({
      userId: users[1]._id,
    });
    assert.deepEqual(redacted, {
      pollVotesDeleted: 1,
      forwardReceiptsDeleted: 1,
    });
    assert.equal(await MessagePollVote.countDocuments({ user: users[1]._id }), 0);
    assert.equal(await ChannelPostForward.countDocuments({ forwardedBy: users[1]._id }), 0);
    const redactedPollOption = await ChannelPollOptionAggregate.findOne({
      message: poll.post.id,
      optionIndex: 1,
    }).lean();
    assert.equal(redactedPollOption.count, 1);
    assert.equal(redactedPollOption.redactedCount, 1);
    const redactedPollMetric = await ChannelPostMetric.findOne({
      message: poll.post.id,
    }).lean();
    assert.equal(redactedPollMetric.pollVoterCount, 1);
    assert.equal(redactedPollMetric.redactedPollVoterCount, 1);
    const redactedForwardMetric = await ChannelPostMetric.findOne({
      message: source.post.id,
    }).lean();
    assert.equal(redactedForwardMetric.forwardCount, 1);
    assert.equal(redactedForwardMetric.redactedForwardCount, 1);

    const channel = await Channel.findById(created.id).lean();
    const conversation = await Conversation.findById(channelConversationId).lean();
    assert.equal(channel.postCount, 5);
    assert.equal(conversation.lastSequence, 5);
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ conversation: channelConversationId }),
      5
    );
    assert.equal(
      await ChannelPostMetric.countDocuments({ conversation: channelConversationId }),
      5
    );

    console.log('channel poll privacy/aggregates, secure album idempotency, protected media, and reproducible forward accounting integration smoke ok');
  } finally {
    const conversationIds = [channelConversationId, directConversationId].filter(Boolean);
    if (conversationIds.length) {
      const messages = await Message.find({
        conversation: { $in: conversationIds },
      }).select('_id').lean();
      const messageIds = messages.map(message => message._id);
      await ChannelPostForward.deleteMany({
        $or: [
          { sourceMessage: { $in: messageIds } },
          { destinationMessage: { $in: messageIds } },
        ],
      });
      await ChannelPollOptionAggregate.deleteMany({ message: { $in: messageIds } });
      await MessagePollVote.deleteMany({ message: { $in: messageIds } });
      await ChannelPostMetric.deleteMany({ conversation: { $in: conversationIds } });
      await ChatMediaAsset.deleteMany({ conversation: { $in: conversationIds } });
      await ChatMessageSearchIndex.deleteMany({ conversation: { $in: conversationIds } });
      await ChatOutboxEvent.deleteMany({ conversation: { $in: conversationIds } });
      await Message.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelAnalyticsDailyBucket.deleteMany({
        conversation: { $in: conversationIds },
      });
      await ChannelAdministrator.deleteMany({ conversation: { $in: conversationIds } });
      await ConversationMember.deleteMany({ conversation: { $in: conversationIds } });
      await Channel.deleteMany({ conversation: { $in: conversationIds } });
      await Conversation.deleteMany({ _id: { $in: conversationIds } });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-rich-post-integration] Failed:', error);
  process.exitCode = 1;
});
