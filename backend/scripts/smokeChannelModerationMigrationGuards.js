#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelModerationFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-moderation-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_MODERATION_ENABLED/);
assert.match(source, /duplicateCaseKeys/);
assert.match(source, /duplicateSubmitterDedupeKeys/);
assert.match(source, /duplicateActionIds/);
assert.match(source, /duplicateAppealKeys/);
assert.match(source, /duplicateActiveAppeals/);
assert.match(source, /invalidCaseReferences/);
assert.match(source, /invalidCaseSubjects/);
assert.match(source, /invalidCaseStateProjections/);
assert.match(source, /invalidCopyrightDeclarations/);
assert.match(source, /invalidLegalHoldProjections/);
assert.match(source, /nonCurrentCaseEncryption/);
assert.match(source, /unreadableCaseEncryption/);
assert.match(source, /heldOrCurrentEvidenceMissing/);
assert.match(source, /invalidActionReferences/);
assert.match(source, /nonCurrentActionEncryption/);
assert.match(source, /invalidAppealReferences/);
assert.match(source, /invalidAppealStateProjections/);
assert.match(source, /nonCurrentAppealEncryption/);
assert.match(source, /reportsInferredFromSupportRequests: 0/);
assert.match(source, /copyrightCasesInferredFromMessages: 0/);
assert.match(source, /enforcementActionsInferredFromTombstones: 0/);
assert.match(source, /appealsInferredFromSupportRequests: 0/);
assert.match(source, /legalHoldsInferredFromRetentionDates: 0/);
assert.match(source, /plaintextEvidenceCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel moderation dry-run, confidential case, copyright, enforcement, appeal, legal-hold, evidence-retention, and no-inference migration guards smoke ok');
