#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const query = read('models/BotInlineQuery.js');
const message = read('models/Message.js');
const identity = read('utils/botPseudonymousIdentity.js');
const service = read('services/botInlineQueryService.js');
const callback = read('services/botCallbackService.js');
const routes = read('routes/botInlineQueryRoutes.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const server = read('server.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(query, /bot_inline_query_interaction_unique/);
assert.match(query, /resultsEncrypted/);
assert.match(query, /selectionClientMessageIdHash/);
assert.match(message, /viaBotAuthor/);
assert.match(message, /Inline results require a human sender and immutable via-bot attribution/);
assert.match(message, /message_via_bot_timeline_idx/);
assert.match(identity, /bot-scoped-user:v1/);
assert.match(service, /SUPPORTED_CONTEXT_TYPES/);
assert.match(service, /Only article\/text inline results are enabled/);
assert.match(service, /Shared inline result caching is not enabled/);
assert.match(service, /bot_scoped_user_id/);
assert.match(service, /BOT_INLINE_IDEMPOTENCY_CONFLICT/);
assert.match(service, /BOT_INLINE_ANSWER_CONFLICT/);
assert.match(service, /BOT_INLINE_SELECTION_CONFLICT/);
assert.match(service, /runGroupCommandGate/);
assert.match(service, /assertMembershipPermission/);
assert.match(service, /enforceGroupSendPolicy/);
assert.match(service, /viaBotAuthor:/);
assert.match(service, /audienceType/);
assert.match(callback, /message\.botSender \|\| message\.viaBot/);
assert.match(routes, /router\.post\('\/:inlineQueryId\/select'/);
assert.match(apiRoutes, /requireBotScopes\('inline:query'\)/);
assert.match(server, /botInlineQueryRoutes/);
assert.match(cleanup, /removeUserBotInlineData/);
assert.match(env, /CHAT_PHASE7_BOT_INLINE_MODE_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_INLINE_MODE_ENABLED=false/);
assert.match(indexes, /bot_inline_query_interaction_unique/);
assert.match(indexes, /message_via_bot_timeline_idx/);

console.log('encrypted bot-scoped inline query/result, bounded personal cache, current context authorization, ordered via-bot selection, group command/policy gate, inline callback, cleanup, routes and indexes guards smoke ok');
