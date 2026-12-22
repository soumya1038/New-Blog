const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostForward = require('../models/ChannelPostForward');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const { decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { validateRichMessage } = require('../utils/richMessageValidation');
const {
  assertChannelPermission,
  getChannelContext,
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const {
  authorSnapshot,
  createChannelPostRecord,
  normalizePostNumber,
  serializeChannelPost,
} = require('./channelPostService');
const {
  normalizeClientMessageId,
} = require('./orderedMessageCommandService');
const { runGroupCommandGate } = require('./groupCommandGateService');
const { authorizeChannelPostForward } = require('./chatForwardSourceService');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const richPostError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelRichPosts')) {
    throw richPostError(404, 'Rich channel posts are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeIdentityMode = value => {
  const mode = String(value || 'channel').trim().toLowerCase();
  if (!['channel', 'administrator'].includes(mode)) {
    throw richPostError(
      400,
      'Posting identity must be channel or administrator',
      'INVALID_POSTING_IDENTITY'
    );
  }
  return mode;
};
const normalizePollSelections = ({ requested, poll }) => {
  if (
    !Array.isArray(requested)
    || requested.length < 1
    || requested.length > 10
  ) {
    throw richPostError(400, 'Invalid poll selection', 'INVALID_POLL_SELECTION');
  }
  const indexes = requested.map(Number).sort((left, right) => left - right);
  if (
    indexes.some(index => !Number.isInteger(index) || index < 0 || index >= poll.options.length)
    || new Set(indexes).size !== indexes.length
  ) {
    throw richPostError(400, 'Invalid poll selection', 'INVALID_POLL_SELECTION');
  }
  if ((!poll.multipleChoice || poll.quiz) && indexes.length !== 1) {
    throw richPostError(400, 'Choose exactly one option', 'INVALID_POLL_SELECTION');
  }
  return indexes;
};
const readStoredPoll = message => {
  if (message.type !== 'poll' || !message.richPayload) {
    throw richPostError(404, 'Channel poll not found', 'CHANNEL_POLL_NOT_FOUND');
  }
  return JSON.parse(
    message.encrypted === false
      ? message.richPayload
      : decrypt(message.richPayload)
  );
};
const sameIndexes = (left = [], right = []) => (
  left.length === right.length
  && left.every((value, index) => value === right[index])
);
const forwardRetentionReviewAt = () => {
  const days = Math.max(
    1,
    Math.min(
      3650,
      Number(process.env.CHAT_CHANNEL_FORWARD_RETENTION_REVIEW_DAYS) || 180
    )
  );
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
};

const requireChannelPoll = async ({
  context,
  postNumber,
  session = null,
}) => {
  const safePostNumber = normalizePostNumber(postNumber);
  const historyStart = Math.max(
    1,
    Number(context.membership.historyStartSequence) || 1
  );
  if (safePostNumber < historyStart) {
    throw richPostError(404, 'Channel poll not found', 'CHANNEL_POLL_NOT_FOUND');
  }
  const message = await Message.findOne({
    channel: context.channel._id,
    conversation: context.conversation._id,
    channelPostNumber: safePostNumber,
    type: 'poll',
    deletedForEveryone: { $ne: true },
  }).session(session);
  if (!message) {
    throw richPostError(404, 'Channel poll not found', 'CHANNEL_POLL_NOT_FOUND');
  }
  return message;
};

const readChannelPollState = async ({
  context,
  message,
  userId,
  session = null,
}) => {
  const poll = readStoredPoll(message);
  const [aggregates, metric, ownVote] = await Promise.all([
    ChannelPollOptionAggregate.find({ message: message._id })
      .sort({ optionIndex: 1 })
      .select('optionIndex count')
      .session(session)
      .lean(),
    ChannelPostMetric.findOne({ message: message._id })
      .select('pollVoterCount version')
      .session(session)
      .lean(),
    MessagePollVote.findOne({ message: message._id, user: userId })
      .select('optionIndexes version')
      .session(session)
      .lean(),
  ]);
  const counts = Array(poll.options.length).fill(0);
  aggregates.forEach(row => {
    if (row.optionIndex < counts.length) counts[row.optionIndex] = row.count;
  });
  const state = {
    postNumber: message.channelPostNumber,
    version: message.version,
    counts,
    totalVoters: Number(metric?.pollVoterCount || 0),
    myOptionIndexes: ownVote?.optionIndexes || [],
    myVoteVersion: ownVote?.version ?? null,
    anonymous: poll.anonymous !== false,
    multipleChoice: poll.multipleChoice === true,
    quiz: poll.quiz === true,
    closed: false,
  };
  if (poll.quiz && ownVote) {
    state.correctOptionIndex = poll.correctOptionIndex;
    state.explanation = poll.explanation || '';
  }
  return state;
};

const publishChannelPollPost = async ({
  channelKey,
  actorUserId,
  payload,
  clientMessageId,
  identityMode = 'channel',
  silent = false,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const validation = validateRichMessage('poll', payload);
  if (validation.error) {
    throw richPostError(400, validation.error, 'INVALID_RICH_PAYLOAD');
  }
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeIdentityMode = normalizeIdentityMode(identityMode);
  if (typeof silent !== 'boolean') {
    throw richPostError(400, 'silent must be boolean', 'INVALID_SILENT_SETTING');
  }
  const execute = () => runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'publishPosts' });
    const existing = await Message.findOne({
      conversation: context.conversation._id,
      sender: context.userId,
      clientMessageId: safeClientMessageId,
    }).session(session);
    if (existing) {
      const sameCommand = (
        String(existing.channel) === String(context.channel._id)
        && existing.type === 'poll'
        && JSON.stringify(readStoredPoll(existing)) === JSON.stringify(validation.value)
        && existing.channelIdentityMode === safeIdentityMode
        && existing.silent === silent
      );
      if (!sameCommand) {
        throw richPostError(
          409,
          'Poll idempotency key was used with different data',
          'IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        post: serializeChannelPost(existing),
        pollState: await readChannelPollState({
          context,
          message: existing,
          userId: context.userId,
          session,
        }),
        idempotentReplay: true,
      };
    }
    const snapshot = await authorSnapshot({
      context,
      identityMode: safeIdentityMode,
      session,
    });
    const message = await createChannelPostRecord({
      context,
      author: { ...snapshot, identityMode: safeIdentityMode },
      clientMessageId: safeClientMessageId,
      type: 'poll',
      content: '[Poll]',
      richPayload: validation.value,
      silent,
      searchText: [
        validation.value.question,
        ...validation.value.options,
      ].join(' '),
      session,
    });
    await ChannelPollOptionAggregate.insertMany(
      validation.value.options.map((_, optionIndex) => ({
        channel: context.channel._id,
        conversation: context.conversation._id,
        message: message._id,
        optionIndex,
        count: 0,
      })),
      { session, ordered: true }
    );
    return {
      post: serializeChannelPost(message),
      pollState: await readChannelPollState({
        context,
        message,
        userId: context.userId,
        session,
      }),
      idempotentReplay: false,
    };
  });
  return runGroupCommandGate({
    groupId: `channel:${safeChannelKey}`,
    work: execute,
  });
};

const getChannelPollState = async ({ channelKey, userId, postNumber }) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const message = await requireChannelPoll({ context, postNumber });
  return readChannelPollState({
    context,
    message,
    userId: context.userId,
  });
};

const voteChannelPoll = async ({
  channelKey,
  userId,
  postNumber,
  optionIndexes,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId,
      session,
    });
    const message = await requireChannelPoll({
      context,
      postNumber,
      session,
    });
    const poll = readStoredPoll(message);
    const selected = normalizePollSelections({
      requested: optionIndexes,
      poll,
    });
    const existing = await MessagePollVote.findOne({
      message: message._id,
      user: context.userId,
    }).session(session);
    if (existing && sameIndexes(existing.optionIndexes, selected)) {
      return {
        changed: false,
        state: await readChannelPollState({
          context,
          message,
          userId: context.userId,
          session,
        }),
      };
    }
    for (const optionIndex of existing?.optionIndexes || []) {
      const decremented = await ChannelPollOptionAggregate.updateOne(
        {
          message: message._id,
          optionIndex,
          count: { $gt: 0 },
        },
        { $inc: { count: -1 } },
        { session }
      );
      if (decremented.modifiedCount !== 1) {
        throw richPostError(
          409,
          'Poll aggregate is inconsistent',
          'CHANNEL_POLL_COUNTER_MISMATCH'
        );
      }
    }
    for (const optionIndex of selected) {
      const incremented = await ChannelPollOptionAggregate.updateOne(
        { message: message._id, optionIndex },
        { $inc: { count: 1 } },
        { session }
      );
      if (incremented.modifiedCount !== 1) {
        throw richPostError(
          409,
          'Poll aggregate is inconsistent',
          'CHANNEL_POLL_COUNTER_MISMATCH'
        );
      }
    }
    await MessagePollVote.findOneAndUpdate(
      { message: message._id, user: context.userId },
      {
        $set: {
          conversation: context.conversation._id,
          optionIndexes: selected,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true, runValidators: true }
    );
    const [updatedMessage, metric] = await Promise.all([
      Message.findByIdAndUpdate(
        message._id,
        { $inc: { version: 1 } },
        { returnDocument: 'after', session }
      ),
      ChannelPostMetric.findOneAndUpdate(
        { message: message._id },
        {
          $inc: {
            ...(existing ? {} : { pollVoterCount: 1 }),
            version: 1,
          },
        },
        { returnDocument: 'after', session }
      ),
    ]);
    if (!updatedMessage || !metric) {
      throw richPostError(
        409,
        'Poll metric is inconsistent',
        'CHANNEL_POLL_COUNTER_MISMATCH'
      );
    }
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: context.conversation._id,
      conversationSequence: message.sequence,
      audienceType: 'active_conversation_members',
      eventType: 'message.poll_updated',
      payload: {
        messageId: message._id,
        conversationId: context.conversation._id,
        sequence: message.sequence,
        channelId: context.channel._id,
        channelKey: context.channel.key,
        postNumber: message.channelPostNumber,
        version: updatedMessage.version,
        metricVersion: metric.version,
      },
    }], { session });
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      increments: existing
        ? { pollVotesChanged: 1 }
        : { pollVotersAdded: 1 },
      session,
    });
    return {
      changed: true,
      state: await readChannelPollState({
        context,
        message: updatedMessage,
        userId: context.userId,
        session,
      }),
    };
  });
};

const publishChannelMediaAlbum = async ({
  channelKey,
  actorUserId,
  assetIds,
  clientMessageId,
  caption = '',
  identityMode = 'channel',
  silent = false,
  allowDownload = true,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  if (
    !Array.isArray(assetIds)
    || assetIds.length < 1
    || assetIds.length > 10
    || new Set(assetIds.map(String)).size !== assetIds.length
    || assetIds.some(id => !mongoose.isValidObjectId(id))
  ) {
    throw richPostError(
      400,
      'Between 1 and 10 unique media assets are required',
      'INVALID_MEDIA_ASSETS'
    );
  }
  const safeBaseClientMessageId = normalizeClientMessageId(clientMessageId);
  if (safeBaseClientMessageId.length > 150) {
    throw richPostError(
      400,
      'Client message ID is too long for an album',
      'INVALID_CLIENT_MESSAGE_ID'
    );
  }
  const safeCaption = String(caption || '').trim();
  if (safeCaption.length > 1024) {
    throw richPostError(
      400,
      'Media caption must be 1024 characters or fewer',
      'INVALID_CAPTION'
    );
  }
  const safeIdentityMode = normalizeIdentityMode(identityMode);
  if (typeof silent !== 'boolean' || typeof allowDownload !== 'boolean') {
    throw richPostError(400, 'Invalid album settings', 'INVALID_ALBUM_SETTINGS');
  }
  const typeByKind = {
    image: 'image',
    video: 'video',
    audio: 'audio',
    voice: 'voice',
    video_note: 'video_note',
    document: 'document',
    gif: 'gif',
    sticker: 'sticker',
  };
  const execute = () => runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'publishPosts' });
    const perMessageIds = assetIds.map((_, index) => (
      assetIds.length === 1
        ? safeBaseClientMessageId
        : `${safeBaseClientMessageId}:${index}`
    ));
    const existing = await Message.find({
      conversation: context.conversation._id,
      sender: context.userId,
      clientMessageId: { $in: perMessageIds },
    }).sort({ sequence: 1 }).session(session);
    if (existing.length) {
      const byClientId = new Map(existing.map(row => [row.clientMessageId, row]));
      const replayRows = perMessageIds.map(id => byClientId.get(id));
      const sameGroup = replayRows.every(Boolean)
        && (
          replayRows.length === 1
          || (
            replayRows[0].mediaGroupId
            && replayRows.every(row => row.mediaGroupId === replayRows[0].mediaGroupId)
          )
        );
      const sameCommand = sameGroup && replayRows.every((row, index) => (
        String(row.channel) === String(context.channel._id)
        && String(row.mediaAsset) === String(assetIds[index])
        && row.channelIdentityMode === safeIdentityMode
        && row.silent === silent
        && (
          index !== 0
          || (
            row.caption
              ? decrypt(row.caption) === safeCaption
              : safeCaption === ''
          )
        )
      ));
      if (!sameCommand) {
        throw richPostError(
          409,
          'Album idempotency key was used with different data',
          'IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        posts: replayRows.map(serializeChannelPost),
        mediaGroupId: replayRows[0].mediaGroupId,
        idempotentReplay: true,
      };
    }
    const assets = await ChatMediaAsset.find({
      _id: { $in: assetIds },
      owner: context.userId,
      conversation: context.conversation._id,
      status: 'ready',
      message: null,
    }).session(session);
    const assetById = new Map(assets.map(asset => [String(asset._id), asset]));
    if (assetById.size !== assetIds.length) {
      throw richPostError(
        409,
        'Every media asset must be ready, owned, unused, and in this channel',
        'MEDIA_NOT_READY'
      );
    }
    const orderedAssets = assetIds.map(id => assetById.get(String(id)));
    const snapshot = await authorSnapshot({
      context,
      identityMode: safeIdentityMode,
      session,
    });
    const mediaGroupId = orderedAssets.length > 1 ? crypto.randomUUID() : null;
    const created = [];
    for (let index = 0; index < orderedAssets.length; index += 1) {
      const asset = orderedAssets[index];
      const type = typeByKind[asset.kind];
      if (!type) {
        throw richPostError(400, 'Unsupported channel media type', 'INVALID_MEDIA_ASSET');
      }
      const itemCaption = index === 0 ? safeCaption : '';
      const message = await createChannelPostRecord({
        context,
        author: { ...snapshot, identityMode: safeIdentityMode },
        clientMessageId: perMessageIds[index],
        type,
        content: itemCaption || `[${asset.kind}]`,
        caption: itemCaption || null,
        mediaAsset: asset._id,
        mediaGroupId,
        fileName: asset.originalName,
        fileSize: asset.byteSize,
        mimeType: asset.mimeType,
        allowDownload: context.conversation.contentProtectionEnabled
          ? false
          : allowDownload,
        silent,
        searchText: [itemCaption, asset.originalName].filter(Boolean).join(' '),
        session,
      });
      const linked = await ChatMediaAsset.updateOne(
        {
          _id: asset._id,
          owner: context.userId,
          status: 'ready',
          message: null,
        },
        {
          $set: {
            message: message._id,
            linkedAt: new Date(),
          },
        },
        { session }
      );
      if (linked.modifiedCount !== 1) {
        throw richPostError(409, 'Media asset was already used', 'MEDIA_ALREADY_USED');
      }
      created.push(message);
    }
    return {
      posts: created.map(serializeChannelPost),
      mediaGroupId,
      idempotentReplay: false,
    };
  });
  return runGroupCommandGate({
    groupId: `channel:${safeChannelKey}`,
    work: execute,
  });
};

const recordChannelPostForward = async ({
  sourceMessageId,
  destinationMessageId,
  userId,
}) => {
  requireFeature();
  if (
    !mongoose.isValidObjectId(sourceMessageId)
    || !mongoose.isValidObjectId(destinationMessageId)
  ) {
    throw richPostError(400, 'Invalid channel forward record', 'INVALID_FORWARD');
  }
  return runChannelTransaction(async session => {
    const source = await Message.findOne({
      _id: sourceMessageId,
      channel: { $type: 'objectId' },
      channelPostNumber: { $type: 'number' },
      deletedForEveryone: { $ne: true },
    }).session(session);
    if (!source) {
      throw richPostError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
    }
    const channel = await Channel.findById(source.channel).select('key').session(session).lean();
    if (!channel) {
      throw richPostError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
    }
    const context = await getChannelContext({
      channelKey: channel.key,
      userId,
      session,
    });
    if (context.conversation.contentProtectionEnabled) {
      throw richPostError(
        403,
        'Forwarding is disabled for protected channel content',
        'CHANNEL_CONTENT_PROTECTED'
      );
    }
    const destination = await Message.findOne({
      _id: destinationMessageId,
      sender: context.userId,
      forwardedFrom: source._id,
      deletedForEveryone: { $ne: true },
    }).select('_id conversation').session(session).lean();
    if (!destination) {
      throw richPostError(
        409,
        'Forward destination does not match the channel post',
        'FORWARD_DESTINATION_MISMATCH'
      );
    }
    const existing = await ChannelPostForward.findOne({
      sourceMessage: source._id,
      destinationMessage: destination._id,
    }).session(session).lean();
    if (existing) {
      return { recorded: false, forwardId: existing._id };
    }
    const [forward] = await ChannelPostForward.create([{
      channel: source.channel,
      conversation: source.conversation,
      sourceMessage: source._id,
      sourcePostNumber: source.channelPostNumber,
      destinationMessage: destination._id,
      destinationConversation: destination.conversation,
      forwardedBy: context.userId,
      retentionReviewAt: forwardRetentionReviewAt(),
    }], { session });
    const metric = await ChannelPostMetric.findOneAndUpdate(
      { message: source._id },
      { $inc: { forwardCount: 1, version: 1 } },
      { returnDocument: 'after', session }
    );
    if (!metric) {
      throw richPostError(
        409,
        'Channel post metric is inconsistent',
        'CHANNEL_FORWARD_COUNTER_MISMATCH'
      );
    }
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: source._id,
      conversation: source.conversation,
      conversationSequence: source.sequence,
      audienceType: 'active_conversation_members',
      eventType: 'message.forward_updated',
      payload: {
        messageId: source._id,
        conversationId: source.conversation,
        sequence: source.sequence,
        channelId: source.channel,
        channelKey: channel.key,
        postNumber: source.channelPostNumber,
        forwardCount: metric.forwardCount,
        metricVersion: metric.version,
      },
    }], { session });
    await incrementChannelAnalytics({
      channelId: source.channel,
      conversationId: source.conversation,
      at: forward.createdAt,
      increments: { forwardsRecorded: 1 },
      session,
    });
    return {
      recorded: true,
      forwardId: forward._id,
      forwardCount: metric.forwardCount,
    };
  });
};

const removeUserChannelRichPostData = async ({ userId }) => {
  const chunkSize = Math.max(
    10,
    Math.min(500, Number(process.env.ACCOUNT_CLEANUP_CHUNK_SIZE) || 200)
  );
  let pollVotesDeleted = 0;
  let forwardReceiptsDeleted = 0;
  while (true) {
    const votes = await MessagePollVote.find({ user: userId })
      .sort({ _id: 1 })
      .limit(chunkSize)
      .lean();
    if (!votes.length) break;
    await runChannelTransaction(async session => {
      const messageIds = votes.map(vote => vote.message);
      const channelMessages = await Message.find({
        _id: { $in: messageIds },
        channel: { $type: 'objectId' },
      }).select('_id').session(session).lean();
      const channelMessageIds = new Set(
        channelMessages.map(message => String(message._id))
      );
      for (const vote of votes) {
        if (!channelMessageIds.has(String(vote.message))) continue;
        for (const optionIndex of vote.optionIndexes) {
          const redacted = await ChannelPollOptionAggregate.updateOne(
            { message: vote.message, optionIndex },
            { $inc: { redactedCount: 1 } },
            { session }
          );
          if (redacted.modifiedCount !== 1) {
            throw richPostError(
              409,
              'Poll aggregate is inconsistent during account cleanup',
              'CHANNEL_POLL_COUNTER_MISMATCH'
            );
          }
        }
        const metric = await ChannelPostMetric.updateOne(
          { message: vote.message },
          { $inc: { redactedPollVoterCount: 1, version: 1 } },
          { session }
        );
        if (metric.modifiedCount !== 1) {
          throw richPostError(
            409,
            'Poll metric is inconsistent during account cleanup',
            'CHANNEL_POLL_COUNTER_MISMATCH'
          );
        }
      }
      const removed = await MessagePollVote.deleteMany({
        _id: { $in: votes.map(vote => vote._id) },
        user: userId,
      }).session(session);
      if (removed.deletedCount !== votes.length) {
        throw richPostError(
          409,
          'Poll votes changed during account cleanup',
          'CHANNEL_POLL_CLEANUP_CONFLICT'
        );
      }
      pollVotesDeleted += removed.deletedCount;
    });
  }
  while (true) {
    const forwards = await ChannelPostForward.find({ forwardedBy: userId })
      .select('+forwardedBy')
      .sort({ _id: 1 })
      .limit(chunkSize)
      .lean();
    if (!forwards.length) break;
    await runChannelTransaction(async session => {
      const bySource = new Map();
      forwards.forEach(row => {
        const key = String(row.sourceMessage);
        bySource.set(key, (bySource.get(key) || 0) + 1);
      });
      for (const [sourceMessage, count] of bySource) {
        const metric = await ChannelPostMetric.updateOne(
          { message: sourceMessage },
          { $inc: { redactedForwardCount: count, version: 1 } },
          { session }
        );
        if (metric.modifiedCount !== 1) {
          throw richPostError(
            409,
            'Forward metric is inconsistent during account cleanup',
            'CHANNEL_FORWARD_COUNTER_MISMATCH'
          );
        }
      }
      const removed = await ChannelPostForward.deleteMany({
        _id: { $in: forwards.map(row => row._id) },
        forwardedBy: userId,
      }).session(session);
      if (removed.deletedCount !== forwards.length) {
        throw richPostError(
          409,
          'Forward receipts changed during account cleanup',
          'CHANNEL_FORWARD_CLEANUP_CONFLICT'
        );
      }
      forwardReceiptsDeleted += removed.deletedCount;
    });
  }
  return {
    pollVotesDeleted,
    forwardReceiptsDeleted,
  };
};

module.exports = {
  authorizeChannelPostForward,
  getChannelPollState,
  publishChannelMediaAlbum,
  publishChannelPollPost,
  recordChannelPostForward,
  removeUserChannelRichPostData,
  voteChannelPoll,
};
