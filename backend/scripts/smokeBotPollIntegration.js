#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_AUDIT_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_POLLS_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_SEARCH_HMAC_SECRET =
  'qa-chat-search-secret-at-least-thirty-two-characters';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  authenticateBotToken,
  createBot,
  createBotToken,
  runBotTransaction,
  updateBot,
} = require('../services/botFoundationService');
const {
  startBotDirectChat,
} = require('../services/botDirectChatService');
const {
  installBotInGroup,
} = require('../services/botInstallationService');
const {
  closeBotPoll,
  projectBotPollVoteInTransaction,
  sendBotPoll,
} = require('../services/botPollService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const { decrypt } = require('../utils/encryption');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const recordVote = async ({ messageId, userId, optionIndexes }) =>
  runBotTransaction(async session => {
    const message = await Message.findById(messageId).session(session);
    assert.ok(message);
    assert.equal(Boolean(message.pollClosedAt), false);
    const vote = await MessagePollVote.findOneAndUpdate(
      { message: message._id, user: userId },
      {
        $set: {
          conversation: message.conversation,
          optionIndexes,
        },
        $inc: { version: 1 },
      },
      {
        upsert: true,
        returnDocument: 'after',
        runValidators: true,
        session,
        setDefaultsOnInsert: true,
      }
    );
    const updated = await Message.findByIdAndUpdate(
      message._id,
      { $inc: { version: 1 } },
      { returnDocument: 'after', session }
    );
    await projectBotPollVoteInTransaction({
      message: updated,
      vote,
      userId,
      session,
    });
    return { message: updated, vote };
  });

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot poll integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_poll_${runId}_${index}`,
    fullName: `QA Bot Poll ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const groupId = new mongoose.Types.ObjectId();
  let botObjectId = null;
  let directConversationId = null;
  let groupConversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createBot({
      ownerUserId: users[0]._id,
      username: `qp${runId}bot`,
      displayName: `Poll Bot ${runId}`,
    });
    const storedBot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = storedBot._id;
    const scopes = [
      'updates:read',
      'messages:write',
      'polls:write',
      'groups:read',
      'groups:write',
    ];
    await updateBot({
      botId: created.botId,
      userId: users[0]._id,
      expectedVersion: 0,
      allowedScopes: scopes,
    });
    const issued = await createBotToken({
      botId: created.botId,
      userId: users[0]._id,
      label: 'poll lifecycle',
      scopes,
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${issued.token}`,
      requiredScopes: ['messages:write', 'polls:write'],
    });
    const direct = await startBotDirectChat({
      username: created.username,
      userId: users[1]._id,
      clientMessageId: `poll-${runId}-start`,
    });
    directConversationId = direct.chat.conversation_id;
    const directPayload = {
      question: 'Choose a direct answer',
      options: ['First', 'Second'],
      anonymous: false,
    };
    const directPoll = await sendBotPoll({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-direct`,
      conversationId: directConversationId,
      poll: directPayload,
    });
    assert.equal(directPoll.idempotentReplay, false);
    assert.equal(directPoll.poll.sender.automated, true);
    assert.equal(directPoll.poll.poll.anonymous, false);
    const directReplay = await sendBotPoll({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-direct`,
      conversationId: directConversationId,
      poll: directPayload,
    });
    assert.equal(directReplay.idempotentReplay, true);
    assert.equal(
      directReplay.poll.message_id,
      directPoll.poll.message_id
    );
    await expectCode(
      () => sendBotPoll({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `poll-${runId}-direct`,
        conversationId: directConversationId,
        poll: {
          ...directPayload,
          question: 'Changed question',
        },
      }),
      'BOT_IDEMPOTENCY_CONFLICT'
    );
    const rawDirect = await Message.collection.findOne({
      _id: new mongoose.Types.ObjectId(directPoll.poll.message_id),
    });
    assert.equal(String(rawDirect.richPayload).includes('Choose'), false);
    assert.equal(
      JSON.parse(decrypt(rawDirect.richPayload)).question,
      directPayload.question
    );
    const directVote = await recordVote({
      messageId: directPoll.poll.message_id,
      userId: users[1]._id,
      optionIndexes: [1],
    });
    const directUpdate = await BotUpdate.findOne({
      sourceEventId:
        `poll-vote:${directVote.vote._id}:${directVote.vote.version}`,
    }).select('+payloadEncrypted');
    const directUpdatePayload = JSON.parse(
      decrypt(directUpdate.payloadEncrypted)
    );
    assert.equal(directUpdate.type, 'poll.answer_received');
    assert.deepEqual(
      directUpdatePayload.answer.option_indexes,
      [1]
    );
    assert.equal(
      JSON.stringify(directUpdatePayload).includes(String(users[1]._id)),
      false
    );
    assert.equal(
      directUpdatePayload.answer.user.type,
      'bot_scoped_user'
    );
    assert.ok(directUpdatePayload.answer.user.id);

    const closed = await closeBotPoll({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-close`,
      messageId: directPoll.poll.message_id,
    });
    assert.equal(closed.idempotentReplay, false);
    assert.equal(closed.poll.poll.closed, true);
    const closeReplay = await closeBotPoll({
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-close`,
      messageId: directPoll.poll.message_id,
    });
    assert.equal(closeReplay.idempotentReplay, true);
    await expectCode(
      () => closeBotPoll({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `poll-${runId}-close-other`,
        messageId: directPoll.poll.message_id,
      }),
      'BOT_POLL_CLOSED'
    );
    const closeUpdate = await BotUpdate.findOne({
      sourceEventId: `poll-close:${directPoll.poll.message_id}:2`,
    }).select('+payloadEncrypted');
    assert.ok(closeUpdate);
    assert.equal(
      JSON.parse(decrypt(closeUpdate.payloadEncrypted)).closed,
      true
    );

    await Group.create({
      _id: groupId,
      name: `Poll group ${runId}`,
      createdBy: users[1]._id,
      owner: users[1]._id,
      members: [users[1]._id, users[2]._id],
      admins: [users[1]._id],
      coAdmins: [],
    });
    await reconcileNormalizedGroupState({ groupId });
    const groupConversation = await Conversation.findOne({
      legacyGroup: groupId,
    });
    groupConversationId = groupConversation._id;
    await installBotInGroup({
      groupId,
      actorUserId: users[1]._id,
      botId: created.botId,
      permissions: {
        sendMessages: true,
        createPolls: true,
      },
    });
    const groupPoll = {
      bot: authenticated.bot,
      credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-group`,
      conversationId: groupConversationId,
      poll: {
        question: 'Anonymous group choice',
        options: ['Alpha', 'Beta', 'Gamma'],
        anonymous: true,
      },
    };
    const anonymousPoll = await sendBotPoll(groupPoll);
    const groupVote = await recordVote({
      messageId: anonymousPoll.poll.message_id,
      userId: users[2]._id,
      optionIndexes: [2],
    });
    const groupUpdate = await BotUpdate.findOne({
      sourceEventId:
        `poll-vote:${groupVote.vote._id}:${groupVote.vote.version}`,
    }).select('+payloadEncrypted');
    const groupPayload = JSON.parse(decrypt(groupUpdate.payloadEncrypted));
    assert.equal(groupUpdate.type, 'poll.updated');
    assert.equal(groupPayload.anonymous, true);
    assert.equal(Object.hasOwn(groupPayload, 'answer'), false);
    assert.equal(
      JSON.stringify(groupPayload).includes(String(users[2]._id)),
      false
    );
    assert.deepEqual(groupPayload.counts, [0, 0, 1]);
    const groupOutbox = await ChatOutboxEvent.findOne({
      aggregateId: anonymousPoll.poll.message_id,
      eventType: 'message.created',
    });
    assert.equal(
      groupOutbox.audienceType,
      'active_conversation_members'
    );
    const closeGroupPoll = {
      bot: authenticated.bot, credential: authenticated.credential,
      idempotencyKey: `poll-${runId}-group-close`, messageId: anonymousPoll.poll.message_id,
    };
    const groupClosed = await closeBotPoll(closeGroupPoll);
    const groupCloseReplay = await closeBotPoll(closeGroupPoll);
    assert.equal(groupCloseReplay.idempotentReplay, true);
    assert.equal(groupCloseReplay.poll.version, groupClosed.poll.version);

    await BotInstallation.updateOne(
      { bot: botObjectId, conversation: groupConversationId },
      { $set: { 'permissions.createPolls': false } }
    );
    await expectCode(() => sendBotPoll(groupPoll), 'BOT_INSTALLATION_POLL_PERMISSION_REQUIRED');
    await expectCode(() => closeBotPoll(closeGroupPoll), 'BOT_INSTALLATION_POLL_PERMISSION_REQUIRED');
    assert.equal((await Message.findById(closeGroupPoll.messageId).select('version').lean()).version, groupClosed.poll.version);
    assert.equal((await Conversation.findById(groupConversationId).select('lastSequence').lean()).lastSequence, anonymousPoll.poll.sequence);
    await expectCode(
      () => sendBotPoll({
        bot: authenticated.bot,
        credential: authenticated.credential,
        idempotencyKey: `poll-${runId}-denied`,
        conversationId: groupConversationId,
        poll: {
          question: 'Should fail',
          options: ['Yes', 'No'],
        },
      }),
      'BOT_INSTALLATION_POLL_PERMISSION_REQUIRED'
    );

    console.log('encrypted bot direct/group polls, poll-specific scopes and installation permission, HMAC idempotency replay/conflict, non-anonymous pseudonymous answer, anonymous aggregate projection, closure replay and cleanup integration smoke ok');
  } finally {
    const conversationIds = [
      directConversationId,
      groupConversationId,
    ].filter(Boolean);
    const messages = conversationIds.length
      ? await Message.find({
        conversation: { $in: conversationIds },
      }).select('_id').lean()
      : [];
    const messageIds = messages.map(message => message._id);
    if (conversationIds.length) {
      await Promise.all([
        MessagePollVote.deleteMany({ message: { $in: messageIds } }),
        BotApiIdempotencyRecord.deleteMany({
          resource: { $in: messageIds },
        }),
        BotUpdate.deleteMany({
          sourceConversation: { $in: conversationIds },
        }),
        BotInstallation.deleteMany({
          conversation: { $in: conversationIds },
        }),
        GroupAdminAction.deleteMany({
          conversation: { $in: conversationIds },
        }),
        GroupServiceEvent.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ChatMessageSearchIndex.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ChatOutboxEvent.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ReadCursor.deleteMany({
          conversation: { $in: conversationIds },
        }),
        ConversationMember.deleteMany({
          conversation: { $in: conversationIds },
        }),
      ]);
      await Message.deleteMany({
        conversation: { $in: conversationIds },
      });
      await BotDirectChat.deleteMany({
        conversation: { $in: conversationIds },
      });
      await Conversation.deleteMany({
        _id: { $in: conversationIds },
      });
    }
    await Group.deleteOne({ _id: groupId });
    if (botObjectId) {
      await Promise.all([
        BotInstallation.deleteMany({ bot: botObjectId }),
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotApiIdempotencyRecord.deleteMany({ bot: botObjectId }),
        BotAuditEvent.deleteMany({ bot: botObjectId }),
        BotTokenCredential.deleteMany({ bot: botObjectId }),
        BotTeamMember.deleteMany({ bot: botObjectId }),
      ]);
      await BotAccount.deleteOne({ _id: botObjectId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-poll-integration] Failed:', error);
  process.exitCode = 1;
});
