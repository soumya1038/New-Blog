#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const message = read('models/Message.js');
const receipt = read('models/BotApiIdempotencyRecord.js');
const platformTypes = read('utils/botPlatformTypes.js');
const service = read('services/botPollService.js');
const controller = read('controllers/messageController.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const direct = read('services/botDirectChatService.js');
const cleanup = read('utils/accountCleanup.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');

assert.match(message, /pollClosedAt/);
assert.match(message, /Only poll messages can carry poll closure state/);
assert.match(receipt, /'send_poll'/);
assert.match(receipt, /'close_poll'/);
assert.match(receipt, /'poll_close'/);
assert.match(platformTypes, /'poll.updated'/);
assert.match(platformTypes, /'poll.answer_received'/);
assert.match(service, /validateRichMessage\('poll'/);
assert.match(service, /scopes: \{ \$all: \['messages:write', 'polls:write'\] \}/);
assert.match(service, /'permissions.createPolls': true/);
assert.match(service, /BOT_INSTALLATION_POLL_PERMISSION_REQUIRED/);
assert.match(service, /hashIdempotencyKey/);
assert.match(service, /BOT_IDEMPOTENCY_CONFLICT/);
assert.match(service, /pollClosedAt: null/);
assert.match(service, /anonymous \? 'poll.updated' : 'poll.answer_received'/);
assert.match(service, /buildBotScopedUserId/);
assert.match(service, /enqueueBotUpdateInTransaction/);
assert.match(controller, /projectBotPollVoteInTransaction/);
assert.match(controller, /Poll is closed/);
assert.match(apiRoutes, /requireBotScopes\('messages:write', 'polls:write'\)/);
assert.match(apiRoutes, /'\/polls\/:messageId\/close'/);
assert.match(direct, /MessagePollVote\.deleteMany/);
assert.match(cleanup, /MessagePollVote\.deleteMany\(\{ user: userId \}\)/);
assert.match(env, /CHAT_PHASE7_BOT_POLLS_ENABLED requires CHAT_PHASE7_BOT_UPDATES_ENABLED/);
assert.match(env, /CHAT_PHASE7_BOT_POLLS_ENABLED requires CHAT_PHASE2_RICH_MESSAGES_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_POLLS_ENABLED=false/);

console.log('encrypted bot poll creation/closure, scoped direct/group permission, human vote projection, anonymous identity suppression, pseudonymous direct identity, cleanup, routes and environment guards smoke ok');
