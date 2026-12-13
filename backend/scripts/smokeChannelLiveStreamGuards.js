#!/usr/bin/env node
process.env.CHAT_PHASE6_LIVE_STREAM_ENABLED = 'true';
process.env.CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED = 'true';
process.env.CHAT_LIVE_STREAM_HLS_S3_BUCKET = 'guard-private-bucket';
process.env.CHAT_LIVE_STREAM_HLS_S3_REGION = 'us-test-1';
process.env.CHAT_LIVE_STREAM_HLS_S3_ENDPOINT = 'https://s3.example.test';
process.env.CHAT_LIVE_STREAM_HLS_S3_ACCESS_KEY = 'guard-access-key';
process.env.CHAT_LIVE_STREAM_HLS_S3_SECRET_KEY =
  'guard-secret-key-32-characters-minimum';
process.env.CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED = 'true';
process.env.CHAT_LIVE_STREAM_HLS_CDN_BASE_URL = 'https://cdn.example.test/media';
process.env.CHAT_LIVE_STREAM_HLS_CDN_SIGNING_SECRET =
  'guard-cdn-signing-secret-32-characters-minimum';
process.env.CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED = 'true';
process.env.CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY = '1000';
process.env.CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID =
  'guard-reviewed-capacity-evidence';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ChannelLiveStream = require('../models/ChannelLiveStream');
const ChannelLiveStreamAccessGrant = require(
  '../models/ChannelLiveStreamAccessGrant'
);
const ChannelLiveStreamParticipant = require(
  '../models/ChannelLiveStreamParticipant'
);
const ChannelLiveStreamProviderCommand = require(
  '../models/ChannelLiveStreamProviderCommand'
);
const ChannelLiveStreamProviderEvent = require(
  '../models/ChannelLiveStreamProviderEvent'
);
const {
  buildLiveStreamHlsEgressOutput,
  createLiveStreamManifestUrl,
  liveStreamHlsObjectPaths,
} = require('../services/channelLiveStreamHlsService');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

for (const [model, names] of [
  [ChannelLiveStream, [
    'channel_live_stream_id_unique',
    'channel_live_stream_provider_room_unique',
    'channel_live_stream_active_slot_unique',
    'channel_live_stream_schedule_idx',
    'channel_live_stream_history_idx',
    'channel_live_stream_hls_operation_due_idx',
    'channel_live_stream_retention_idx',
  ]],
  [ChannelLiveStreamParticipant, [
    'channel_live_stream_participant_id_unique',
    'channel_live_stream_provider_identity_unique',
    'channel_live_stream_participant_device_unique',
    'channel_live_stream_participant_roster_idx',
    'channel_live_stream_participant_user_idx',
  ]],
  [ChannelLiveStreamAccessGrant, [
    'channel_live_stream_grant_id_unique',
    'channel_live_stream_grant_token_hash_unique',
    'channel_live_stream_grant_participant_idx',
    'channel_live_stream_grant_expiry_idx',
  ]],
  [ChannelLiveStreamProviderEvent, [
    'channel_live_stream_provider_event_id_unique',
    'channel_live_stream_provider_event_timeline_idx',
    'channel_live_stream_provider_event_retention_idx',
  ]],
  [ChannelLiveStreamProviderCommand, [
    'channel_live_stream_provider_command_id_unique',
    'channel_live_stream_provider_command_dedupe_unique',
    'channel_live_stream_provider_command_due_idx',
    'channel_live_stream_provider_command_timeline_idx',
    'channel_live_stream_provider_command_target_version_idx',
    'channel_live_stream_provider_command_retention_idx',
  ]],
]) {
  names.forEach(name => assert.ok(indexByName(model, name), name));
}

for (const [model, fields] of [
  [ChannelLiveStream, [
    'providerRoomName',
    'createdBy',
    'capacityEvidenceId',
    'providerEgressId',
    'hlsPlaylistObjectKey',
    'hlsLivePlaylistObjectKey',
    'hlsSegmentPrefix',
    'operationClaimToken',
  ]],
  [ChannelLiveStreamParticipant, [
    'deviceIdHash',
    'providerIdentity',
    'lastProviderEventId',
  ]],
  [ChannelLiveStreamAccessGrant, ['tokenHash']],
  [ChannelLiveStreamProviderCommand, [
    'dedupeKey',
    'providerRoomName',
    'providerIdentity',
    'claimToken',
  ]],
]) {
  fields.forEach(field => assert.equal(model.schema.path(field)?.options?.select, false));
}
assert.equal(ChannelLiveStream.schema.path('viewers'), undefined);
assert.equal(ChannelLiveStreamParticipant.schema.path('token'), undefined);
assert.equal(ChannelLiveStreamAccessGrant.schema.path('token'), undefined);
assert.equal(
  ChannelLiveStreamAccessGrant.schema.indexes()
    .some(([, options]) => options?.expireAfterSeconds !== undefined),
  false
);

const streamId = '12345678-1234-4234-8234-1234567890ab';
const objectPaths = liveStreamHlsObjectPaths({ streamId });
const output = buildLiveStreamHlsEgressOutput({
  ...objectPaths,
  audioOnly: false,
});
assert.equal(
  output.output.segments.playlistName,
  `channel-live-streams/${streamId}/index.m3u8`
);
assert.equal(output.output.segments.output.case, 's3');
assert.equal(output.output.segments.output.value.contentDisposition, 'inline');
const viewerId = new mongoose.Types.ObjectId();
const manifest = createLiveStreamManifestUrl({
  streamId,
  userId: viewerId,
  playlistObjectKey: objectPaths.livePlaylistObjectKey,
  now: new Date('2026-07-28T00:00:00.000Z'),
});
assert.match(manifest.url, /^https:\/\/cdn\.example\.test\/media\//);
assert.match(manifest.url, /expires=/);
assert.match(manifest.url, /viewer=/);
assert.match(manifest.url, /signature=/);
assert.doesNotMatch(manifest.url, new RegExp(String(viewerId), 'i'));
assert.doesNotMatch(JSON.stringify(output), /cdn-signing-secret/);

const service = read('services/channelLiveStreamService.js');
const hlsService = read('services/channelLiveStreamHlsService.js');
const providerEvent = read('services/channelLiveStreamProviderEventService.js');
const providerCommand = read('services/channelLiveStreamProviderCommandService.js');
const providerWorker = read('jobs/channelLiveStreamProviderCommandWorker.js');
const hlsWorker = read('jobs/channelLiveStreamHlsWorker.js');
const routes = read('routes/channelRoutes.js');
const webhookController = read('controllers/groupCallProviderWebhookController.js');
const flags = read('utils/chatFeatureFlags.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const server = read('server.js');

assert.match(service, /manageLiveStreams/);
assert.match(service, /CHANNEL_LIVE_STREAM_CAPACITY_REACHED/);
assert.match(service, /verifiedViewerLimit/);
assert.match(service, /displayedViewerLimit/);
assert.match(service, /canPublishData: false/);
assert.match(service, /tokenHash/);
assert.match(service, /active_conversation_members/);
assert.match(service, /expireChannelLiveStreamJoinReservations/);
assert.match(hlsService, /CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED/);
assert.match(hlsService, /CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID/);
assert.match(hlsService, /createHmac/);
assert.match(providerEvent, /ConversationMember/);
assert.match(providerEvent, /publisher_permission_revoked/);
assert.match(providerEvent, /hls_start_queued/);
assert.match(providerCommand, /dedupeKey/);
assert.match(providerWorker, /findOneAndUpdate/);
assert.match(providerWorker, /removeParticipant/);
assert.match(providerWorker, /deleteRoom/);
assert.match(hlsWorker, /startRoomCompositeEgress/);
assert.match(hlsWorker, /stopEgress/);
assert.match(hlsWorker, /CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST/);
assert.match(hlsWorker, /egressMatchesStream/);
assert.match(routes, /live-streams\/:streamId\/grants/);
assert.match(routes, /live-streams\/:streamId\/manifest/);
assert.match(webhookController, /startsWith\('lk_stream_'\)/);
assert.match(flags, /CHAT_PHASE6_LIVE_STREAM_ENABLED/);
assert.match(flags, /CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED/);
assert.match(
  environment,
  /CHAT_PHASE6_LIVE_STREAM_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true/
);
assert.match(
  environment,
  /CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED requires CHAT_PHASE6_LIVE_STREAM_ENABLED=true/
);
assert.match(indexes, /channel_live_stream_active_slot_unique/);
assert.match(cleanup, /removeUserChannelLiveStreamData/);
assert.match(server, /startChannelLiveStreamProviderCommandWorker/);
assert.match(server, /startChannelLiveStreamHlsWorker/);

console.log('channel live-stream SFU/HLS separation, least-privilege grants, honest capacity evidence, private provider state, durable workers, routes, cleanup and indexes guards smoke ok');
