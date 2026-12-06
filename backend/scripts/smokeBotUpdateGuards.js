#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const endpoint = read('models/BotWebhookEndpoint.js');
const update = read('models/BotUpdate.js');
const log = read('models/BotWebhookDeliveryLog.js');
const security = read('services/botWebhookSecurityService.js');
const service = read('services/botUpdateService.js');
const worker = read('jobs/botWebhookDeliveryWorker.js');
const apiRoutes = read('routes/botApiV1Routes.js');
const developerRoutes = read('routes/botDeveloperRoutes.js');
const server = read('server.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(endpoint, /urlEncrypted/);
assert.match(endpoint, /signingSecretEncrypted/);
assert.match(endpoint, /select: false/);
assert.match(endpoint, /bot_webhook_bot_unique/);
assert.doesNotMatch(endpoint, /\burl:\s*\{/);
assert.doesNotMatch(endpoint, /\bsigningSecret:\s*\{/);
assert.match(update, /bot_update_sequence_unique/);
assert.match(update, /bot_update_source_event_unique/);
assert.match(update, /payloadEncrypted/);
assert.match(log, /bot_webhook_log_update_attempt_unique/);
assert.match(security, /parsed\.protocol !== 'https:'/);
assert.match(security, /parsed\.search/);
assert.match(security, /net\.isIP\(parsed\.hostname\)/);
assert.match(security, /isPublicWebhookAddress/);
assert.match(security, /a === 169 && b === 254/);
assert.match(security, /groups\[0\] >= 0x2000/);
assert.match(security, /lookup: \(_hostname, _options, callback\)/);
assert.match(security, /X-Lekhon-Bot-Signature/);
assert.match(security, /createHmac\('sha256', secret\)/);
assert.match(service, /sourceEventId/);
assert.match(service, /updateDeliveryMode !== 'polling'/);
assert.match(service, /Disable the webhook before polling/);
assert.match(service, /signingSecret/);
assert.match(worker, /findAndClaimHeadUpdate/);
assert.match(worker, /sort\(\{ sequence: 1, _id: 1 \}\)/);
assert.match(worker, /claimed\.status = dead \? 'dead' : 'retry'/);
assert.match(worker, /claimToken/);
assert.match(apiRoutes, /requireBotScopes\('updates:read'\)/);
assert.match(developerRoutes, /\/:botId\/webhook/);
assert.match(developerRoutes, /\/:botId\/updates\/:updateId\/requeue/);
assert.match(server, /app\.use\('\/api\/bot\/v1'/);
assert.match(server, /startBotWebhookDeliveryWorker/);
assert.match(env, /CHAT_PHASE7_BOT_UPDATES_ENABLED requires CHAT_PHASE7_BOT_FOUNDATION_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_UPDATES_ENABLED=false/);
assert.match(indexes, /bot_update_source_event_unique/);
assert.match(indexes, /bot_webhook_log_update_attempt_unique/);

console.log('bot versioned updates, encrypted webhook configuration, public HTTPS pinning, signature, ordered atomic delivery, retry/dead letter, polling exclusion, logs, routes and indexes guards smoke ok');
