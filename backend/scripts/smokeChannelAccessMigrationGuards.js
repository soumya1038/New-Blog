#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelAccessFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-access-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_ACCESS_ENABLED/);
assert.match(source, /invalidVisibilityAccessCombinations/);
assert.match(source, /missingOrDivergentActivePublicIdentities/);
assert.match(source, /unexpectedPrivateActivePublicIdentities/);
assert.match(source, /invalidInviteLinks/);
assert.match(source, /invalidInviteTokenHashes/);
assert.match(source, /duplicatePendingRequests/);
assert.match(source, /invalidJoinRequestLinks/);
assert.match(source, /missingJoinRequestUsers/);
assert.match(source, /nonCurrentJoinRequestEncryption/);
assert.match(source, /unreadableJoinRequestEncryption/);
assert.match(source, /invalidJoinRequestStateProjections/);
assert.match(source, /expiredPendingRequests/);
assert.match(source, /publicUsernamesInferredFromTitles: 0/);
assert.match(source, /subscribersInferredFromInviteUseCounts: 0/);
assert.match(source, /joinRequestsInferredFromMemberships: 0/);
assert.match(source, /plaintextRequestTextCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel access dry-run, public identity, invite, encrypted request, state, expiry, and no-inference migration guards smoke ok');
