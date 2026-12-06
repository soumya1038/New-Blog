#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupTopicFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-topic-foundation/);
assert.match(
  source,
  /Disable CHAT_PHASE3_FORUM_TOPICS_ENABLED before migration execution/
);
assert.match(
  source,
  /Execution blocked: resolve forum topic structural inconsistencies/
);
assert.match(source, /partialTopicMessages/);
assert.match(source, /groupConversationsMissingTopicDefaults/);
assert.match(source, /groupTopicCountMismatches/);
assert.match(source, /groupTopicCountsBackfilled/);
assert.match(source, /invalidTopicMessageLinks/);
assert.match(source, /duplicateTopicSequences/);
assert.match(source, /topicCounterMismatches/);
assert.match(source, /topicPinOrphans/);
assert.match(source, /topicPinCounterMismatches/);
assert.match(source, /topicPreferenceOrphans/);
assert.match(source, /topicDraftOrphans/);
assert.match(source, /nonCurrentTopicDraftEncryption/);
assert.match(source, /forbiddenTopicDraftPlaintextFields/);
assert.match(source, /topicCursorOrphans/);
assert.match(source, /topicMessagesMissingSearchIndex/);
assert.match(source, /topicSearchProjectionMismatches/);
assert.match(source, /topicAssignmentsInferred: 0/);
assert.match(source, /topicSequencesInferred: 0/);
assert.match(source, /topicReadCursorsInferred: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(
  source,
  /ConversationTopic(?:Pin|Preference|Draft)?\.deleteMany|Message\.deleteMany|ReadCursor\.deleteMany/
);

console.log('group topic migration guards smoke ok');
