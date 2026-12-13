#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED/);
assert.match(source, /channelConversationsMissingProfile/);
assert.match(source, /channelProfileOrphans/);
assert.match(source, /duplicateChannelKeys/);
assert.match(source, /duplicateChannelConversations/);
assert.match(source, /invalidChannelKeys/);
assert.match(source, /channelSubscriberCounterMismatches/);
assert.match(source, /channelAdministratorCounterMismatches/);
assert.match(source, /channelsMissingActiveOwnerMembership/);
assert.match(source, /channelsMissingActiveOwnerAdministrator/);
assert.match(source, /activeAdministratorMembershipMismatches/);
assert.match(source, /session\.withTransaction/);
assert.match(source, /subscribersInferredFromLegacyArrays: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel foundation dry-run, blocker, counter, and no-inference migration guards smoke ok');
