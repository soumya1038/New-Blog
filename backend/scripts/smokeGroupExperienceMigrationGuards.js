#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupExperienceFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-experience-foundation/);
assert.match(
  source,
  /Disable CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED before migration execution/
);
assert.match(
  source,
  /Execution blocked: resolve group experience structural inconsistencies/
);
assert.match(source, /duplicateAttentionRecords/);
assert.match(source, /invalidAttentionSequences/);
assert.match(source, /duplicateSharedPins/);
assert.match(source, /sharedPinOrphans/);
assert.match(source, /pinCounterMismatches/);
assert.match(source, /messagesWithTooManyMentions/);
assert.match(source, /messagesWithDuplicateMentions/);
assert.match(source, /unsequencedGroupMedia/);
assert.match(source, /attentionRecordsInferred: 0/);
assert.match(source, /mentionRecipientsInferred: 0/);
assert.match(source, /mediaSequencesInferred: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /ConversationAttention\.deleteMany|ConversationPin\.deleteMany/);

console.log('group experience migration guards smoke ok');
