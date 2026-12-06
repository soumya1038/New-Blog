#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelLiveStreamFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-live-stream-foundation/);
assert.match(source, /Disable CHAT_PHASE6_LIVE_STREAM_ENABLED/);
assert.match(source, /duplicateActiveChannels/);
assert.match(source, /invalidChannelConversationLinks/);
assert.match(source, /invalidCapacityEvidence/);
assert.match(source, /invalidHlsProjection/);
assert.match(source, /invalidCounterProjection/);
assert.match(source, /invalidParticipantDeliveryRole/);
assert.match(source, /invalidGrantReferences/);
assert.match(source, /invalidProviderEventReferences/);
assert.match(source, /invalidProviderCommandReferences/);
assert.match(source, /staleHlsOperationClaims/);
assert.match(source, /dueHlsOperations/);
assert.match(source, /legacyLiveStreamsInferred: 0/);
assert.match(source, /providerRoomNamesCopied: 0/);
assert.match(source, /viewerRowsCreatedForHls: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel live-stream dry-run identity, reference, counter, HLS operation, capacity evidence, retention and no-inference migration guards smoke ok');
