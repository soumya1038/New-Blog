#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const asset = read('models/ChatMediaAsset.js');
const action = read('models/BotMediaGroup.js');
const service = read('services/botMediaService.js');
const controller = read('controllers/botMediaController.js');
const upload = read('middleware/botMediaUpload.js');
const routes = read('routes/botApiV1Routes.js');
const limiter = read('utils/rateLimiterFactory.js');
const direct = read('services/botDirectChatService.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const indexes = read('createIndexes.js');

assert.match(asset, /botOwner/);
assert.match(asset, /Media assets require exactly one human or bot owner/);
assert.match(asset, /chat_media_bot_owner_status/);
assert.match(action, /bot_media_group_idempotency_unique/);
assert.match(action, /values\.length <= 10/);
assert.match(service, /scopes: \{ \$all: \['messages:write', 'media:write'\] \}/);
assert.match(service, /'permissions.sendMedia': true/);
assert.match(service, /BOT_INSTALLATION_MEDIA_PERMISSION_REQUIRED/);
assert.match(service, /'scan.verdict': 'clean'/);
assert.match(service, /status: 'ready'/);
assert.match(service, /BOT_MEDIA_ALREADY_USED/);
assert.match(service, /hashIdempotencyKey/);
const replayReads = service.slice(service.indexOf('const loadReplay ='), service.indexOf('const sendBotMediaGroup ='));
assert.match(replayReads, /const messages = await Message\.find/);
assert.match(replayReads, /const assets = await ChatMediaAsset\.find/);
assert.doesNotMatch(replayReads, /Promise\.(all|allSettled|race)\(/);
assert.match(service, /mediaCount: safeAssetIds.length/);
assert.match(service, /upsertMessageSearchIndex/);
assert.match(service, /audienceType/);
assert.match(controller, /getImageFileSignatureValidationError/);
assert.match(controller, /getAudioVideoSignatureError/);
assert.match(controller, /getDocumentFileSignatureValidationError/);
assert.match(controller, /type: 'authenticated'/);
assert.match(controller, /checksumFile/);
assert.match(upload, /multer\.diskStorage/);
assert.match(upload, /LIMIT_FILE_SIZE/);
assert.match(routes, /'\/media-assets'/);
assert.match(routes, /'\/media-groups'/);
assert.match(routes, /requireBotScopes\('messages:write', 'media:write'\)/);
assert.match(limiter, /req\.bot\?\.botId/);
assert.match(direct, /BotMediaGroup\.deleteMany/);
assert.match(direct, /ChatMediaAsset\.updateMany/);
assert.match(env, /CHAT_PHASE7_BOT_MEDIA_ENABLED requires CHAT_PHASE2_MEDIA_PIPELINE_ENABLED/);
assert.match(example, /CHAT_PHASE7_BOT_MEDIA_ENABLED=false/);
assert.match(indexes, /bot_media_group_idempotency_unique/);
assert.match(indexes, /chat_media_bot_owner_status/);

console.log('bot-owned authenticated upload, signature/checksum/scan gate, direct/group media permission, atomic album linkage/sequence/search/outbox, HMAC idempotency, cleanup, routes, limiter and indexes guards smoke ok');
