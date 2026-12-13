#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const draft = read('models/BotMessageDraft.js');
const mutation = read('models/BotDraftMutation.js');
const service = read('services/botStreamingDraftService.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const humanRoutes = read('routes/botStreamingDraftRoutes.js');
const server = read('server.js');
const direct = read('services/botDirectChatService.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(draft, /bot_message_draft_developer_key_unique/);
assert.match(draft, /textEncrypted/);
assert.match(draft, /contentHash/);
assert.match(draft, /\['active', 'finalized', 'cancelled', 'expired'\]/);
assert.match(mutation, /bot_draft_mutation_idempotency_unique/);
assert.match(mutation, /bot_draft_mutation_version_unique/);
assert.match(service, /type: 'bot'/);
assert.match(service, /BOT_DIRECT_CHAT_SEND_NOT_ALLOWED/);
assert.match(service, /hashActionRequest/);
assert.match(service, /hashIdempotencyKey/);
assert.match(service, /BOT_DRAFT_VERSION_CONFLICT/);
assert.match(service, /BOT_IDEMPOTENCY_CONFLICT/);
assert.match(service, /bot\.message_draft_changed/);
assert.match(service, /bot\.message_draft_finalized/);
assert.match(service, /bot\.message_draft_cancelled/);
assert.match(service, /audienceUserIds/);
assert.match(service, /upsertMessageSearchIndex/);
const draftOutboxSource = service.slice(
  service.indexOf('const createDraftOutbox'),
  service.indexOf('const writeMutation')
);
assert.doesNotMatch(draftOutboxSource, /text:/);
assert.match(apiRoutes, /'\/message-drafts\/:draftKey'/);
assert.match(apiRoutes, /'\/message-drafts\/:draftKey\/finalize'/);
assert.match(apiRoutes, /'\/message-drafts\/:draftKey\/cancel'/);
assert.match(humanRoutes, /router\.get\('\/:draftId'/);
assert.match(server, /botStreamingDraftRoutes/);
assert.match(direct, /BotDraftMutation\.deleteMany/);
assert.match(direct, /BotMessageDraft\.deleteMany/);
assert.match(env, /CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED requires CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED/);
assert.match(env, /CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS must be an integer from 5 to 120/);
assert.match(example, /CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED=false/);
assert.match(indexes, /bot_draft_mutation_idempotency_unique/);

console.log('encrypted private bot streaming draft, optimistic version, HMAC mutation replay/conflict, content-free sync, explicit finalize/cancel/expiry, search-on-finalize, cleanup, routes, environment and indexes guards smoke ok');
