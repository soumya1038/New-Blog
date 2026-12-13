#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const model = read('models/BotDirectChat.js');
const conversation = read('models/Conversation.js');
const identity = read('utils/conversationIdentity.js');
const service = read('services/botDirectChatService.js');
const action = read('services/botActionService.js');
const update = read('models/BotUpdate.js');
const routes = read('routes/botDirectChatRoutes.js');
const server = read('server.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(model, /bot_direct_chat_bot_user_unique/);
assert.match(model, /bot_direct_chat_conversation_unique/);
assert.match(conversation, /'bot'/);
assert.match(identity, /buildBotConversationKey/);
assert.match(identity, /bot:v1/);
assert.match(service, /requires_user_confirmation: true/);
assert.match(service, /Start parameter must be 1-64 base64url characters/);
assert.match(service, /command_scope: 'direct'/);
assert.match(service, /chat_scoped_id: chat\.chatId/);
assert.match(service, /sourceConversation: conversation\._id/);
assert.match(service, /BOT_CHAT_IDEMPOTENCY_CONFLICT/);
assert.match(service, /status: 'stopped'/);
assert.match(service, /removeUserBotDirectChatData/);
assert.doesNotMatch(service, /from: \{[\s\S]{0,120}user_id:/);
assert.match(action, /conversation\.type === 'bot'/);
assert.match(action, /BOT_DIRECT_CHAT_SEND_NOT_ALLOWED/);
assert.match(action, /audienceUserIds = \[String\(directChat\.user\)\]/);
assert.match(update, /sourceConversation/);
assert.match(update, /bot_update_source_conversation_idx/);
assert.match(routes, /router\.get\('\/resolve\/:username'/);
assert.match(routes, /router\.post\('\/:username\/start'/);
assert.doesNotMatch(routes, /router\.get\('\/:username\/start'/);
assert.match(server, /botDirectChatRoutes/);
assert.match(cleanup, /removeUserBotDirectChatData/);
assert.match(env, /CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED=false/);
assert.match(indexes, /bot_direct_chat_bot_user_unique/);
assert.match(indexes, /bot_update_source_conversation_idx/);

console.log('direct user-bot chat, consentful POST start/deep-link resolution, scoped pseudonymous update, stop/restart, bidirectional idempotency, cleanup, route, environment and index guards smoke ok');
