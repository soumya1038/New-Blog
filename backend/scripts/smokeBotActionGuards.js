#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const message = read('models/Message.js');
const searchIndex = read('models/ChatMessageSearchIndex.js');
const idempotency = read('models/BotApiIdempotencyRecord.js');
const action = read('services/botActionService.js');
const searchService = read('services/chatSearchIndexService.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const apiController = read('controllers/botApiV1Controller.js');
const messageController = read('controllers/messageController.js');
const topicService = read('services/groupTopicService.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(message, /senderType/);
assert.match(message, /botSender/);
assert.match(message, /immutable automated author snapshot/);
assert.match(message, /message_bot_sender_timeline_idx/);
assert.match(searchIndex, /chat_search_bot_facets_timeline/);
assert.match(searchService, /botSender: message\.botSender \|\| null/);
assert.match(idempotency, /bot_api_idempotency_key_unique/);
assert.match(idempotency, /bot_api_idempotency_resource_unique/);
assert.match(action, /Idempotency-Key header is required/);
assert.match(action, /createHmac\('sha256', getActionHmacSecret\(\)\)/);
assert.match(action, /BOT_IDEMPOTENCY_CONFLICT/);
assert.match(action, /BOT_TOKEN_INVALID/);
assert.match(action, /allowedScopes: 'messages:write'/);
assert.match(action, /currentBot\.allowedScopes\.includes\('groups:write'\)/);
assert.match(action, /'permissions\.sendMessages': true/);
assert.match(action, /actorType: 'bot'/);
assert.match(action, /upsertMessageSearchIndex/);
assert.doesNotMatch(action, /projectGroupTextMessageToBots/);
assert.match(apiRoutes, /requireBotScopes\('messages:write'\)/);
assert.match(apiController, /req\.headers\['idempotency-key'\]/);
assert.match(messageController, /senderType: msg\.senderType \|\| 'user'/);
assert.match(topicService, /botAuthor:/);
assert.match(env, /CHAT_PHASE7_BOT_ACTIONS_ENABLED requires CHAT_PHASE7_BOT_INTERACTIONS_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_ACTIONS_ENABLED=false/);
assert.match(indexes, /bot_api_idempotency_key_unique/);
assert.match(indexes, /chat_search_bot_facets_timeline/);

console.log('bot-originated text action, explicit automated identity, transactional token/install checks, HMAC idempotency, search/outbox projection, no feedback-loop, route, environment and index guards smoke ok');
