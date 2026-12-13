#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotGovernanceFoundation.js'),
  'utf8'
);

assert.match(source, /const execute = process\.argv\.includes\('--execute'\)/);
assert.match(source, /--confirm-bot-governance-foundation/);
assert.match(source, /autoIndex: false/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /accountsNeedingReviewDefault/);
assert.match(source, /accountsNeedingSuspensionSourceDefault/);
assert.match(source, /invalidAccountSuspension/);
assert.match(source, /duplicateUserGrants/);
assert.match(source, /duplicateConversationGrants/);
assert.match(source, /invalidGrantReference/);
assert.match(source, /invalidReportEncryption/);
assert.match(source, /invalidReportReference/);
assert.match(source, /reportsNeedingBotActionDefault/);
assert.match(source, /botAction/);
assert.match(source, /reviewStatus: 'not_submitted'/);
assert.match(source, /if \(!execute\) return report/);

console.log('bot governance dry-run-first review-default, sandbox/report integrity, encryption and explicit execution confirmation migration guards smoke ok');
