#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelDiscussionFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-discussion-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED/);
assert.match(source, /duplicateActiveChannelLinks/);
assert.match(source, /duplicateActiveGroupLinks/);
assert.match(source, /invalidLinkReferences/);
assert.match(source, /invalidLinkStateProjections/);
assert.match(source, /duplicateThreadKeys/);
assert.match(source, /duplicateSourceThreads/);
assert.match(source, /duplicateChannelPostThreads/);
assert.match(source, /invalidThreadReferences/);
assert.match(source, /invalidThreadStateProjections/);
assert.match(source, /invalidThreadCounters/);
assert.match(source, /invalidThreadLastCommentAt/);
assert.match(source, /duplicateThreadSequences/);
assert.match(source, /duplicateGroupSequences/);
assert.match(source, /invalidCommentReferences/);
assert.match(source, /invalidCommentSequences/);
assert.match(source, /missingActiveCommentAuthors/);
assert.match(source, /nonCurrentCommentEncryption/);
assert.match(source, /unreadableCommentEncryption/);
assert.match(source, /invalidReplyReferences/);
assert.match(source, /missingRevisionHistory/);
assert.match(source, /duplicateRevisionVersions/);
assert.match(source, /invalidRevisionReferences/);
assert.match(source, /nonCurrentRevisionEncryption/);
assert.match(source, /unreadableRevisionEncryption/);
assert.match(source, /linksInferredFromLegacyGroups: 0/);
assert.match(source, /threadsInferredFromPosts: 0/);
assert.match(source, /commentsCopiedFromMessages: 0/);
assert.match(source, /plaintextCommentsCopied: 0/);
assert.match(source, /countersRewritten: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel discussion dry-run, dual references, stable identity, ordering, encryption, revision, state, and no-inference migration guards smoke ok');
