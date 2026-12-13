#!/usr/bin/env node
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallInvitation = require('../models/GroupCallInvitation');
const GroupCallModerationAction = require('../models/GroupCallModerationAction');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallReconciliationState = require('../models/GroupCallReconciliationState');
const GroupCallRecording = require('../models/GroupCallRecording');
const GroupCallRecordingConsent = require('../models/GroupCallRecordingConsent');
const GroupCallRoom = require('../models/GroupCallRoom');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

for (const [model, names] of [
  [GroupCallRoom, [
    'group_call_room_id_unique',
    'group_call_provider_room_unique',
    'group_call_active_slot_unique',
    'group_call_room_history_idx',
    'group_call_room_schedule_idx',
    'group_call_room_retention_idx',
  ]],
  [GroupCallParticipant, [
    'group_call_participant_id_unique',
    'group_call_provider_identity_unique',
    'group_call_participant_device_unique',
    'group_call_participant_roster_idx',
    'group_call_single_active_user_unique',
    'group_call_participant_user_state_idx',
  ]],
  [GroupCallAccessGrant, [
    'group_call_grant_id_unique',
    'group_call_grant_token_hash_unique',
    'group_call_grant_participant_idx',
    'group_call_grant_expiry_idx',
  ]],
  [GroupCallProviderEvent, [
    'group_call_provider_event_id_unique',
    'group_call_provider_event_room_timeline_idx',
    'group_call_provider_event_retention_idx',
  ]],
  [GroupCallProviderCommand, [
    'group_call_provider_command_id_unique',
    'group_call_provider_command_dedupe_unique',
    'group_call_provider_command_due_idx',
    'group_call_provider_command_room_timeline_idx',
    'group_call_provider_command_target_version_idx',
    'group_call_provider_command_retention_idx',
  ]],
  [GroupCallModerationAction, [
    'group_call_moderation_action_id_unique',
    'group_call_moderation_action_room_timeline_idx',
    'group_call_moderation_action_target_idx',
    'group_call_moderation_action_retention_idx',
  ]],
  [GroupCallInvitation, [
    'group_call_invitation_id_unique',
    'group_call_invitation_invitee_unique',
    'group_call_invitation_user_upcoming_idx',
    'group_call_invitation_reminder_due_idx',
    'group_call_invitation_room_status_idx',
    'group_call_invitation_retention_idx',
  ]],
  [GroupCallReconciliationState, [
    'group_call_reconciliation_key_unique',
    'group_call_reconciliation_lease_idx',
    'group_call_reconciliation_completed_idx',
    'group_call_reconciliation_retention_idx',
  ]],
  [GroupCallRecording, [
    'group_call_recording_id_unique',
    'group_call_recording_active_unique',
    'group_call_recording_room_history_idx',
    'group_call_recording_operation_due_idx',
    'group_call_recording_retention_idx',
  ]],
  [GroupCallRecordingConsent, [
    'group_call_recording_consent_id_unique',
    'group_call_recording_consent_user_unique',
    'group_call_recording_consent_user_history_idx',
    'group_call_recording_consent_status_idx',
    'group_call_recording_consent_retention_idx',
  ]],
]) {
  names.forEach(name => assert.ok(indexByName(model, name), name));
}

for (const [model, fields] of [
  [GroupCallRoom, ['providerRoomName']],
  [GroupCallParticipant, ['deviceIdHash', 'providerIdentity']],
  [GroupCallAccessGrant, ['tokenHash']],
  [GroupCallProviderCommand, [
    'dedupeKey',
    'providerRoomName',
    'providerIdentity',
    'claimToken',
  ]],
  [GroupCallModerationAction, ['actor', 'targetUser']],
  [GroupCallInvitation, ['invitedBy', 'reminderClaimToken']],
  [GroupCallReconciliationState, ['leaseToken']],
  [GroupCallRecording, [
    'requestedBy',
    'providerEgressId',
    'storageObjectKey',
    'operationClaimToken',
  ]],
  [GroupCallRecordingConsent, ['user', 'participant']],
]) {
  fields.forEach(field => assert.equal(model.schema.path(field)?.options?.select, false));
}

assert.equal(GroupCallRoom.schema.path('participants'), undefined);
assert.equal(GroupCallParticipant.schema.path('token'), undefined);
assert.equal(GroupCallAccessGrant.schema.path('token'), undefined);
assert.equal(
  GroupCallAccessGrant.schema.indexes()
    .some(([, options]) => options?.expireAfterSeconds !== undefined),
  false
);

const service = read('services/groupCallRoomService.js');
const routes = read('routes/groupCallRoomRoutes.js');
const server = read('server.js');
const environment = read('utils/envValidation.js');
const flags = read('utils/chatFeatureFlags.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const migration = read('scripts/migrateGroupCallRoomFoundation.js');
const legacyRoute = read('routes/livekit.js');
const providerService = read('services/groupCallProviderEventService.js');
const providerController = read('controllers/groupCallProviderWebhookController.js');
const providerRoutes = read('routes/groupCallProviderWebhookRoutes.js');
const providerCommandService = read('services/groupCallProviderCommandService.js');
const providerCommandWorker = read('jobs/groupCallProviderCommandWorker.js');
const invitationService = read('services/groupCallInvitationService.js');
const reminderWorker = read('jobs/groupCallReminderWorker.js');
const reconciliationService = read('services/groupCallReconciliationService.js');
const reconciliationWorker = read('jobs/groupCallReconciliationWorker.js');
const adminRoutes = read('routes/adminRoutes.js');
const recordingService = read('services/groupCallRecordingService.js');
const recordingStorage = read('services/groupCallRecordingStorageService.js');
const recordingWorker = read('jobs/groupCallRecordingWorker.js');

assert.match(service, /runGroupMembershipTransaction/);
assert.match(service, /requireGroupPermission/);
assert.match(service, /permission: 'manageCalls'/);
assert.match(service, /getNormalizedGroupActor/);
assert.match(service, /crypto\.randomUUID/);
assert.match(service, /lk_group_/);
assert.match(service, /tokenHash/);
assert.match(service, /GROUP_CALL_VERSION_CONFLICT/);
assert.match(service, /GROUP_CALL_CAPACITY_REACHED/);
assert.match(service, /creator_account_deleted/);
assert.doesNotMatch(service, /roomName\s*=/);
assert.match(routes, /\/:callId\/grants/);
assert.match(server, /\/api\/group-calls/);
assert.match(flags, /CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED/);
assert.match(
  environment,
  /CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true/
);
assert.match(
  environment,
  /CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
);
assert.match(
  environment,
  /CHAT_PHASE6_VOICE_CHAT_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true/
);
assert.match(indexes, /group_call_active_slot_unique/);
assert.match(cleanup, /removeUserGroupCallRoomData/);
assert.match(migration, /Legacy GroupCall rows and client room names are intentionally not trusted or inferred/);
assert.match(legacyRoute, /normalizeGroupCallRoomName/);
assert.match(providerService, /WebhookReceiver/);
assert.match(providerService, /INVALID_PROVIDER_SIGNATURE/);
assert.match(providerService, /lastProviderEventAt/);
assert.match(providerService, /provider_room_finished/);
assert.match(providerController, /req\.get\('Authorization'\)/);
assert.match(providerRoutes, /\/livekit\/webhook/);
assert.match(providerCommandService, /dedupeKey/);
assert.match(providerCommandWorker, /findOneAndUpdate/);
assert.match(providerCommandWorker, /canPublishSources/);
assert.match(providerCommandWorker, /removeParticipant/);
assert.match(providerCommandWorker, /deleteRoom/);
assert.match(providerCommandWorker, /PROVIDER_COMMAND_CLAIM_LOST/);
assert.match(providerCommandWorker, /providerCommandIsSuperseded/);
assert.match(service, /setVoiceChatHandRaised/);
assert.match(service, /moderateVoiceChatParticipant/);
assert.match(service, /scheduleVoiceChat/);
assert.match(service, /startScheduledVoiceChat/);
assert.match(service, /cancelScheduledVoiceChat/);
assert.match(service, /GROUP_CALL_ADMIN_PROTECTED/);
assert.match(routes, /\/:callId\/hand/);
assert.match(routes, /participants\/:participantId\/moderate/);
assert.match(routes, /voice-chats\/scheduled/);
assert.match(routes, /\/:callId\/start-scheduled/);
assert.match(routes, /\/:callId\/cancel-scheduled/);
assert.match(routes, /\/:callId\/invitations/);
assert.match(routes, /invitations\/:invitationId\/respond/);
assert.match(invitationService, /ChatOutboxEvent/);
assert.match(invitationService, /INVITEE_MEMBERSHIP_REQUIRED/);
assert.match(invitationService, /call\.voice_chat\.invited/);
assert.match(reminderWorker, /reminderClaimToken/);
assert.match(reminderWorker, /call\.voice_chat\.reminder/);
assert.match(reminderWorker, /VOICE_CHAT_REMINDER_CLAIM_LOST/);
assert.match(flags, /CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED/);
assert.match(
  environment,
  /CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true/
);
assert.match(reconciliationService, /listRooms/);
assert.match(reconciliationService, /listParticipants/);
assert.match(reconciliationService, /removeParticipant/);
assert.match(reconciliationService, /GROUP_CALL_RECONCILIATION_LEASE_LOST/);
assert.match(reconciliationService, /providerStatus = 'unverified'/);
assert.match(reconciliationWorker, /startGroupCallReconciliationWorker/);
assert.match(adminRoutes, /chat\/group-calls\/reconciliation/);
assert.match(flags, /CHAT_PHASE6_RECORDING_ENABLED/);
assert.match(
  environment,
  /CHAT_PHASE6_RECORDING_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true/
);
assert.match(recordingService, /unanimous_active_participants/);
assert.match(recordingService, /GROUP_CALL_RECORDING_JOIN_BLOCKED|recordingBlocksNewParticipant/);
assert.match(recordingStorage, /AWS4-HMAC-SHA256/);
assert.match(recordingStorage, /CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED/);
assert.match(recordingWorker, /startRoomCompositeEgress/);
assert.match(recordingWorker, /stopEgress/);
assert.match(recordingWorker, /GROUP_CALL_RECORDING_CLAIM_LOST/);
assert.match(routes, /recordings\/:recordingId\/consent/);
assert.match(routes, /recordings\/:recordingId\/deletion/);

console.log('normalized group-call rooms, per-device participants, least-privilege grants, authorization, cleanup, migration and indexes guards smoke ok');
