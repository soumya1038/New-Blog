#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotUpdateFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-update-foundation/);
assert.match(source, /Disable CHAT_PHASE7_BOT_FOUNDATION_ENABLED/);
assert.match(source, /invalidBotDeliveryProjection/);
assert.match(source, /invalidWebhookSecrets/);
assert.match(source, /invalidUpdatePayload/);
assert.match(source, /invalidCounterProjection/);
assert.match(source, /invalidDeliveryLogReference/);
assert.match(source, /plaintextWebhookFields/);
assert.match(source, /plaintextUpdateFields/);
assert.match(source, /staleWebhookClaims/);
assert.match(source, /staleUpdateClaims/);
assert.match(source, /legacyWebhooksInferred: 0/);
assert.match(source, /legacyChatEventsCopied: 0/);
assert.match(source, /plaintextSecretsCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot update dry-run webhook secret, delivery projection, encrypted payload, sequence, logs, claim recovery and no-inference migration guards smoke ok');
