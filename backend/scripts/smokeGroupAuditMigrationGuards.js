#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupAuditFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-audit-foundation/);
assert.match(source, /Disable CHAT_PHASE3_GROUP_AUDIT_ENABLED before migration execution/);
assert.match(source, /Execution blocked: resolve structural or encryption audit inconsistencies/);
assert.match(source, /nonCurrentActionReasons/);
assert.match(source, /nonCurrentReportSecrets/);
assert.match(source, /nonCurrentNoteBodies/);
assert.match(source, /forbiddenReportEvidenceFields/);
assert.match(source, /duplicateEventActions/);
assert.match(source, /eventOrphans/);
assert.match(source, /reportsDueRetentionReview/);
assert.match(source, /notesDueRetentionReview/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany\(\{\s*retentionReviewAt/);

console.log('group audit migration guards smoke ok');
