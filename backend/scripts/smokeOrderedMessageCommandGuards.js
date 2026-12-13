#!/usr/bin/env node

const assert = require('assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
const { normalizeClientMessageId } = require('../services/orderedMessageCommandService');

const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'orderedMessageCommandService.js'), 'utf8');
const foundationSource = fs.readFileSync(path.join(__dirname, '..', 'services', 'conversationFoundationService.js'), 'utf8');
const transactionSource = fs.readFileSync(path.join(__dirname, '..', 'utils', 'chatTransaction.js'), 'utf8');
const controllerSource = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'messageController.js'), 'utf8');
const socketSource = fs.readFileSync(path.join(__dirname, '..', 'socket', 'chatSocket.js'), 'utf8');
const routeSource = fs.readFileSync(path.join(__dirname, '..', 'routes', 'messageRoutes.js'), 'utf8');
const {
  isOrderedChatEnabled,
  isChatPhase2FeatureEnabled,
  phase2FeatureEnvironment,
} = require('../utils/chatFeatureFlags');

assert.equal(normalizeClientMessageId('android:device-1:message_1'), 'android:device-1:message_1');
assert.throws(() => normalizeClientMessageId(''), /required/);
assert.throws(() => normalizeClientMessageId('contains spaces'), /unsupported/);
assert.throws(() => normalizeClientMessageId('x'.repeat(161)), /required/);

assert.match(source, /runTransactionWithRetry\(async/);
assert.match(transactionSource, /session\.withTransaction/);
const directAuthorization = source.slice(source.indexOf('const validateDirectInteraction ='), source.indexOf('const validateReplyTarget ='));
assert.match(directAuthorization, /User\.find\(\{ _id: \{ \$in: \[senderId, receiverId\] \} \}\)/);
assert.doesNotMatch(directAuthorization, /Promise\.(all|allSettled|race)\(/);
const directCreation = foundationSource.slice(foundationSource.indexOf('const ensureDirectConversation ='), foundationSource.indexOf('const ensureSavedConversation ='));
assert.match(directCreation, /await upsertMembership\(\{[^}]+userId: left[^}]+\}\);\s*await upsertMembership\(\{[^}]+userId: right/);
const groupCreation = foundationSource.slice(foundationSource.indexOf('const ensureGroupConversation ='), foundationSource.indexOf('const requireActiveConversationMember ='));
assert.match(groupCreation, /await ConversationMember\.bulkWrite\(operations, \{ ordered: true, session \}\)/);
assert.doesNotMatch(groupCreation, /Promise\.(all|allSettled|race)\(/);
assert.match(source, /requireActiveConversationMember/);
assert.match(source, /allocateConversationSequence/);
assert.match(source, /clientMessageId: safeClientMessageId/);
assert.match(source, /eventType: 'message\.created'/);
assert.match(source, /sendGroupTextCommand/);
assert.match(source, /sendDirectRichCommand/);
assert.match(source, /sendDirectMediaCommand/);
assert.match(source, /richPayload: encrypt\(JSON\.stringify\(payloadValidation\.value\)\)/);
assert.match(source, /richPayloadVersion: 1/);
assert.match(source, /memberIds: members\.map\(member => member\.user\)/);
assert.match(source, /audienceType: 'active_conversation_members'/);
assert.match(source, /\.\.\.\(audience\.memberIds \? \{ memberIds: audience\.memberIds \} : \{\}\)/);
assert.match(source, /idempotentReplay: true/);
assert.match(source, /repairMemberships: false/);
assert.match(source, /refreshFromLegacy: false/);
assert.doesNotMatch(source, /catch[\s\S]{0,200}Message\.create/);
const originalNodeEnv = process.env.NODE_ENV;
const originalFlag = process.env.CHAT_ORDERED_COMMANDS_ENABLED;
process.env.NODE_ENV = 'development';
delete process.env.CHAT_ORDERED_COMMANDS_ENABLED;
assert.equal(isOrderedChatEnabled(), true);
process.env.NODE_ENV = 'production';
assert.equal(isOrderedChatEnabled(), false);
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
assert.equal(isOrderedChatEnabled(), true);
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'false';
assert.equal(isOrderedChatEnabled(), false);
process.env.NODE_ENV = originalNodeEnv;
if (originalFlag === undefined) delete process.env.CHAT_ORDERED_COMMANDS_ENABLED;
else process.env.CHAT_ORDERED_COMMANDS_ENABLED = originalFlag;

for (const [feature, environmentName] of Object.entries(phase2FeatureEnvironment)) {
  const originalValue = process.env[environmentName];
  delete process.env[environmentName];
  assert.equal(isChatPhase2FeatureEnabled(feature), false, `${feature} must default off`);
  process.env[environmentName] = 'true';
  assert.equal(isChatPhase2FeatureEnabled(feature), true, `${feature} explicit enable failed`);
  process.env[environmentName] = 'false';
  assert.equal(isChatPhase2FeatureEnabled(feature), false, `${feature} explicit disable failed`);
  if (originalValue === undefined) delete process.env[environmentName];
  else process.env[environmentName] = originalValue;
}
assert.equal(isChatPhase2FeatureEnabled('unknownFeature'), false);

assert.match(controllerSource, /isOrderedChatEnabled/);
assert.match(controllerSource, /sendDirectTextCommand/);
assert.match(controllerSource, /Idempotency-Key/);
assert.match(socketSource, /isOrderedChatEnabled/);
assert.match(socketSource, /clientMessageId/);
assert.match(socketSource, /sendDirectTextCommand/);
assert.match(socketSource, /clientMessageId: message\.clientMessageId \|\| clientMessageId \|\| null/);
assert.match(socketSource, /error: Number\.isInteger\(status\) && status >= 400 && status < 500/);
assert.match(socketSource, /'Failed to send group message'/);
assert.match(socketSource, /code: error\?\.code \|\| null/);
assert.match(socketSource, /clientMessageId: data\?\.clientMessageId \|\| null/);
assert.match(socketSource, /Failed to send message', clientMessageId: data\?\.clientMessageId \|\| null/);
assert.match(routeSource, /router\.patch\('\/:id', protect, trackActivity, editMessage\)/);
assert.match(routeSource, /router\.post\('\/forward', protect, trackActivity, forwardMessages\)/);
assert.match(routeSource, /router\.post\('\/rich', protect, trackActivity, sendRichMessage\)/);
assert.match(routeSource, /router\.post\('\/media', protect, trackActivity, sendMediaMessages\)/);
assert.match(routeSource, /router\.get\('\/:id\/poll', protect, trackActivity, getPollState\)/);
assert.match(routeSource, /router\.post\('\/:id\/poll-vote', protect, trackActivity, votePoll\)/);
assert.match(routeSource, /router\.patch\('\/:id\/live-location', protect, trackActivity, updateLiveLocation\)/);
assert.match(routeSource, /router\.post\('\/:id\/live-location\/stop', protect, trackActivity, stopLiveLocation\)/);
assert.match(controllerSource, /isChatPhase2FeatureEnabled\('richMessages'\)/);
assert.match(controllerSource, /Ordered messaging is required for rich messages/);
assert.match(controllerSource, /message\.poll_updated/);
assert.match(controllerSource, /correctOptionIndex, explanation, \.\.\.publicPayload/);
assert.match(controllerSource, /message\.live_location_updated/);
assert.match(controllerSource, /message\.live_location_stopped/);
assert.match(controllerSource, /liveLocationExpiresAt: \{ \$gt: new Date\(\) \}/);
assert.match(controllerSource, /isChatPhase2FeatureEnabled\('messageLifecycle'\)/);
assert.match(controllerSource, /MessageRevision\.create/);
assert.match(controllerSource, /version: expectedVersion/);
assert.match(controllerSource, /\$inc: \{ version: 1 \}/);
assert.match(controllerSource, /Message changed on another device/);
assert.match(controllerSource, /Message migration is required before editing/);
assert.match(controllerSource, /await loadForwardableTextSource/);
assert.match(controllerSource, /forwardedFrom: originMessageId/);
assert.match(source, /forwardedFromSender/);
assert.match(source, /forwardChainDepth/);
assert.match(source, /deriveQuotedSelection/);
assert.match(source, /quoteEnd - quoteStart > 500/);
assert.match(source, /text: encrypt\(sourceText\.slice\(quoteStart, quoteEnd\)\)/);
assert.match(socketSource, /Selected quotes require ordered messaging/);

const loadProbe = path.join(__dirname, 'loadOrderedChatAcrossConversations.js');
const unusedUri = 'mongodb://127.0.0.1:1/test-not-open';
for (const [mode, uri, flags] of [
  ['test', '', ['--confirm-isolated']],
  ['test', unusedUri, []],
  ['production', unusedUri, ['--confirm-isolated']],
]) {
  const refused = spawnSync(process.execPath, [loadProbe, ...flags], {
    env: { ...process.env, NODE_ENV: mode, MONGODB_URI: unusedUri, CHAT_DISTRIBUTED_LOAD_MONGODB_URI: uri },
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Use a dedicated CHAT_DISTRIBUTED_LOAD_MONGODB_URI and --confirm-isolated outside production/);
  assert.doesNotMatch(refused.stderr, /test-not-open/);
}

console.log('ordered message command guards smoke ok');
