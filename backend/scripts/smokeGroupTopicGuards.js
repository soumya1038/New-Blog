#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
process.env.CHAT_PHASE3_FORUM_TOPICS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicDraft = require('../models/ConversationTopicDraft');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const {
  GROUP_ADMIN_ACTION_TYPES,
  GROUP_SERVICE_EVENT_TYPES,
} = require('../utils/groupAuditTypes');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);
const validKey = '123e4567-e89b-42d3-a456-426614174000';

async function main() {
  const topic = new ConversationTopic({
    conversation: objectId(),
    legacyGroup: objectId(),
    key: validKey,
    title: 'Announcements',
    createdBy: objectId(),
    updatedBy: objectId(),
  });
  await topic.validate();
  topic.key = 'predictable-topic-name';
  await assert.rejects(topic.validate(), error => Boolean(error.errors?.key));

  assert.ok(indexByName(ConversationTopic, 'conversation_topic_key_unique'));
  assert.ok(indexByName(ConversationTopic, 'conversation_topic_activity_idx'));
  assert.ok(indexByName(ConversationTopicPin, 'conversation_topic_pin_message_unique'));
  assert.ok(indexByName(
    ConversationTopicPreference,
    'conversation_topic_preference_unique'
  ));
  assert.ok(indexByName(ConversationTopicDraft, 'conversation_topic_draft_unique'));
  assert.ok(indexByName(Message, 'message_topic_sequence_unique'));
  assert.ok(indexByName(
    ChatMessageSearchIndex,
    'chat_search_topic_token_timeline'
  ));
  assert.ok(indexByName(ReadCursor, 'read_cursor_unique'));
  assert.equal(Conversation.schema.path('forumTopicCount').options.default, 0);
  assert.equal(
    ConversationTopicDraft.schema.path('encryptedContent').options.select,
    false
  );

  const partialMessage = new Message({
    sender: objectId(),
    conversation: objectId(),
    sequence: 1,
    topic: objectId(),
    topicKey: '',
    topicSequence: null,
    type: 'text',
    content: 'encrypted',
  });
  await assert.rejects(partialMessage.validate(), error => Boolean(error.errors?.topicKey));
  const validTopicMessage = new Message({
    sender: objectId(),
    conversation: objectId(),
    sequence: 1,
    topic: objectId(),
    topicKey: validKey,
    topicSequence: 1,
    type: 'text',
    content: 'encrypted',
  });
  await validTopicMessage.validate();

  assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('topic_created'));
  assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('topic_updated'));
  assert.ok(GROUP_SERVICE_EVENT_TYPES.includes('topic_pinned'));
  assert.ok(GROUP_SERVICE_EVENT_TYPES.includes('topic_unpinned'));

  const read = relativePath => fs.readFileSync(
    path.resolve(__dirname, '..', relativePath),
    'utf8'
  );
  const service = read('services/groupTopicService.js');
  const routes = read('routes/groupTopicRoutes.js');
  const commands = read('services/orderedMessageCommandService.js');
  const socket = read('socket/chatSocket.js');
  const fanout = read('services/groupRealtimeFanoutService.js');
  const topicVisibility = read('services/chatTopicVisibilityService.js');
  const push = read('services/chatPushService.js');
  const search = read('controllers/chatSearchController.js');
  const experience = read('services/groupExperienceService.js');
  const server = read('server.js');
  const flags = read('utils/chatFeatureFlags.js');
  const environment = read('utils/envValidation.js');
  const indexes = read('createIndexes.js');

  assert.match(flags, /forumTopics: 'CHAT_PHASE3_FORUM_TOPICS_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED=true/
  );
  assert.match(service, /permission: 'manageTopics'/);
  assert.match(service, /crypto\.randomUUID\(\)/);
  assert.match(service, /forumTopicCount: \{ \$lt: maxTopics \}/);
  assert.match(service, /historyStartSequence/);
  assert.match(service, /encodeTopicCursor/);
  assert.match(service, /nextCursor/);
  assert.match(service, /getVisibleTopicRanges/);
  assert.match(service, /Topic read cursor is outside available history/);
  assert.match(service, /\$max: \{\s*deliveredSequence: safeSequence,/s);
  assert.match(service, /select\('\+encryptedContent'\)/);
  assert.match(service, /normalizeExpectedVersion\(expectedVersion, 'draft'\)/);
  assert.match(service, /permission: 'pinMessages'/);
  assert.match(service, /tokenHashes: \{ \$all: tokenHashes \}/);
  assert.match(routes, /topics\/:topicKey\/messages', protect/);
  assert.match(routes, /topics\/:topicKey\/preferences', protect/);
  assert.match(routes, /topics\/:topicKey\/draft', protect/);
  assert.match(routes, /topics\/:topicKey\/pins\/:messageId', protect/);
  assert.match(commands, /isChatPhase3FeatureEnabled\('forumTopics'\)/);
  assert.match(commands, /sendTopicTextCommand/);
  assert.match(commands, /topicSequence: sequencedTopic\.lastSequence/);
  assert.match(commands, /reply\.topicKey !== safeTopicKey/);
  assert.match(commands, /writeGroupPolicyIncident/);
  assert.match(commands, /upsertMessageSearchIndex/);
  assert.match(socket, /'message:send:topic'/);
  assert.match(socket, /'message:receive:topic'/);
  assert.match(socket, /eventName: 'message:receive:topic',[\s\S]*topicId: message\.topic/);
  assert.match(fanout, /ConversationMember\.find[\s\S]*status: 'active'/);
  assert.match(topicVisibility, /topic\.status === 'hidden'[\s\S]*topicAdminRoles/);
  assert.match(push, /ConversationTopicPreference\.find/);
  assert.match(push, /topicKey && groupId/);
  assert.match(search, /historyStartSequence/);
  assert.match(search, /topic\.status === 'hidden'/);
  assert.match(experience, /TOPIC_PIN_COUNTER_DIVERGENCE/);
  assert.match(experience, /ConversationTopicPin\.findOneAndDelete/);
  assert.match(
    server,
    /app\.use\('\/api\/groups', realtimeLimiter, groupTopicRoutes\)/
  );
  assert.match(indexes, /conversation_topic_key_unique/);
  assert.match(indexes, /message_topic_sequence_unique/);
  assert.match(indexes, /chat_search_topic_token_timeline/);

  console.log('group topic schema, access, delivery, search, and pin guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
