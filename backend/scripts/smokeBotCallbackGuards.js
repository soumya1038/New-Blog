#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const message = read('models/Message.js');
const callback = read('models/BotCallbackQuery.js');
const markup = read('utils/botReplyMarkup.js');
const action = read('services/botActionService.js');
const callbackService = read('services/botCallbackService.js');
const userRoutes = read('routes/botCallbackRoutes.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const server = read('server.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(message, /botReplyMarkupEncrypted/);
assert.match(message, /Bot reply markup requires bot attribution/);
assert.match(callback, /bot_callback_query_interaction_unique/);
assert.match(callback, /callbackDataEncrypted/);
assert.match(callback, /answerTextEncrypted/);
assert.match(markup, /MAX_BUTTONS = 64/);
assert.match(markup, /standard HTTPS without credentials or fragment/);
assert.match(markup, /Only text reply buttons are enabled/);
assert.match(markup, /callback_data/);
assert.match(markup, /replyMarkupForDelivery/);
assert.match(action, /BOT_CALLBACK_SCOPE_REQUIRED/);
assert.match(action, /botReplyMarkupEncrypted: encryptBotReplyMarkup/);
assert.match(callbackService, /BOT_CALLBACK_IDEMPOTENCY_CONFLICT/);
assert.match(callbackService, /BOT_CALLBACK_NOT_AUTHORIZED/);
assert.match(callbackService, /chat_scoped_id: directChat\.chatId/);
assert.match(callbackService, /callback_query\.received/);
assert.match(callbackService, /BOT_CALLBACK_ANSWER_CONFLICT/);
assert.match(callbackService, /eventType: 'bot\.callback_answered'/);
assert.doesNotMatch(
  callbackService,
  /eventType: 'bot\.callback_answered'[\s\S]{0,500}answerText/
);
assert.match(userRoutes, /router\.post\('\/messages\/:messageId'/);
assert.match(apiRoutes, /requireBotScopes\('callbacks:answer'\)/);
assert.match(server, /botCallbackRoutes/);
assert.match(cleanup, /removeUserBotCallbackData/);
assert.match(env, /CHAT_PHASE7_BOT_CALLBACKS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_CALLBACKS_ENABLED=false/);
assert.match(indexes, /bot_callback_query_interaction_unique/);

console.log('bounded encrypted reply/inline markup, opaque button IDs, actor authorization, idempotent callback query, scoped encrypted update, encrypted answer retrieval, explicit no-content outbox, cleanup, routes and index guards smoke ok');
